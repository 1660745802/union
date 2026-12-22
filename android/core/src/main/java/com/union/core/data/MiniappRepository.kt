package com.union.core.data

import com.union.core.di.RawHttp
import com.union.core.network.ApiProvider
import com.union.core.network.SessionStore
import com.union.core.network.TokenAuthenticator
import com.union.core.network.TokenRefreshCoordinator
import com.union.core.network.dto.Miniapp
import com.union.core.network.dto.MiniappDetail
import com.union.core.network.dto.MiniappStateEntry
import com.union.core.network.dto.RealtimeEvent
import com.union.core.network.dto.ScoreEntry
import com.union.core.network.dto.RandomPhoto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import javax.inject.Inject
import javax.inject.Singleton

/**
 * 小应用宿主数据层：manifest 拉取、KV 状态、分数、能力授权、实时事件。
 * 应用本身不直连服务端，所有能力都经这里（令牌只在宿主进程内）。
 */
@Singleton
class MiniappRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val store: SessionStore,
    private val refreshCoordinator: TokenRefreshCoordinator,
    @RawHttp private val client: OkHttpClient,
    private val cache: CacheStore,
) {
    private suspend fun api() = apiProvider.api()
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun list(): List<Miniapp> = api().miniapps().items.also {
        cache.write("miniapps", kotlinx.serialization.builtins.ListSerializer(Miniapp.serializer()), it)
    }

    suspend fun listCached(): List<Miniapp>? =
        cache.read("miniapps", kotlinx.serialization.builtins.ListSerializer(Miniapp.serializer()))
    suspend fun detail(slug: String): MiniappDetail = api().miniapp(slug)
    suspend fun state(slug: String): Map<String, MiniappStateEntry> = api().miniappState(slug).state
    suspend fun setState(slug: String, key: String, value: String, expectedRev: Int?): Pair<String, Int> {
        val body = buildMap<String, Any?> {
            put("key", key)
            put("value", value)
            if (expectedRev != null) put("expected_rev", expectedRev)
        }
        val r = api().putMiniappState(slug, body)
        return r.key to r.rev
    }
    suspend fun clearState(slug: String) = api().clearMiniappState(slug)
    suspend fun submitScore(slug: String, score: Double, meta: Map<String, Any?>?): Pair<Double, Double> {
        val body = buildMap<String, Any?> {
            put("score", score)
            if (meta != null) put("meta", meta)
        }
        val r = api().submitMiniappScore(slug, body)
        return r.score to r.best
    }
    suspend fun scores(slug: String, limit: Int = 20): List<ScoreEntry> = api().miniappScores(slug, limit).items
    suspend fun grant(slug: String, capability: String) {
        api().grantMiniapp(slug, mapOf("capability" to capability))
    }
    suspend fun grants(slug: String): List<String> = api().miniappGrants(slug).capabilities
    suspend fun photos(slug: String, count: Int): List<RandomPhoto> = api().miniappPhotos(slug, count).items
    suspend fun publish(slug: String, content: String, attachmentUids: List<String> = emptyList()): String {
        val body = mapOf<String, Any?>("content" to content, "attachment_uids" to attachmentUids)
        return api().miniappPublish(slug, body).status.orEmpty()
    }
    suspend fun publishEvent(slug: String, payload: Any?): Int =
        api().publishMiniappEvent(slug, mapOf("payload" to payload)).delivered
    suspend fun presence(slug: String): Int = api().miniappPresence(slug).count

    /**
     * SSE 专用客户端：读超时必须为 0（或无期限），并挂载 TokenAuthenticator 避免令牌过期后 401 死循环。
     * 服务端 25 秒才有一次心跳，默认 10 秒读超时会让连接每 10 秒被掐断一次。
     */
    private val sseClient: OkHttpClient by lazy {
        client.newBuilder()
            .readTimeout(0, java.util.concurrent.TimeUnit.MILLISECONDS)
            .authenticator(TokenAuthenticator(refreshCoordinator))
            .build()
    }

    /** 实时通道：SSE（带 Authorization），断线自动重连（退避 1s→10s），退出时主动取消正在阻塞的 HTTP Call。 */
    fun openEvents(slug: String): Flow<RealtimeEvent> = callbackFlow {
        val activeCall = java.util.concurrent.atomic.AtomicReference<okhttp3.Call?>(null)
        val job = launch(Dispatchers.IO) {
            var attempt = 0
            while (isActive) {
                val res = runCatching {
                    val base = store.baseUrl().trimEnd('/')
                    val token = store.current()?.accessToken
                    val req = Request.Builder()
                        .url("$base/miniapps/$slug/events")
                        .header("accept", "text/event-stream")
                        .apply { if (token != null) header("authorization", "Bearer $token") }
                        .build()
                    val call = sseClient.newCall(req)
                    activeCall.set(call)
                    try {
                        call.execute().use { resp ->
                            if (!resp.isSuccessful) error("sse ${resp.code}")
                            attempt = 0
                            val source = resp.body?.source() ?: error("sse empty")
                            while (isActive) {
                                val line = source.readUtf8Line() ?: break
                                if (line.startsWith("data:")) {
                                    runCatching { json.decodeFromString<RealtimeEvent>(line.removePrefix("data:").trim()) }
                                        .getOrNull()
                                        ?.let { trySend(it) }
                                }
                            }
                            error("sse closed")
                        }
                    } finally {
                        activeCall.compareAndSet(call, null)
                    }
                }
                val err = res.exceptionOrNull()
                if (err is kotlinx.coroutines.CancellationException) throw err
                if (res.isSuccess) break
                attempt++
                kotlinx.coroutines.delay(minOf(attempt, 10) * 1000L)
            }
        }
        awaitClose {
            activeCall.getAndSet(null)?.cancel()
            job.cancel()
        }
    }
}
