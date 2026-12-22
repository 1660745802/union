package com.union.core.data

import android.content.Context
import com.union.core.di.RawHttp
import com.union.core.network.SessionStore
import com.union.core.network.dto.WidgetSummary
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

/** 小组件状态解析结果：已登录时即使离线或摘要缺失也绝不回落到未登录态。 */
data class ResolvedWidgetState(
    val signedIn: Boolean,
    val summary: WidgetSummary?,
    val hasPhoto: Boolean,
)

/** 桌面小组件状态解析器（纯逻辑，供生产代码与单测共用）。 */
object WidgetStateResolver {
    fun resolve(
        signedIn: Boolean,
        cachedSummary: WidgetSummary?,
        photoAvailable: Boolean,
    ): ResolvedWidgetState = WidgetCache.resolve(
        signedIn = signedIn,
        cachedSummary = cachedSummary,
        photoAvailable = photoAvailable,
    )
}

/**
 * 桌面小组件摘要缓存：
 * - 由 App 登录成功、今天页刷新或退到后台时写入 `widget_summary.json`（有照片时同步落盘 `widget_photo.jpg`）。
 * - 小组件进程只读本地摘要，不在小组件进程发网络请求或触发令牌刷新；
 *   已登录但网络失败/离线时仍显示上次缓存的摘要，不误切回登录态。
 */
object WidgetCache {
    const val SUMMARY_FILE = "widget_summary.json"
    const val PHOTO_FILE = "widget_photo.jpg"

    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    /** App 层注册的小组件刷新回调（避免 core 反向依赖 app）。 */
    @Volatile
    var onUpdated: ((Context) -> Unit)? = null

    fun summaryFile(dir: File): File = File(dir, SUMMARY_FILE)
    fun photoFile(dir: File): File = File(dir, PHOTO_FILE)

    fun read(dir: File): WidgetSummary? {
        val file = summaryFile(dir)
        if (!file.exists()) return null
        return runCatching { json.decodeFromString(WidgetSummary.serializer(), file.readText()) }.getOrNull()
    }

    fun write(dir: File, summary: WidgetSummary, photoBytes: ByteArray? = null) {
        val target = summaryFile(dir)
        val tmp = File(dir, "$SUMMARY_FILE.tmp")
        tmp.writeText(json.encodeToString(WidgetSummary.serializer(), summary))
        if (!tmp.renameTo(target)) {
            target.writeText(json.encodeToString(WidgetSummary.serializer(), summary))
            tmp.delete()
        }
        val photoTarget = photoFile(dir)
        if (summary.photo == null) {
            photoTarget.delete()
        } else if (photoBytes != null) {
            photoTarget.writeBytes(photoBytes)
        }
    }

    fun clear(dir: File) {
        summaryFile(dir).delete()
        photoFile(dir).delete()
    }

    fun put(context: Context, summary: WidgetSummary, photoBytes: ByteArray? = null) {
        write(context.filesDir, summary, photoBytes)
        onUpdated?.invoke(context.applicationContext)
    }

    fun read(context: Context): WidgetSummary? = read(context.filesDir)

    fun photoFile(context: Context): File = photoFile(context.filesDir)

    fun clear(context: Context) {
        clear(context.filesDir)
        onUpdated?.invoke(context.applicationContext)
    }

    /** 解析桌面小组件应渲染的状态：仅未登录才显示登录态；已登录时始终保留登录态。 */
    fun resolve(
        signedIn: Boolean,
        cachedSummary: WidgetSummary?,
        photoAvailable: Boolean,
    ): ResolvedWidgetState {
        if (!signedIn) {
            return ResolvedWidgetState(signedIn = false, summary = null, hasPhoto = false)
        }
        return ResolvedWidgetState(
            signedIn = true,
            summary = cachedSummary,
            hasPhoto = cachedSummary?.photo != null && photoAvailable,
        )
    }

    /**
     * 拉取最新小组件摘要并落盘；网络失败时不清空已有缓存，直接返回上次缓存。
     */
    suspend fun refreshAndCache(
        context: Context,
        rituals: RitualRepository,
        okHttp: OkHttpClient,
        session: SessionStore,
    ): WidgetSummary? = withContext(Dispatchers.IO) {
        val fresh = runCatching { rituals.widget() }.getOrNull()
            ?: return@withContext read(context.filesDir)
        val photo = fresh.photo
        val photoBytes = if (photo == null) {
            null
        } else {
            val token = session.current()?.accessToken
            val origin = session.baseUrl().trimEnd('/').removeSuffix("/api/v1")
            if (token != null) {
                runCatching {
                    val req = Request.Builder()
                        .url(origin + photo.url)
                        .header("Authorization", "Bearer $token")
                        .build()
                    okHttp.newCall(req).execute().use { res ->
                        if (res.isSuccessful) res.body?.bytes() else null
                    }
                }.getOrNull()
            } else null
        }
        put(context, fresh, photoBytes)
        fresh
    }
}

/** 供登录流程、今天页刷新与退到后台复用的小组件摘要写入器。 */
@Singleton
class WidgetSyncer @Inject constructor(
    @dagger.hilt.android.qualifiers.ApplicationContext private val context: Context,
    private val rituals: RitualRepository,
    private val session: SessionStore,
    @RawHttp private val okHttp: OkHttpClient,
) {
    suspend fun refresh(): WidgetSummary? =
        WidgetCache.refreshAndCache(context, rituals, okHttp, session)

    fun clear() {
        WidgetCache.clear(context)
    }
}
