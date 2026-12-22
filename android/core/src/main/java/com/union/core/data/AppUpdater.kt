package com.union.core.data

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import java.security.MessageDigest
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.union.core.network.ApiProvider
import com.union.core.network.SessionStore
import com.union.core.network.UnionJson
import com.union.core.network.dto.AppRelease
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

sealed interface UpdateState {
    data object None : UpdateState
    data class Available(val release: AppRelease) : UpdateState

    /** [notice] 例如校验失败后自动重下时的「文件不完整，已重新下载」。 */
    data class Downloading(val release: AppRelease, val downloaded: Long, val total: Long, val notice: String? = null) : UpdateState
    data class Ready(val release: AppRelease) : UpdateState
    data class NeedInstallPermission(val release: AppRelease) : UpdateState
    data class Failed(val release: AppRelease, val message: String) : UpdateState
}

/**
 * App 内更新：打开 App / 回前台（6 小时一次）查 `GET /app/latest`，有更高 version_code 才提示；
 * 用系统 DownloadManager 下到应用外部私有目录，校验 sha256 一致后用 FileProvider 调起系统安装器。
 * 已下载过且校验通过的同一版本直接装，不重复下载；从不强制更新。
 */
@Singleton
class AppUpdater @Inject constructor(
    @ApplicationContext private val context: Context,
    private val apiProvider: ApiProvider,
    private val session: SessionStore,
) {
    private val prefs get() = context.getSharedPreferences("union_update", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val _state = MutableStateFlow<UpdateState>(UpdateState.None)
    val state: StateFlow<UpdateState> = _state.asStateFlow()

    private var pollJob: Job? = null
    @Volatile private var checking = false
    private var verifyRetried = false
    private var receiverRegistered = false

    /** 退出登录或切服时清理内存与本地缓存的更新状态。 */
    fun clear() {
        pollJob?.cancel()
        pollJob = null
        prefs.edit().remove(KEY_RELEASE).remove(KEY_LAST_CHECK).remove(KEY_DOWNLOAD_ID).remove(KEY_DOWNLOAD_CODE).apply()
        _state.value = UpdateState.None
    }

    private val downloads get() = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    val localVersionCode: Long
        get() {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            return if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
        }

    val localVersionName: String
        get() = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty() }.getOrDefault("")

    private fun apkDir(): File? = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)

    private fun apkFile(code: Long): File? = apkDir()?.let { File(it, UpdatePolicy.apkFileName(code)) }

    /** 冷启动与每次回前台调用。 */
    fun onForeground() {
        registerReceiverOnce()
        // 去「允许安装」设置页回来：已经允许就接着装
        (_state.value as? UpdateState.NeedInstallPermission)?.let { st ->
            if (canInstall()) install() else _state.value = st
            return
        }
        scope.launch { checkIfDue() }
    }

    suspend fun checkIfDue(force: Boolean = false) {
        if (checking) return
        if (_state.value is UpdateState.Downloading || _state.value is UpdateState.NeedInstallPermission) return
        if (session.current() == null) return
        val now = System.currentTimeMillis()
        if (!force && !UpdatePolicy.shouldCheck(prefs.getLong(KEY_LAST_CHECK, 0L), now)) {
            // 节流期内不请求服务端，但上次查到的新版本要还在：进程重启后卡片不能凭空消失
            if (_state.value is UpdateState.None) cachedRelease()?.let { applyRelease(it) }
            return
        }
        checking = true
        try {
            val latest = runCatching { apiProvider.api().appLatest() }
            // 请求失败不记时间，下次回前台还会再试
            if (latest.isFailure) return
            prefs.edit().putLong(KEY_LAST_CHECK, now).apply()
            cleanOldApks()
            val release = latest.getOrNull()
            if (release == null) {
                prefs.edit().remove(KEY_RELEASE).apply()
                _state.value = UpdateState.None
                return
            }
            prefs.edit().putString(KEY_RELEASE, UnionJson.encodeToString(AppRelease.serializer(), release)).apply()
            applyRelease(release)
        } finally {
            checking = false
        }
    }

    /**
     * 「我」页的手动检查：无视节流。返回 null=没连上 / true=有新版本 / false=已是最新。
     * 正在下载或等安装权限时不打断，直接算有新版本。
     */
    suspend fun checkNow(): Boolean? {
        val st = _state.value
        if (st is UpdateState.Downloading || st is UpdateState.NeedInstallPermission) return true
        if (session.current() == null) return null
        val res = runCatching { apiProvider.api().appLatest() }
        if (res.isFailure) return null
        val latest = res.getOrNull()
        prefs.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()
        cleanOldApks()
        if (latest == null) {
            prefs.edit().remove(KEY_RELEASE).apply()
            _state.value = UpdateState.None
            return false
        }
        prefs.edit().putString(KEY_RELEASE, UnionJson.encodeToString(AppRelease.serializer(), latest)).apply()
        applyRelease(latest)
        return _state.value !is UpdateState.None
    }

    private fun cachedRelease(): AppRelease? =
        prefs.getString(KEY_RELEASE, null)?.let { raw ->
            runCatching { UnionJson.decodeFromString(AppRelease.serializer(), raw) }.getOrNull()
        }

    /** 把查到（或缓存）的版本落成状态：不比本机新就清掉，已下载校验过的直接可装。 */
    private suspend fun applyRelease(release: AppRelease) {
        if (!UpdatePolicy.isNewer(release.versionCode, localVersionCode)) {
            prefs.edit().remove(KEY_RELEASE).apply()
            _state.value = UpdateState.None
            return
        }
        val file = apkFile(release.versionCode)
        _state.value = if (file != null && withContext(Dispatchers.IO) { isVerifiedApk(file, release) }) {
            UpdateState.Ready(release)
        } else {
            resumeIfDownloading(release) ?: UpdateState.Available(release)
        }
    }

    /** 进程被杀后重新打开：这个版本的下载还在跑就接着显示进度。 */
    private fun resumeIfDownloading(release: AppRelease): UpdateState? {
        val id = prefs.getLong(KEY_DOWNLOAD_ID, -1L)
        if (id < 0 || prefs.getLong(KEY_DOWNLOAD_CODE, -1L) != release.versionCode) return null
        val (status, got, total) = queryDownload(id) ?: return null
        return if (status == DownloadManager.STATUS_RUNNING || status == DownloadManager.STATUS_PENDING || status == DownloadManager.STATUS_PAUSED) {
            startPolling(release, id)
            UpdateState.Downloading(release, got, if (total > 0) total else release.size)
        } else null
    }

    fun startDownload() {
        val release = when (val st = _state.value) {
            is UpdateState.Available -> st.release
            is UpdateState.Failed -> st.release
            else -> return
        }
        verifyRetried = false
        scope.launch { download(release, notice = null) }
    }

    private suspend fun download(release: AppRelease, notice: String?) {
        val file = apkFile(release.versionCode)
        if (file == null) {
            _state.value = UpdateState.Failed(release, "没下载完，再试一次")
            return
        }
        if (withContext(Dispatchers.IO) { isVerifiedApk(file, release) }) {
            _state.value = UpdateState.Ready(release)
            return
        }
        val base = runCatching { session.baseUrl() }.getOrDefault("")
        val url = UpdatePolicy.resolveUrl(base, release.url)
        if (url == null) {
            _state.value = UpdateState.Failed(release, "没下载完，再试一次")
            return
        }
        withContext(Dispatchers.IO) { file.delete() }
        val id = runCatching {
            val req = DownloadManager.Request(Uri.parse(url))
                .setTitle("并集 ${release.versionName}")
                .setDescription("正在下载更新")
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, file.name)
            downloads.enqueue(req)
        }.getOrNull()
        if (id == null) {
            _state.value = UpdateState.Failed(release, "没下载完，再试一次")
            return
        }
        prefs.edit().putLong(KEY_DOWNLOAD_ID, id).putLong(KEY_DOWNLOAD_CODE, release.versionCode).apply()
        _state.value = UpdateState.Downloading(release, 0L, release.size, notice)
        startPolling(release, id, notice)
    }

    private fun startPolling(release: AppRelease, id: Long, notice: String? = null) {
        pollJob?.cancel()
        pollJob = scope.launch {
            while (true) {
                val q = queryDownload(id)
                if (q == null) {
                    _state.value = UpdateState.Failed(release, "没下载完，再试一次")
                    return@launch
                }
                val (status, got, total) = q
                when (status) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        onDownloadFinished(release)
                        return@launch
                    }
                    DownloadManager.STATUS_FAILED -> {
                        _state.value = UpdateState.Failed(release, "没下载完，再试一次")
                        return@launch
                    }
                    else -> _state.value = UpdateState.Downloading(release, got, if (total > 0) total else release.size, notice)
                }
                delay(500)
            }
        }
    }

    private fun queryDownload(id: Long): Triple<Int, Long, Long>? =
        runCatching {
            downloads.query(DownloadManager.Query().setFilterById(id)).use { c ->
                if (!c.moveToFirst()) return null
                Triple(
                    c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)),
                    c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)),
                    c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)),
                )
            }
        }.getOrNull()

    /** 校验体积、sha256、APK 包名与签名证书指纹（防明文 HTTP 中间人替换异包名/异签名恶意 APK）。 */
    private fun isVerifiedApk(file: File, release: AppRelease): Boolean {
        if (!UpdatePolicy.isVerified(file, release)) return false
        return verifyPackageAndSignature(file)
    }

    private fun verifyPackageAndSignature(file: File): Boolean = runCatching {
        val pm = context.packageManager
        val installedDigests = signingDigestsOfInstalled(pm)
        if (installedDigests.isEmpty()) return false
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES
        @Suppress("DEPRECATION")
        val archive = pm.getPackageArchiveInfo(file.absolutePath, flags) ?: return false
        if (archive.packageName != context.packageName) return false
        val apkDigests = signingDigestsOfInfo(archive)
        apkDigests.isNotEmpty() && apkDigests.any { it in installedDigests }
    }.getOrDefault(false)

    private fun signingDigestsOfInstalled(pm: PackageManager): Set<String> {
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES
        @Suppress("DEPRECATION")
        val info = pm.getPackageInfo(context.packageName, flags)
        return signingDigestsOfInfo(info)
    }

    private fun signingDigestsOfInfo(info: android.content.pm.PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= 28) {
            val s = info.signingInfo ?: return emptySet()
            if (s.hasMultipleSigners()) s.apkContentsSigners else s.signingCertificateHistory
        } else {
            @Suppress("DEPRECATION")
            info.signatures
        } ?: return emptySet()
        return sigs.map { sig ->
            MessageDigest.getInstance("SHA-256").digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
        }.toSet()
    }

    /** 下载完成：校验 sha256 + 包名 + 签名指纹。不一致就删掉重下一次，仍不一致才报错。 */
    private suspend fun onDownloadFinished(release: AppRelease) {
        val file = apkFile(release.versionCode)
        val ok = file != null && withContext(Dispatchers.IO) { isVerifiedApk(file, release) }
        if (ok) {
            prefs.edit().remove(KEY_DOWNLOAD_ID).remove(KEY_DOWNLOAD_CODE).apply()
            _state.value = UpdateState.Ready(release)
        } else {
            file?.let { withContext(Dispatchers.IO) { it.delete() } }
            if (!verifyRetried) {
                verifyRetried = true
                download(release, notice = "文件校验未通过，已重新下载")
            } else {
                _state.value = UpdateState.Failed(release, "安装包校验未通过，请确认来源后重试")
            }
        }
    }

    private fun canInstall(): Boolean = Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls()

    /** 调起系统安装器；没有「安装未知应用」权限时先跳去设置，回来后自动继续。 */
    fun install() {
        val release = when (val st = _state.value) {
            is UpdateState.Ready -> st.release
            is UpdateState.NeedInstallPermission -> st.release
            else -> return
        }
        val file = apkFile(release.versionCode)
        if (file == null || !file.isFile || !isVerifiedApk(file, release)) {
            file?.delete()
            _state.value = UpdateState.Failed(release, "安装包校验未通过，请重新下载")
            return
        }
        if (!canInstall()) {
            _state.value = UpdateState.NeedInstallPermission(release)
            context.startActivity(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            return
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        context.startActivity(
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        _state.value = UpdateState.Ready(release)
    }

    /** 本机已经是这个版本或更高：把留下的旧安装包清掉。 */
    private fun cleanOldApks() {
        val local = localVersionCode
        apkDir()?.listFiles()?.forEach { f ->
            val code = Regex("^union-(\\d+)\\.apk$").find(f.name)?.groupValues?.get(1)?.toLongOrNull() ?: return@forEach
            if (code <= local) f.delete()
        }
    }

    private fun registerReceiverOnce() {
        if (receiverRegistered) return
        receiverRegistered = true
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
                if (id < 0 || id != prefs.getLong(KEY_DOWNLOAD_ID, -1L)) return
                // 轮询协程会收尾；这里只负责在进程刚被拉起、没有轮询时补一次
                val st = _state.value
                val release = (st as? UpdateState.Downloading)?.release ?: return
                if (pollJob?.isActive == true) return
                scope.launch { onDownloadFinished(release) }
            }
        }
        ContextCompat.registerReceiver(
            context, receiver, IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE), ContextCompat.RECEIVER_EXPORTED,
        )
    }

    private companion object {
        const val KEY_LAST_CHECK = "last_check_at"
        const val KEY_RELEASE = "latest_release"
        const val KEY_DOWNLOAD_ID = "download_id"
        const val KEY_DOWNLOAD_CODE = "download_code"
    }
}
