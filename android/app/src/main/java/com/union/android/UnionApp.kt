package com.union.android

import android.app.Application
import android.content.Context as PlatformContext
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import com.union.android.widget.UnionWidget
import com.union.core.data.PendingQueue
import com.union.core.data.UnionDatabase
import com.union.core.data.WidgetCache
import com.union.core.data.WidgetSyncer
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import com.union.core.di.RawHttp
import com.union.core.network.SessionStore
import com.union.core.network.TokenAuthenticator
import com.union.core.network.TokenRefreshCoordinator
import com.union.core.designsystem.MediaBase
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import dagger.hilt.android.HiltAndroidApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltAndroidApp
class UnionApp : Application(), SingletonImageLoader.Factory {
    @Inject lateinit var database: UnionDatabase
    @Inject lateinit var pendingQueue: PendingQueue
    @Inject lateinit var session: SessionStore
    @Inject lateinit var widgetSyncer: WidgetSyncer
    @Inject lateinit var appUpdater: com.union.core.data.AppUpdater
    @Inject lateinit var refreshCoordinator: TokenRefreshCoordinator
    @Inject @RawHttp lateinit var rawOkHttp: OkHttpClient

    /**
     * 图片加载：附件的 URL 是相对路径（/api/v1/attachments/…）且需要 Bearer。
     * 只有同源请求才带令牌，避免把令牌发给别的主机；挂载 TokenAuthenticator 避免令牌过期后图片全 401。
     */
    override fun newImageLoader(context: PlatformContext): ImageLoader {
        val client = rawOkHttp.newBuilder()
            .addInterceptor { chain ->
                val req = chain.request()
                val token = session.currentBlocking()?.accessToken
                val next = if (token != null && sameOrigin(req.url.toString(), session.baseUrlBlocking())) {
                    req.newBuilder().header("Authorization", "Bearer $token").build()
                } else req
                chain.proceed(next)
            }
            .authenticator(TokenAuthenticator(refreshCoordinator))
            .build()
        return ImageLoader.Builder(context)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { client })) }
            .crossfade(true)
            .build()
    }

    private fun sameOrigin(a: String, b: String): Boolean {
        val ua = a.toHttpUrlOrNull() ?: return false
        val ub = b.toHttpUrlOrNull() ?: return false
        return ua.scheme == ub.scheme && ua.host == ub.host && ua.port == ub.port
    }

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override fun onCreate() {
        super.onCreate()
        MediaBase.origin = session.baseUrlBlocking().removeSuffix("/api/v1").trimEnd('/')
        // 异步预热数据库，避免主线程同步打开 SQLite 拖慢冷启动
        appScope.launch(Dispatchers.IO) {
            runCatching { database.openHelper.writableDatabase }
        }
        // 联网时自动补发离线期间排队的条目
        pendingQueue.startAutoFlush()
        // WidgetCache 落盘后立即通知桌面小组件重绘
        WidgetCache.onUpdated = { ctx ->
            appScope.launch { UnionWidget.refresh(ctx) }
        }
        // 退到后台时更新摘要缓存并刷新桌面小组件（P-C3），系统自身最短 30 分钟刷新一次
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            // 冷启动与每次回前台：查更新（6 小时节流）；从「允许安装」设置页回来则接着安装
            override fun onStart(owner: LifecycleOwner) {
                appUpdater.onForeground()
            }

            override fun onStop(owner: LifecycleOwner) {
                appScope.launch {
                    runCatching { widgetSyncer.refresh() }
                    UnionWidget.refresh(this@UnionApp)
                }
            }
        })
    }
}
