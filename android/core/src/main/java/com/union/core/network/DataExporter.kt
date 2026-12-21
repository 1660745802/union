package com.union.core.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import kotlinx.serialization.json.JsonObject
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.TimeUnit

sealed interface ExportState {
    data object Idle : ExportState
    data class Running(
        val bytesWritten: Long,
        val totalBytes: Long,
        val fraction: Float?,
    ) : ExportState
    data class Success(
        val bytesWritten: Long,
        val filename: String,
    ) : ExportState
    data class Failed(
        val reason: String,
        val isRateLimited: Boolean = false,
    ) : ExportState
}

/**
 * M2 数据导出流式下载器：
 * - 直接流式读取 `GET /api/v1/export` 的 zip 响应并写入调用方提供的 SAF OutputStream，不在内存中缓存整包；
 * - 复用 [AuthInterceptor] 与 [TokenAuthenticator]（401 自动单飞刷新并重试一次）；
 * - 支持实时进度回调与 429 限流错误透传。
 */
class DataExporter(
    private val session: TokenSession,
    coordinator: TokenRefreshCoordinator = TokenRefreshCoordinator(session),
    clientOverride: OkHttpClient? = null,
) {
    private val client: OkHttpClient = (clientOverride ?: OkHttpClient.Builder().build())
        .newBuilder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .addInterceptor(AuthInterceptor(session))
        .authenticator(TokenAuthenticator(coordinator))
        .build()

    suspend fun exportTo(
        output: OutputStream,
        onProgress: (bytesWritten: Long, totalBytes: Long) -> Unit = { _, _ -> },
    ): Long = withContext(Dispatchers.IO) {
        val base = session.baseUrl().trimEnd('/')
        val url = "$base/export"
        val request = Request.Builder()
            .url(url)
            .get()
            .header("Accept", "application/zip")
            .build()

        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                val rawErr = runCatching { response.body?.string().orEmpty() }.getOrDefault("")
                val apiError = parseEnvelopeError(rawErr)
                if (response.code == 429) {
                    throw UnionApiException(
                        apiError?.first ?: "RATE_LIMITED",
                        apiError?.second ?: "导出过于频繁，请 10 分钟后再试",
                    )
                }
                if (response.code == 401) {
                    throw UnionApiException(
                        apiError?.first ?: "AUTH_REQUIRED",
                        apiError?.second ?: "登录已过期，请重新登录",
                    )
                }
                throw UnionApiException(
                    apiError?.first ?: "HTTP_${response.code}",
                    apiError?.second ?: "导出失败（HTTP ${response.code}）",
                )
            }

            val body = response.body ?: throw IOException("服务端返回空内容")
            val total = body.contentLength()
            onProgress(0L, total)

            var written = 0L
            val buffer = ByteArray(16 * 1024)
            body.byteStream().use { input ->
                while (true) {
                    val read = input.read(buffer)
                    if (read == -1) break
                    output.write(buffer, 0, read)
                    written += read
                    onProgress(written, total)
                }
            }
            output.flush()
            written
        }
    }

    private fun parseEnvelopeError(raw: String): Pair<String, String>? {
        if (raw.isBlank()) return null
        return runCatching {
            val root = UnionJson.parseToJsonElement(raw) as? JsonObject ?: return null
            val errObj = root["error"] as? JsonObject ?: return null
            val code = errObj["code"]?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content } ?: return null
            val message = errObj["message"]?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content } ?: code
            code to message
        }.getOrNull()
    }
}
