package com.union.core.network

import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import com.union.core.network.dto.ApiError
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.RequestBody.Companion.toRequestBody
import java.lang.reflect.ParameterizedType
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.serializer
import okhttp3.Authenticator
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.Route
import okio.Buffer
import retrofit2.Converter
import retrofit2.Retrofit
import java.io.IOException
import java.lang.reflect.Type
import java.util.concurrent.TimeUnit

class UnionApiException(val code: String, override val message: String) : IOException(message)

/** 刷新令牌被服务端明确拒绝（需要重新登录）。 */
class RefreshRejected : IOException("refresh rejected")

private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()

internal val UnionJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    encodeDefaults = true
    explicitNulls = false
    isLenient = true
}

/**
 * 服务端统一返回 {data}/{error}，这里统一解包：
 * - error 非空 → 抛 [UnionApiException]（code 可直接映射到 UI 文案）
 * - 否则把 data 反序列化成目标类型
 */
class EnvelopeConverterFactory : Converter.Factory() {
    private val inner = UnionJson.asConverterFactory("application/json".toMediaType())

    override fun requestBodyConverter(
        type: Type,
        parameterAnnotations: Array<out Annotation>,
        methodAnnotations: Array<out Annotation>,
        retrofit: Retrofit,
    ): Converter<*, okhttp3.RequestBody>? {
        // Map<String, Any?> 请求体（状态 KV、分数、时间轴投递、仪式等）：
        // kotlinx.serialization 找不到 Any 的序列化器，这里按值类型逐个转成 JsonElement 再编码。
        val raw = (type as? ParameterizedType)?.rawType
        if (raw == Map::class.java) {
            return Converter<Map<*, *>, okhttp3.RequestBody> { value ->
                val body = buildJsonObject { for ((k, v) in value) put(k.toString(), anyToJson(v)) }
                body.toString().toRequestBody(JSON_MEDIA)
            }
        }
        return inner.requestBodyConverter(type, parameterAnnotations, methodAnnotations, retrofit)
    }

    private fun anyToJson(v: Any?): JsonElement = when (v) {
        null -> JsonNull
        is JsonElement -> v
        is String -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is Boolean -> JsonPrimitive(v)
        is Map<*, *> -> buildJsonObject { for ((k, x) in v) put(k.toString(), anyToJson(x)) }
        is Iterable<*> -> JsonArray(v.map { anyToJson(it) })
        else -> JsonPrimitive(v.toString())
    }

    override fun responseBodyConverter(
        type: Type,
        annotations: Array<out Annotation>,
        retrofit: Retrofit,
    ): Converter<okhttp3.ResponseBody, *> {
        val delegate = inner.responseBodyConverter(JsonElement::class.java, annotations, retrofit)!!
        val serializer = UnionJson.serializersModule.serializer(type)
        return Converter<okhttp3.ResponseBody, Any?> { body ->
            val element = delegate.convert(body) as? JsonElement ?: return@Converter null
            if (element !is JsonObject) throw UnionApiException("BAD_RESPONSE", "服务端响应格式不正确")
            element["error"]?.let { err ->
                val api = UnionJson.decodeFromJsonElement(ApiError.serializer(), err)
                throw UnionApiException(api.code, api.message)
            }
            val data = element["data"] ?: return@Converter null
            if (data is JsonNull) return@Converter null
            try {
                UnionJson.decodeFromJsonElement(serializer, data)
            } catch (t: Throwable) {
                debugLog("Union", "decode failed: ${t.message}", t)
                throw t
            }
        }
    }
}

/** 给请求加 Bearer；401 时用 refresh_token 换新令牌再重试一次。 */
class AuthInterceptor(private val session: TokenSession) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        debugLog("Union", "request ${original.method} ${original.url}")
        val token = runBlocking { session.current()?.accessToken }
        val request = if (token != null) original.withBearer(token) else original
        return chain.proceed(request)
    }
}

