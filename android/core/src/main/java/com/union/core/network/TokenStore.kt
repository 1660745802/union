package com.union.core.network

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.runBlocking

/**
 * 用 corruptionHandler 兜底：进程被杀或外部写入造成文件损坏时直接重建，
 * 否则 DataStore 初始化失败会一路传播到主线程（"屡次停止运行"）。
 */
private val Context.unionDataStore by preferencesDataStore(
    name = "union",
    corruptionHandler = ReplaceFileCorruptionHandler { emptyPreferences() },
)

data class Session(val accessToken: String, val refreshToken: String?)

/** 刷新令牌读写的最小会话契约（便于单测无 Android Context 运行）。 */
interface TokenSession {
    suspend fun current(): Session?
    suspend fun baseUrl(): String
    suspend fun save(tokens: TokensLike)
    suspend fun clear()
}

/** 只存会话与服务器地址，任何用户内容都不落地。 */
class SessionStore(private val context: Context) : TokenSession {
    private val store = context.unionDataStore

    val session: Flow<Session?> = store.data.map { p ->
        val access = p[ACCESS] ?: return@map null
        Session(access, p[REFRESH])
    }

    val baseUrl: Flow<String> = store.data.map { p -> p[BASE_URL] ?: DEFAULT_BASE_URL }

    /** 当前登录账号的 uid；草稿、待发队列按它隔离。退出登录后为 null。 */
    val uid: Flow<String?> = store.data.map { p -> p[USER_UID]?.takeIf { it.isNotBlank() } }

    @Volatile private var cachedUid: String? = null
    @Volatile private var uidLoaded = false

    suspend fun uid(): String? = uid.first().also { cachedUid = it; uidLoaded = true }

    /** 同步读取（草稿自动保存等非 suspend 场景），首次读取后走内存缓存。 */
    fun uidBlocking(): String? {
        if (uidLoaded) return cachedUid
        return runCatching { runBlocking { uid() } }.getOrNull()
    }

    /** 本地时间轴缓存属于哪个账号。退出登录不清它，换号登录时才据此判断要不要清缓存。 */
    suspend fun cacheOwner(): String? = store.data.first()[CACHE_OWNER]?.takeIf { it.isNotBlank() }

    suspend fun setCacheOwner(uid: String) {
        store.edit { p -> p[CACHE_OWNER] = uid }
    }

    suspend fun setUid(uid: String) {
        store.edit { p -> p[USER_UID] = uid }
        cachedUid = uid.takeIf { it.isNotBlank() }
        uidLoaded = true
    }

    /** 把相对路径（/api/v1/…）拼成完整地址；已是绝对地址则原样返回。 */
    fun absoluteUrl(path: String): String {
        if (path.startsWith("http://") || path.startsWith("https://")) return path
        val origin = baseUrlBlocking().removeSuffix("/api/v1").trimEnd('/')
        return if (path.startsWith("/")) origin + path else "$origin/$path"
    }

    /**
     * 读取本地持久化的服务器地址。DataStore 初始化/IO 失败时退回默认值，
     * 避免异常冒泡到主线程导致"屡次停止运行"。
     */
    fun baseUrlBlocking(): String = runCatching { runBlocking { baseUrl() } }.getOrDefault(DEFAULT_BASE_URL)

    override suspend fun current(): Session? = session.first()

    /** 同步读取会话（WebView 拦截器等非 suspend 场景）。 */
    fun currentBlocking(): Session? = runCatching { runBlocking { current() } }.getOrNull()

    override suspend fun baseUrl(): String = store.data.first()[BASE_URL] ?: DEFAULT_BASE_URL

    override suspend fun save(tokens: TokensLike) {
        store.edit { p ->
            p[ACCESS] = tokens.accessToken
            tokens.refreshToken?.let { p[REFRESH] = it }
        }
    }

    override suspend fun clear() {
        store.edit { p ->
            p.remove(ACCESS)
            p.remove(REFRESH)
            p.remove(USER_UID)
        }
        cachedUid = null
        uidLoaded = true
    }

    suspend fun setBaseUrl(url: String) {
        store.edit { p -> p[BASE_URL] = url.trimEnd('/') }
    }

    companion object {
        private val ACCESS = stringPreferencesKey("access_token")
        private val REFRESH = stringPreferencesKey("refresh_token")
        private val BASE_URL = stringPreferencesKey("base_url")
        private val USER_UID = stringPreferencesKey("user_uid")
        private val CACHE_OWNER = stringPreferencesKey("cache_owner")
        val DEFAULT_BASE_URL: String = com.union.core.BuildConfig.DEFAULT_BASE_URL
    }
}

/** 避免 core 反向依赖 dto 包。 */
interface TokensLike {
    val accessToken: String
    val refreshToken: String?
}
