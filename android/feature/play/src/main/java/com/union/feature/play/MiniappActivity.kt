package com.union.feature.play

import android.annotation.SuppressLint
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.imePadding
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import com.union.core.data.AuthRepository
import com.union.core.di.ServerSettings
import com.union.core.data.MiniappRepository
import com.union.core.network.SessionStore
import com.union.core.network.debugLog
import com.union.core.designsystem.UnionTheme
import com.union.core.network.UnionApiException
import com.union.core.network.dto.MiniappDetail
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import okhttp3.Request
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import com.union.core.network.toDisplayMessage

/**
 * 小应用宿主：加载远端 /miniapps/<slug>/<entry>，注入 window.UnionNative 桥，
 * 令牌只留在宿主进程；应用内一切能力都经桥转发。
 */
@AndroidEntryPoint
class MiniappActivity : ComponentActivity() {

    @Inject lateinit var repo: MiniappRepository
    @Inject lateinit var auth: AuthRepository
    @Inject lateinit var settings: ServerSettings
    @Inject lateinit var store: SessionStore
    @Inject @com.union.core.di.RawHttp lateinit var miniappOkHttp: okhttp3.OkHttpClient

    private var webView: WebView? = null
    private var detail by mutableStateOf<MiniappDetail?>(null)
    private var loadedEntryUrl: String? = null
    private var slug: String = ""
    private var baseUrl: String = ""
    private val json = Json { ignoreUnknownKeys = true }

    /** 桥协议表来自 APK asset miniapp-bridge.json（与服务端 /sdk/bridge.json 同源）；读取失败则拒绝桥接。 */
    private val bridgeSpec: BridgeSpec? by lazy {
        runCatching {
            assets.open("miniapp-bridge.json").bufferedReader().use { reader ->
                bridgeJson.decodeFromString(BridgeSpec.serializer(), reader.readText())
            }
        }.onFailure {
            debugLog("UnionMini", "bridge spec 读取失败: ${it.javaClass.simpleName}")
        }.getOrNull()
    }

    private fun isSensitive(cap: String): Boolean =
        bridgeSpec?.capabilities?.firstOrNull { it.name == cap }?.sensitive == true