/**
 * 刷新令牌单飞协调器：并发遇到 401 时通过 Mutex 串行化，
 * 拿锁后若会话里的 access token 已不同于失败请求所带的 token，直接复用新 token 重试，不重复请求 /auth/refresh。
 */
class TokenRefreshCoordinator(
    private val session: TokenSession,
    private val refreshCall: suspend (baseUrl: String, refreshToken: String) -> com.union.core.network.dto.Tokens = ::defaultRefreshTokens,
) {
    private val mutex = Mutex()

    suspend fun refresh(failedToken: String?): String? {
        val before = session.current() ?: return null
        if (failedToken != null && before.accessToken != failedToken) {
            return before.accessToken
        }
        return mutex.withLock {
            val current = session.current() ?: return@withLock null
            if (failedToken != null && current.accessToken != failedToken) {
                return@withLock current.accessToken
            }
            val refresh = current.refreshToken ?: return@withLock null
            val base = session.baseUrl()
            val result = runCatching { refreshCall(base, refresh) }
            val err = result.exceptionOrNull()
            if (err is kotlinx.coroutines.CancellationException) throw err
            val fresh = result.getOrNull()
            if (fresh == null) {
                // 只有服务端明确拒绝（4xx）才清会话；网络不通时保留会话，等联网后再刷新
                if (err is RefreshRejected) session.clear()
                return@withLock null
            }
            session.save(fresh.toLike())
            fresh.accessToken
        }
    }
}

class TokenAuthenticator(private val coordinator: TokenRefreshCoordinator) : Authenticator {
    override fun authenticate(route: Route?, response: Response): Request? {
        if (responseCount(response) > 2) return null
        val failedToken = response.request.header("Authorization")?.removePrefix("Bearer ")
        val nextToken = runBlocking { coordinator.refresh(failedToken) } ?: return null
        return response.request.withBearer(nextToken)
    }

    private fun responseCount(response: Response): Int {
        var count = 1
        var prior = response.priorResponse
        while (prior != null) {
            count++
            prior = prior.priorResponse
        }
        return count
    }
}

private suspend fun defaultRefreshTokens(baseUrl: String, refreshToken: String): com.union.core.network.dto.Tokens =
    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        val client = OkHttpClient.Builder().callTimeout(15, TimeUnit.SECONDS).build()
        val payload = UnionJson.encodeToString(
            JsonObject.serializer(),
            buildJsonObject { put("refresh_token", refreshToken) },
        ).toRequestBody(JSON_MEDIA)
        val req = Request.Builder()
            .url("$baseUrl/auth/refresh")
            .post(payload)
            .build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401 || res.code == 400 || res.code == 403) throw RefreshRejected()
            if (!res.isSuccessful) throw IOException("refresh failed: HTTP ${res.code}")
            val text = res.body?.string().orEmpty()
            val envelope = UnionJson.parseToJsonElement(text)
            val data = (envelope as JsonObject)["data"] ?: throw RefreshRejected()
            UnionJson.decodeFromJsonElement(com.union.core.network.dto.Tokens.serializer(), data)
        }
    }

private fun Request.withBearer(token: String): Request = newBuilder().header("Authorization", "Bearer $token").build()

private fun com.union.core.network.dto.Tokens.toLike(): TokensLike = object : TokensLike {
    override val accessToken: String get() = this@toLike.accessToken
    override val refreshToken: String? get() = this@toLike.refreshToken
}

object ApiFactory {
    fun create(
        session: SessionStore,
        baseUrl: String,
        coordinator: TokenRefreshCoordinator = TokenRefreshCoordinator(session),
    ): UnionApi {
        val client = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .addInterceptor(AuthInterceptor(session))
            .authenticator(TokenAuthenticator(coordinator))
            .build()
        debugLog("Union", "create api for baseUrl=$baseUrl")
        return Retrofit.Builder()
            .baseUrl(baseUrl.trimEnd('/') + "/")
            .client(client)
            .addConverterFactory(EnvelopeConverterFactory())
            .build()
            .create(UnionApi::class.java)
    }
}
