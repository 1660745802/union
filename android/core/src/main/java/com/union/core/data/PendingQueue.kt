package com.union.core.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import com.union.core.network.ApiProvider
import com.union.core.network.SessionStore
import com.union.core.network.UnionApiException
import com.union.core.network.debugLog
import com.union.core.network.toDisplayMessage
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import com.union.core.network.dto.Entry
import com.union.core.network.dto.NewEntry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.IOException
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.asRequestBody
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/**
 * 队列里存的内容：条目 + 还没上传的本地图片路径。
 * 旧版本只存 NewEntry 本身（解码时兼容）。
 */
@kotlinx.serialization.Serializable
internal data class PendingPayload(
    val entry: NewEntry,
    @kotlinx.serialization.SerialName("local_images") val localImages: List<String> = emptyList(),
)

/** 待发送条目（断网时排队，联网后先传图、再按 client_id 幂等补发）。 */
data class PendingEntry(
    val clientId: String,
    val input: NewEntry,
    /** 还没上传成功的本地图片数。 */
    val pendingImages: Int,
    val createdAt: Long,
    val attempts: Int,
    val failed: Boolean,
    val lastError: String?,
    /** 瞬时失败后等待自动重试中（非空时显示原因）。 */
    val retryNote: String? = null,
)

/**
 * 失败分类：
 *  - 永久：4xx（除 408/429）与业务错误码 → 标记失败，等用户处理；
 *  - 瞬时：5xx、408、429、断网、超时 → 指数退避后自动重试，永不自动丢弃。
 * 注意 Retrofit 对非 2xx 抛的是 HttpException（不是 UnionApiException），必须按状态码判断。
 */
internal sealed interface SendFailure {
    data class Permanent(val message: String) : SendFailure
    data class Transient(val message: String) : SendFailure
}

internal fun classifySendError(e: Throwable, hasSession: Boolean = false): SendFailure = when (e) {
    is retrofit2.HttpException -> {
        val code = e.code()
        val msg = e.toDisplayMessage("没发出去，再试一次")
        when {
            // 会话还在但收到 401：先走刷新/退避重试，绝不能把待发内容标成永久失败
            code == 401 && hasSession -> SendFailure.Transient("登录状态正在刷新，稍后再试")
            code == 408 || code == 429 || code >= 500 -> SendFailure.Transient("暂时连不上，稍后再试")
            else -> SendFailure.Permanent(msg)
        }
    }
    is UnionApiException -> if (e.code == "RATE_LIMITED" || e.code == "INTERNAL" || e.code == "BAD_RESPONSE") {
        SendFailure.Transient(e.message)
    } else {
        SendFailure.Permanent(e.message)
    }
    is IOException -> SendFailure.Transient("暂时连不上，稍后再试")
    else -> SendFailure.Permanent(e.message ?: "没发出去，再试一次")
}

/** 退避：30s, 60s, 2m, 4m … 最长 30 分钟。 */
internal fun backoffMillis(attempts: Int): Long = (30_000L shl attempts.coerceIn(0, 6)).coerceAtMost(30 * 60_000L)

