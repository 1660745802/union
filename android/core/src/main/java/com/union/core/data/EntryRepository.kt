package com.union.core.data

import com.union.core.network.ApiProvider
import com.union.core.network.AuthInterceptor
import com.union.core.network.SessionStore
import com.union.core.network.TokenAuthenticator
import com.union.core.network.TokenRefreshCoordinator
import com.union.core.network.UnionApiException
import com.union.core.network.dto.Entry
import com.union.core.network.dto.NewEntry
import com.union.core.network.dto.Reaction
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import javax.inject.Inject
import javax.inject.Singleton

/**
 * 唯一数据源策略：网络写入 → 本地缓存刷新 → UI 永远读 Room。
 * 断网时至少能看到上一次同步的内容。
 */
@Singleton
class EntryRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val db: UnionDatabase,
    private val pendingQueue: PendingQueue,
    private val session: SessionStore,
    private val coordinator: TokenRefreshCoordinator,
    private val media: ComposeMedia,
    private val cache: CacheStore,
) {
    private val downloadClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .addInterceptor(AuthInterceptor(session))
            .authenticator(TokenAuthenticator(coordinator))
            .build()
    }

    /**
     * 将服务端已有附件流式下载并拷贝到应用私有目录 `filesDir/compose-media/`（长按多选写草稿用）。
     */
    suspend fun downloadAttachmentToPrivate(uid: String, filename: String?, mimeType: String?): File =
        withContext(Dispatchers.IO) {
            val base = session.baseUrl().trimEnd('/')
            val req = Request.Builder()
                .url("$base/attachments/$uid/raw")
                .get()
                .build()
            downloadClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw IOException("下载图片失败（${resp.code}）")
                val extFromName = filename?.substringAfterLast('.', "")?.takeIf { it.length in 2..5 }
                val extFromMime = when (mimeType?.lowercase()) {
                    "image/png" -> "png"
                    "image/webp" -> "webp"
                    "image/gif" -> "gif"
                    else -> "jpg"
                }
                val body = resp.body ?: throw IOException("图片没下下来，再试一次")
                body.byteStream().use { input ->
                    media.importStream(input, extFromName ?: extFromMime)
                }
            }
        }
    private suspend fun api() = apiProvider.api()
    private val dao = db.entryDao()

    /** 条目在某一页被改了（删、盖章、评论数变了），其它页（时间轴、日历）据此就地更新，不用等下拉刷新。 */
    sealed interface Change {
        data class Deleted(val uid: String) : Change
        data class Updated(val entry: Entry) : Change
    }

    private val _changes = MutableSharedFlow<Change>(extraBufferCapacity = 16)
    val changes: SharedFlow<Change> = _changes.asSharedFlow()

    /** 拉一次最新的这一条并广播，同时刷新本机缓存（冷启动不再摆旧计数）。 */
    suspend fun refreshAndBroadcast(uid: String): Entry {
        val e = api().entry(uid)
        if (dao.observeOne(uid).first() != null) dao.insert(e.toEntity(json))
        _changes.tryEmit(Change.Updated(e))
        return e
    }
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = false }

    fun observeTimeline(): Flow<List<Entry>> = dao.observeTimeline().map { list -> list.mapNotNull { it.toEntry() } }

    suspend fun refreshTimeline(): List<Entry> {
        val page = api().timeline(cursor = null, limit = 50)
        val entities = page.items.map { it.toEntity(json) }
        dao.replaceTimeline(entities)
        return page.items
    }

    suspend fun feed(scope: String, cursor: String? = null): List<Entry> = api().feed(scope, cursor).items

    /** 广场：本站公开内容（GET feed，带翻页游标）。 */
    suspend fun feedPage(scope: String, cursor: String? = null): com.union.core.network.dto.EntryPage =
        api().feed(scope, cursor).also { if (cursor == null) cache.write("feed-$scope", com.union.core.network.dto.EntryPage.serializer(), it) }

    /** 广场等信息流第一页的快照（冷启动先上屏）；翻页结果不存。 */
    suspend fun feedPageCached(scope: String): com.union.core.network.dto.EntryPage? =
        cache.read("feed-$scope", com.union.core.network.dto.EntryPage.serializer())

    /** 我的：自己写的全部条目（GET entries?scope=me，与 Web 一致；feed 不区分 scope，不能用）。 */
    suspend fun myEntriesPage(cursor: String? = null): com.union.core.network.dto.EntryPage =
        api().myEntries(cursor = cursor).also { if (cursor == null) cache.write("feed-me", com.union.core.network.dto.EntryPage.serializer(), it) }

    suspend fun myEntriesPageCached(): com.union.core.network.dto.EntryPage? =
        cache.read("feed-me", com.union.core.network.dto.EntryPage.serializer())

    suspend fun myEntries(cursor: String? = null): List<Entry> = api().myEntries(cursor = cursor).items

    suspend fun entriesInRange(scope: String, from: Long, to: Long): List<Entry> =
        api().myEntries(scope = scope, from = from, to = to, limit = 50).items

    suspend fun search(q: String): List<Entry> = api().search(q).items

    suspend fun trash(): List<Entry> = api().trash().items

    /** 在线直发；断网（IOException）时转入待发队列并抛出 [OfflineQueuedException]。 */
    suspend fun create(input: NewEntry, localImages: List<String> = emptyList()): Entry {
        val withId = if (input.clientId != null) input else input.copy(clientId = newClientId())
        if (localImages.isNotEmpty()) {
            // 还有没传上去的图：整条进队列，由队列先传图再发（断网/失败都不丢）
            pendingQueue.enqueue(withId, localImages)
            return pendingQueue.sendNow(withId.clientId.orEmpty())
                ?: throw OfflineQueuedException(withId.clientId.orEmpty())
        }
        return try {
            api().createEntry(withId).also { dao.insert(it.toEntity(json)) }
        } catch (e: UnionApiException) {
            throw e
        } catch (e: IOException) {
            pendingQueue.enqueue(withId)
            throw OfflineQueuedException(withId.clientId.orEmpty())
        }
    }

    /** 上传一张本地图片，返回附件（在线时发布器即时上传用）。 */
    suspend fun upload(file: java.io.File, mime: String): com.union.core.network.dto.Attachment {
        val body = file.asRequestBody(mime.toMediaTypeOrNull())
        return api().uploadAttachment(okhttp3.MultipartBody.Part.createFormData("file", file.name, body))
    }

    private fun newClientId(): String = "a-" + java.util.UUID.randomUUID().toString()

    suspend fun delete(uid: String) {
        api().deleteEntry(uid)
        dao.delete(uid)
        _changes.tryEmit(Change.Deleted(uid))
    }

    suspend fun restore(uid: String) {
        api().restoreEntry(uid)
        // 恢复后时间轴要重新出现它：广播一次最新内容
        runCatching { refreshAndBroadcast(uid) }
    }

    suspend fun purge(uid: String) {
        api().purgeEntry(uid)
    }

    suspend fun react(uid: String, stamp: String, mine: Boolean): List<Reaction> {
        val res = if (mine) api().removeReaction(uid, stamp) else api().addReaction(uid, mapOf("stamp" to stamp))
        return res.reactions
    }

    suspend fun entry(uid: String): Entry = api().entry(uid)

    /** 更新正文或可见性，并同步本地缓存与跨页广播。 */
    suspend fun update(uid: String, content: String? = null, visibility: String? = null): Entry {
        val body = buildMap {
            if (content != null) put("content", content)
            if (visibility != null) put("visibility", visibility)
        }
        val updated = api().updateEntry(uid, body)
        if (dao.observeOne(uid).first() != null) dao.insert(updated.toEntity(json))
        _changes.tryEmit(Change.Updated(updated))
        return updated
    }

    /** 时间轴里存过的这一条（点进详情时先上屏）。 */
    suspend fun entryCached(uid: String): Entry? = runCatching { dao.observeOne(uid).first()?.toEntry() }.getOrNull()

    suspend fun comments(uid: String): List<Entry> = api().comments(uid).items.also {
        cache.write("comments-$uid", kotlinx.serialization.builtins.ListSerializer(Entry.serializer()), it)
    }

    suspend fun commentsCached(uid: String): List<Entry>? =
        cache.read("comments-$uid", kotlinx.serialization.builtins.ListSerializer(Entry.serializer()))

    suspend fun comment(uid: String, content: String): Entry = api().comment(uid, mapOf("content" to content))

    private fun EntryEntity.toEntry(): Entry? = runCatching {
        json.decodeFromString(Entry.serializer(), raw)
    }.getOrNull()
}

/** 断网时已转入待发队列，联网后自动补发。 */
class OfflineQueuedException(val clientId: String) : Exception("已离线保存，联网后自动发出")