    private val handler = Handler(Looper.getMainLooper())
    private var eventsJob: Job? = null
    private var connected = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 与主界面一致：边到边 + 状态栏图标随主题深浅，键盘由 Compose imePadding 让位
        enableEdgeToEdge()
        slug = intent.getStringExtra(EXTRA_SLUG).orEmpty()
        if (slug.isEmpty()) {
            finish()
            return
        }
        setContent {
            UnionTheme {
                HostScreen()
            }
        }
        lifecycleScope.launch {
            runCatching {
                baseUrl = settings.baseUrl()
                detail = repo.detail(slug)
            }.onFailure { failAndFinish(it) }
        }
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @SuppressLint("SetJavaScriptEnabled")
    @androidx.compose.runtime.Composable
    private fun HostScreen() {
        val appDetail = detail
        val displayTitle = currentTitle.ifBlank { appDetail?.app?.name ?: slug }
        var canGoBack by androidx.compose.runtime.remember { mutableStateOf(false) }
        // 小应用内部翻页后，返回键先回上一页，回到首页再退出
        BackHandler(enabled = canGoBack) { webView?.goBack() }
        androidx.compose.runtime.LaunchedEffect(appDetail, webView) {
            val wv = webView ?: return@LaunchedEffect
            if (appDetail == null) return@LaunchedEffect
            val targetUrl = "https://miniapp.union.local/$slug/${entryOf()}"
            if (loadedEntryUrl != targetUrl) {
                loadedEntryUrl = targetUrl
                wv.loadUrl(targetUrl)
            }
        }
        Scaffold(
            containerColor = com.union.core.designsystem.Union.colors.paper,
            topBar = {
                TopAppBar(
                    colors = androidx.compose.material3.TopAppBarDefaults.topAppBarColors(
                        containerColor = com.union.core.designsystem.Union.colors.paper,
                        titleContentColor = com.union.core.designsystem.Union.colors.ink,
                    ),
                    title = { Text(displayTitle, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis) },
                    navigationIcon = {
                        IconButton(onClick = { finish() }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "返回")
                        }
                    },
                )
            },
        ) { padding ->
            AndroidView(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .consumeWindowInsets(padding)
                    .imePadding(),
                factory = { context ->
                    WebView(context).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.mediaPlaybackRequiresUserGesture = false
                        settings.allowFileAccess = false
                        settings.allowContentAccess = false
                        installBridge(this)
                        webChromeClient = object : android.webkit.WebChromeClient() {
                            override fun onJsAlert(
                                view: WebView,
                                url: String?,
                                message: String?,
                                result: android.webkit.JsResult?,
                            ): Boolean {
                                android.app.AlertDialog.Builder(this@MiniappActivity)
                                    .setMessage(message)
                                    .setPositiveButton("好") { _, _ -> result?.confirm(); }
                                    .setOnCancelListener { result?.cancel(); }
                                    .show()
                                return true
                            }
                        }
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(
                                view: WebView,
                                request: WebResourceRequest,
                            ): Boolean {
                                // 应用内跳转必须留在本小应用目录内；外链一律拒掉
                                val url = request.url.toString()
                                return !url.startsWith("$APP_PREFIX$slug/")
                            }

                            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                                currentPageUrl = url.orEmpty()
                            }

                            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                                canGoBack = view.canGoBack()
                            }
                            // miniapp.union.local 的请求只读本小应用静态文件；其它主机一律拦掉（CSP 之外再兜一层）
                            override fun shouldInterceptRequest(
                                view: WebView,
                                request: WebResourceRequest,
                            ): WebResourceResponse? {
                                val url = request.url
                                if (url.host != APP_HOST) return if (url.scheme == "data" || url.scheme == "blob") null else denied()
                                return runCatching { serveViaOkHttp(request) }.onFailure { debugLog("UnionMini", "intercept failed ${request.url}: ${it.message}", it) }.getOrNull()
                            }
                        }
                        if (detail != null) {
                            val targetUrl = "https://miniapp.union.local/$slug/${entryOf()}"
                            loadedEntryUrl = targetUrl
                            loadUrl(targetUrl)
                        }
                    }.also { webView = it }
                },
            )
        }
    }

    private fun entryOf(): String {
        val manifest = detail?.manifest
        val entry = manifest?.let {
            runCatching { it.jsonObject["entry"] }.getOrNull()
        }?.let { (it as? JsonPrimitive)?.content }
        return entry?.takeIf { it.isNotBlank() } ?: "index.html"
    }

    /**
     * WebView → OkHttp：只把小应用自己的静态文件（/<slug>/…）和 SDK（/sdk/…）读成文件返回。
     * 不附加任何登录令牌、不转发页面请求头、只允许 GET/HEAD：小应用要用的数据能力一律经 Bridge 由原生代理并校验授权。
     */
    private fun serveViaOkHttp(request: WebResourceRequest): WebResourceResponse {
        val method = request.method.uppercase()
        val rawPath = request.url.encodedPath.orEmpty()
        val decodedPath = runCatching { java.net.URLDecoder.decode(rawPath, "UTF-8") }.getOrDefault(rawPath)
        val safeSlug = Regex("^[A-Za-z0-9_-]+$").matches(slug)
        val allowed = safeSlug &&
            (method == "GET" || method == "HEAD") &&
            !rawPath.contains("..") &&
            !decodedPath.contains("..") &&
            !decodedPath.contains('\\') &&
            (decodedPath.startsWith("/$slug/") || decodedPath.startsWith("/sdk/"))
        if (!allowed) return denied()
        // baseUrl 形如 http://host:3100/api/v1；小应用静态资源在站点根的 /miniapps/<slug>/ 与 /sdk/ 下
        val origin = store.baseUrlBlocking().trimEnd('/').removeSuffix("/api/v1")
        val prefix = if (decodedPath.startsWith("/sdk/")) origin else "$origin/miniapps"
        val target = prefix + rawPath + (request.url.encodedQuery?.let { "?$it" } ?: "")
        val req = Request.Builder().url(target).method(method, null).build()
        val resp = miniappOkHttp.newCall(req).execute()
        val contentType = resp.header("content-type") ?: "text/plain"
        val mime = contentType.substringBefore(";").trim().ifBlank { "text/plain" }
        val encoding = Regex("charset=([\\w-]+)").find(contentType)?.groupValues?.get(1) ?: "utf-8"
        val headers = linkedMapOf<String, String>()
        listOf("cache-control", "etag", "content-security-policy", "x-content-type-options").forEach { h ->
            resp.header(h)?.let { v ->
                // Android WebView 已运行在独立虚拟源 https://miniapp.union.local（不带主站令牌/Cookie），
                // 剥离服务端用于防浏览器顶层打开的 sandbox 指令，保留其余 CSP 限制以维持 WebMessageListener 来源校验。
                headers[h] = if (h == "content-security-policy") {
                    v.split(';').map { it.trim() }.filterNot { it.startsWith("sandbox", ignoreCase = true) }.joinToString("; ")
                } else v
            }
        }
        val reason = resp.message.ifBlank { if (resp.isSuccessful) "OK" else "Error" }
        return WebResourceResponse(mime, encoding, resp.code, reason, headers, resp.body?.byteStream())
    }

    private fun denied(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), "forbidden".byteInputStream())

    /**
     * 桥来源校验：优先用 WebMessageListener，只接受主框架且来源为 https://miniapp.union.local 的消息；
     * 老 WebView 不支持时退回 JavascriptInterface，并在每次调用时核对当前页面地址。
     */
    @SuppressLint("JavascriptInterface")
    private fun installBridge(view: WebView) {
        val bridge = Bridge()
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(view, "UnionNative", setOf(APP_ORIGIN)) { _, message, sourceOrigin, isMainFrame, _ ->
                if (isMainFrame && sourceOrigin.toString().trimEnd('/') == APP_ORIGIN) {
                    message.data?.let { bridge.handleRaw(it) }
                }
            }
        } else {
            view.addJavascriptInterface(LegacyBridge(bridge), "UnionNative")
        }
    }

    /** 仅老 WebView 用：页面已离开本小应用目录时拒绝调用。 */
    inner class LegacyBridge(private val bridge: Bridge) {
        @JavascriptInterface
        fun postMessage(raw: String) {
            val url = currentPageUrl
            if (!url.startsWith("$APP_PREFIX$slug/")) return
            bridge.handleRaw(raw)
        }
    }

    @Volatile private var currentPageUrl: String = ""

    private fun failAndFinish(err: Throwable) {
        val msg = (err as? UnionApiException)?.message ?: "没打开，再试一次"
        handler.post {
            Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
            finish()
        }
    }

    // ── 桥：JS → Kotlin ──

    inner class Bridge {
        fun handleRaw(raw: String) {
            val msg = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return
            if (msg["__union"] == null) return
            val type = (msg["type"] as? JsonPrimitive)?.content ?: return
            if (type == "ready") return
            if (type != "request") return
            val id = (msg["id"] as? JsonPrimitive)?.content?.toIntOrNull() ?: return
            val method = (msg["method"] as? JsonPrimitive)?.content ?: return
            val params = msg["params"] as? JsonObject ?: JsonObject(emptyMap())
            lifecycleScope.launch { handle(id, method, params) }
        }
    }

    /**
     * 敏感能力（照片 / 发到时间轴 / 提醒）首次使用前必须由用户当场同意（SCREENS.md §玩乐）。
     * storage / scores / realtime / haptic 属于小应用运行所需的基础能力，自动允许。
     */
    private fun declared(cap: String): Boolean = detail?.app?.capabilities?.contains(cap) == true

    private suspend fun ensureGranted(cap: String): Boolean {
        if (!declared(cap)) return false
        if (!isSensitive(cap)) {
            runCatching { repo.grant(slug, cap) }
            return true
        }
        val already = runCatching { repo.grants(slug) }.getOrDefault(emptyList())
        if (cap in already) return true
        if (!askConsent(cap)) return false
        repo.grant(slug, cap)
        return true
    }

    private suspend fun askConsent(cap: String): Boolean = withContext(Dispatchers.Main) {
        suspendCancellableCoroutine { cont ->
            val appName = detail?.app?.name ?: slug
            // 授权文案来自桥协议表（与 Web 宿主同源），{app} 替换为小应用名
            val consent = bridgeSpec?.capabilities?.firstOrNull { it.name == cap }?.consent
            val text = consent?.replace("{app}", appName) ?: "「$appName」想请求一项权限"
            android.app.AlertDialog.Builder(this@MiniappActivity)
                .setTitle("允许这个应用使用？")
                .setMessage(text)
                .setPositiveButton("允许") { _, _ -> if (cont.isActive) cont.resume(true) }
                .setNegativeButton("不允许") { _, _ -> if (cont.isActive) cont.resume(false) }
                .setOnCancelListener { if (cont.isActive) cont.resume(false) }
                .show()
        }
    }

    private fun denied(id: Int, cap: String) =
        respond(
            id,
            null,
            if (!declared(cap)) "这个应用没有声明这项权限" else "你没有允许这项权限，可以稍后再试",
        )

    private suspend fun handle(id: Int, method: String, params: JsonObject) {
        fun reply(value: Any?) = respond(id, value, null)
        fun fail(err: Throwable) {
            debugLog("UnionMini", "handle $method($id) 失败: ${err.javaClass.simpleName}: ${err.message}", err)
            respond(id, null, (err as? UnionApiException)?.message ?: err.toDisplayMessage("没成功，再试一次"))
        }
        // 桥协议表：方法是否已知、需要哪个能力、是否敏感，全部由它驱动（与 Web 宿主同源）
        val spec = bridgeSpec
        if (spec == null) {
            respond(id, null, "这个版本的 App 玩不了它，先去更新一下")
            return
        }
        if (spec.methods.none { it.method == method }) {
            respond(id, null, "不支持的方法 $method")
            return
        }
        if (method != "grant") {
            val cap = spec.methods.firstOrNull { it.method == method }?.capability
            if (cap != null && !ensureGranted(cap)) {
                denied(id, cap)
                return
            }
        }
        runCatching {
            when (method) {
                "ready" -> {
                    // 规范回复（与 Web 宿主一致）：app 只含稳定字段
                    val me = runCatching { auth.me() }.getOrNull()
                    val app = detail?.app
                    reply(buildJsonObject {
                        putJson("app", buildJsonObject {
                            put("slug", app?.slug ?: slug)
                            put("name", app?.name ?: slug)
                            put("mode", app?.mode ?: "solo")
                            putJson("capabilities", app?.capabilities ?: emptyList<String>())
                        })
                        put("couple", detail?.scope?.couple ?: false)
                        putJson("me", me?.let { m -> buildJsonObject {
                            put("uid", m.uid)
                            put("username", m.username)
                            put("nickname", m.nickname)
                        } })
                    })
                }
                "grant" -> {
                    val cap = params.str("capability")
                    if (ensureGranted(cap)) reply(mapOf("granted" to true)) else denied(id, cap)
                }
                "state.get" -> {
                    val st = repo.state(slug)
                    reply(buildJsonObject {
                        putJson("state", buildJsonObject {
                            st.forEach { (k, v) -> putJson(k, buildJsonObject { put("value", v.value); put("rev", v.rev) }) }
                        })
                    })
                }
                "state.set" -> {
                    val key = params.str("key")
                    val value = params.str("value")
                    val expected = (params["expected_rev"] as? JsonPrimitive)?.content?.toIntOrNull()
                    val (k, rev) = repo.setState(slug, key, value, expected)
                    reply(mapOf("key" to k, "rev" to rev))
                }
                "state.clear" -> {
                    repo.clearState(slug)
                    reply(mapOf("cleared" to true))
                }
                "scores.submit" -> {
                    val score = (params["score"] as? JsonPrimitive)?.content?.toDoubleOrNull() ?: 0.0
                    val meta = params["meta"]?.let { runCatching { json.decodeFromString<Map<String, Any?>>(it.toString()) }.getOrNull() }
                    val (s, best) = repo.submitScore(slug, score, meta)
                    reply(mapOf("score" to s, "best" to best))
                }
                "scores.list" -> {
                    val limit = (params["limit"] as? JsonPrimitive)?.content?.toIntOrNull() ?: 20
                    val rows = repo.scores(slug, limit)
                    reply(buildJsonObject {
                        putJson("items", buildJsonArray {
                            rows.forEach { r ->
                                add(buildJsonObject {
                                    put("username", r.username)
                                    put("nickname", r.nickname)
                                    put("score", r.score)
                                    put("created_at", r.createdAt)
                                })
                            }
                        })
                    })
                }
                "photos.random" -> {
                    val count = (params["count"] as? JsonPrimitive)?.content?.toIntOrNull() ?: 1
                    val rows = repo.photos(slug, count)
                    reply(buildJsonObject {
                        putJson("items", buildJsonArray {
                            rows.forEach { ph ->
                                add(buildJsonObject {
                                    put("uid", ph.uid)
                                    put("url", ph.url)
                                    ph.width?.let { put("width", it) }
                                    ph.height?.let { put("height", it) }
                                    put("created_at", ph.createdAt)
                                })
                            }
                        })
                    })
                }
                "timeline.post" -> {
                    val content = params.str("content")
                    val uids = (params["attachment_uids"] as? kotlinx.serialization.json.JsonArray)
                        ?.mapNotNull { (it as? JsonPrimitive)?.content } ?: emptyList()
                    reply(mapOf("uid" to repo.publish(slug, content, uids)))
                }
                "realtime.connect" -> {
                    if (!connected) {
                        connected = true
                        eventsJob = lifecycleScope.launch {
                            repo.openEvents(slug).collect { ev ->
                                val event = if (ev.type == "presence") "presence" else "message"
                                val payload = if (ev.type == "presence") {
                                    buildJsonObject { put("count", ev.count ?: 0) }
                                } else {
                                    buildJsonObject {
                                        ev.from?.let { put("from", it) }
                                        ev.payload?.let { put("data", it) }
                                    }
                                }
                                push(buildJsonObject {
                                    put("__union", 1)
                                    put("type", "event")
                                    put("event", event)
                                    put("payload", payload)
                                })
                            }
                            connected = false // 流结束（页面重进时允许重新连接）
                        }
                    }
                    reply(mapOf("connected" to true))
                }
                "realtime.send" -> {
                    reply(mapOf("delivered" to repo.publishEvent(slug, params["payload"])))
                }
                "realtime.presence" -> {
                    reply(mapOf("count" to repo.presence(slug)))
                }
                "notify" -> {
                    handler.post { Toast.makeText(this, params.str("text"), Toast.LENGTH_SHORT).show() }
                    reply(mapOf("ok" to true))
                }
                "haptic" -> {
                    val style = params.str("style")
                    handler.post {
                        @Suppress("DEPRECATION")
                        webView?.performHapticFeedback(
                            if (style == "heavy") android.view.HapticFeedbackConstants.LONG_PRESS
                            else android.view.HapticFeedbackConstants.CLOCK_TICK,
                        )
                    }
                    reply(mapOf("ok" to true))
                }
                "title" -> {
                    val t = params.str("title")
                    handler.post { currentTitle = t }
                    reply(mapOf("ok" to true))
                }
                "close" -> {
                    reply(mapOf("ok" to true))
                    handler.post { finish() }
                }
                else -> fail(IllegalArgumentException("不支持的方法 $method"))
            }
        }.onFailure { fail(it) }
    }

    private var currentTitle by mutableStateOf("")

    private fun respond(id: Int, data: Any?, error: String?) {
        val body = buildJsonObject {
            put("__union", 1)
            put("type", "response")
            put("id", id)
            if (error != null) put("error", error) else putJson("data", data)
        }
        push(body)
    }

    private fun push(msg: JsonObject) {
        val literal = msg.toString()
            .replace("\\", "\\\\")
            .replace("'", "\\'")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
        handler.post {
            webView?.evaluateJavascript(
                "window.dispatchEvent(new MessageEvent('message',{data:JSON.parse('$literal')}))",
                null,
            )
        }
    }

    override fun onDestroy() {
        eventsJob?.cancel()
        webView?.apply {
            removeJavascriptInterface("UnionNative")
            stopLoading()
            destroy()
        }
        webView = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_SLUG = "miniapp_slug"
        const val APP_HOST = "miniapp.union.local"
        const val APP_PREFIX = "https://miniapp.union.local/"
        const val APP_ORIGIN = "https://miniapp.union.local"
        fun intent(context: android.content.Context, slug: String) =
            android.content.Intent(context, MiniappActivity::class.java)
                .putExtra(EXTRA_SLUG, slug)
                // ViewModel 拿的是 Application Context，必须带 NEW_TASK
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

private fun JsonObject.str(key: String): String = (this[key] as? JsonPrimitive)?.content ?: ""
private fun kotlinx.serialization.json.JsonObjectBuilder.putJson(key: String, value: Any?) {
    put(key, bridgeToJson(value))
}

@Serializable
private data class BridgeCapabilitySpec(
    val name: String,
    val sensitive: Boolean = false,
    val consent: String? = null,
)

@Serializable
private data class BridgeMethodSpec(
    val method: String,
    val capability: String? = null,
)

@Serializable
private data class BridgeSpec(
    val version: Int = 0,
    val capabilities: List<BridgeCapabilitySpec> = emptyList(),
    val methods: List<BridgeMethodSpec> = emptyList(),
)

private val bridgeJson = kotlinx.serialization.json.Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    explicitNulls = false
}

/** 把 Kotlin 值（含 @Serializable DTO）转成 JsonElement，写进寄给 WebView 的响应里。 */
private fun bridgeToJson(value: Any?): kotlinx.serialization.json.JsonElement = when (value) {
    null -> kotlinx.serialization.json.JsonNull
    is kotlinx.serialization.json.JsonElement -> value
    is String -> kotlinx.serialization.json.JsonPrimitive(value)
    is Boolean -> kotlinx.serialization.json.JsonPrimitive(value)
    is Number -> kotlinx.serialization.json.JsonPrimitive(value)
    is List<*> -> kotlinx.serialization.json.JsonArray(value.map { bridgeToJson(it) })
    is Map<*, *> -> kotlinx.serialization.json.buildJsonObject {
        value.forEach { (k, v) -> put(k.toString(), bridgeToJson(v)) }
    }
    else -> kotlinx.serialization.json.JsonPrimitive(value.toString())
}