@Singleton
class PendingQueue @Inject constructor(
    private val db: UnionDatabase,
    private val apiProvider: ApiProvider,
    private val session: SessionStore,
    @dagger.hilt.android.qualifiers.ApplicationContext private val context: Context,
    private val media: ComposeMedia,
) {
    private val dao = db.pendingDao()
    private val entryDao = db.entryDao()
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = false }
    private val mutex = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var started = false
    private var retryJob: Job? = null

    /** 只看当前登录账号自己的待发内容；退出登录或换号后立刻变空。 */
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    fun observe(): Flow<List<PendingEntry>> = session.uid.flatMapLatest { uid ->
        if (uid.isNullOrBlank()) flowOf(emptyList()) else dao.observeAll(uid).map { list -> list.mapNotNull(::decode) }
    }

    /** 当前账号的待发行；没有登录账号时为空，绝不返回别人的。 */
    private suspend fun owned(): List<PendingOpEntity> = session.uid()?.let { dao.all(it) } ?: emptyList()

    /** 升级前遗留、没有账号归属的待发内容：不知道是谁的，不补发，连同本地图片一起丢弃。 */
    private suspend fun purgeUnowned() {
        for (op in dao.unowned()) {
            decodePayload(op)?.let { media.delete(it.localImages) }
            dao.remove(op.clientId)
        }
    }

    /** 入队一条要创建的条目，返回它的 client_id。 */
    suspend fun enqueue(input: NewEntry, localImages: List<String> = emptyList()): String {
        val owner = session.uid() ?: throw IllegalStateException("没有登录账号")
        val clientId = input.clientId ?: UUID.randomUUID().toString()
        val payload = json.encodeToString(PendingPayload.serializer(), PendingPayload(input.copy(clientId = clientId), localImages))
        dao.insert(PendingOpEntity(clientId = clientId, kind = "entry", payload = payload, createdAt = System.currentTimeMillis() / 1000, ownerUid = owner))
        return clientId
    }

    suspend fun retry(clientId: String) = mutex.withLock {
        // 清掉失败标记并立即在锁内重发，避免与 flush 的读改写交错
        val op = owned().firstOrNull { it.clientId == clientId } ?: return@withLock
        dao.insert(op.copy(lastError = null, attempts = 0, nextAttemptAt = 0, retryNote = null))
        flushLocked(force = true)
    }

    suspend fun discard(clientId: String) = mutex.withLock {
        owned().firstOrNull { it.clientId == clientId }?.let { op -> decodePayload(op)?.let { media.delete(it.localImages) } }
        dao.remove(clientId)
    }

    /**
     * 尝试发送所有待发条目，返回本次成功发出的条数。
     * force=true（网络恢复/用户下拉刷新）时忽略退避时间。
     */
    suspend fun flush(force: Boolean = false): Int = mutex.withLock {
        flushLocked(force)
    }

    private suspend fun flushLocked(force: Boolean): Int {
        if (session.current() == null) return 0
        purgeUnowned()
        var sent = 0
        val api = runCatching { apiProvider.api() }.getOrNull() ?: return 0
        val now = System.currentTimeMillis()
        val hasSession = session.current() != null
        for (op in owned()) {
            if (op.lastError != null) continue // 永久失败，等用户重试
            if (!force && op.nextAttemptAt > now) continue // 退避中
            if (decodePayload(op) == null) {
                dao.remove(op.clientId)
                continue
            }
            try {
                sendOp(api, op)
                sent++
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                when (val f = classifySendError(e, hasSession)) {
                    is SendFailure.Permanent -> dao.markFailed(op.clientId, f.message.take(120))
                    is SendFailure.Transient -> {
                        dao.markRetry(op.clientId, System.currentTimeMillis() + backoffMillis(op.attempts), f.message.take(120))
                        debugLog("UnionQueue", "transient failure, will retry: ${f.message}", e)
                        break // 暂时连不上或登录态刷新中，后面的也不用试了
                    }
                }
            }
        }
        scheduleNextRetry()
        return sent
    }

    /**
     * 发布器直发含图条目：立即尝试这一条。
     * 成功返回条目；瞬时失败（断网/5xx）留在队列返回 null；永久失败移出队列并抛出原错误。
     */
    suspend fun sendNow(clientId: String): Entry? = mutex.withLock {
        val op = owned().firstOrNull { it.clientId == clientId } ?: return@withLock null
        val api = runCatching { apiProvider.api() }.getOrNull() ?: return@withLock null
        try {
            sendOp(api, op)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            when (val f = classifySendError(e, hasSession = session.current() != null)) {
                is SendFailure.Permanent -> {
                    dao.remove(clientId)
                    throw e
                }
                is SendFailure.Transient -> {
                    dao.markRetry(clientId, System.currentTimeMillis() + backoffMillis(op.attempts), f.message.take(120))
                    scheduleNextRetry()
                    null
                }
            }
        }
    }

    /** 先逐张传图（每传完一张写回队列，重试不重复上传），再按 client_id 幂等创建条目。 */
    private suspend fun sendOp(api: com.union.core.network.UnionApi, op: PendingOpEntity): Entry {
        var payload = decodePayload(op) ?: throw IllegalStateException("bad payload")
        for (path in payload.localImages.toList()) {
            val file = java.io.File(path)
            if (!file.exists()) {
                payload = payload.copy(localImages = payload.localImages - path)
                continue
            }
            val att = api.uploadAttachment(filePart(file), clientId = "${op.clientId}:${file.nameWithoutExtension}".take(64))
            payload = payload.copy(
                entry = payload.entry.copy(attachmentUids = payload.entry.attachmentUids + att.uid),
                localImages = payload.localImages - path,
            )
            dao.insert(op.copy(payload = json.encodeToString(PendingPayload.serializer(), payload)))
            media.delete(listOf(path))
        }
        val created = api.createEntry(payload.entry.copy(clientId = op.clientId))
        entryDao.insert(created.toEntity(json))
        dao.remove(op.clientId)
        return created
    }

    /** 按最早的 nextAttemptAt 安排一次延迟 flush（进程存活期间有效；进程重启后由 startAutoFlush 接上）。 */
    private suspend fun scheduleNextRetry() {
        val next = owned().filter { it.lastError == null && it.nextAttemptAt > 0 }.minOfOrNull { it.nextAttemptAt } ?: return
        retryJob?.cancel()
        retryJob = scope.launch {
            delay((next - System.currentTimeMillis()).coerceAtLeast(1_000L))
            runCatching { flush() }
        }
    }

    /** 注册网络恢复回调：联网就自动补发。只调用一次（由 Application 调用）。 */
    fun startAutoFlush() {
        if (started) return
        started = true
        scope.launch { runCatching { flush() } }
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        runCatching {
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    scope.launch { runCatching { flush(force = true) } }
                }
            })
        }.onFailure { debugLog("UnionQueue", "register network callback failed", it) }
    }

    private fun decodePayload(op: PendingOpEntity): PendingPayload? =
        runCatching { json.decodeFromString(PendingPayload.serializer(), op.payload) }.getOrNull()
            ?: runCatching { PendingPayload(json.decodeFromString(NewEntry.serializer(), op.payload)) }.getOrNull()

    private fun decode(op: PendingOpEntity): PendingEntry? = decodePayload(op)?.let { p ->
        PendingEntry(op.clientId, p.entry, p.localImages.size, op.createdAt, op.attempts, op.lastError != null, op.lastError, op.retryNote)
    }

    private fun filePart(file: java.io.File): okhttp3.MultipartBody.Part {
        val type = media.mimeOf(file).toMediaTypeOrNull()
        return okhttp3.MultipartBody.Part.createFormData("file", file.name, file.asRequestBody(type))
    }
}

internal fun Entry.toEntity(json: Json): EntryEntity = EntryEntity(
    uid = uid,
    kind = kind,
    authorUid = author.uid,
    authorName = author.nickname,
    visibility = visibility,
    state = state,
    pinned = pinned,
    occurredAt = occurredAt,
    createdAt = createdAt,
    locked = locked,
    lockedUntil = lockedUntil,
    parentUid = parentUid,
    viewerCanEdit = viewerCanEdit,
    title = title,
    content = content,
    tags = tags.joinToString(","),
    raw = json.encodeToString(Entry.serializer(), this),
    cachedAt = System.currentTimeMillis(),
)
