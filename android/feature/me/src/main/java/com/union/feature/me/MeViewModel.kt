package com.union.feature.me

import kotlinx.coroutines.flow.drop
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.union.core.data.AppUpdater
import com.union.core.data.AuthRepository
import com.union.core.data.UpdateState
import com.union.core.data.DefaultVisibilityPolicy
import com.union.core.data.DefaultVisibilityStore
import com.union.core.data.EntryRepository
import com.union.core.data.InviteRepository
import com.union.core.data.RitualRepository
import com.union.core.network.DataExporter
import com.union.core.network.ExportCooldown
import com.union.core.network.ExportState
import com.union.core.network.dto.NotifySettings
import com.union.core.network.toDisplayMessage
import com.union.core.di.ServerSettings
import com.union.core.network.UnionApiException
import com.union.core.network.dto.Entry
import com.union.core.network.dto.InviteCode
import com.union.core.network.dto.Me
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.OutputStream
import javax.inject.Inject

data class MeUiState(
    val loading: Boolean = true,
    val me: Me? = null,
    val trash: List<Entry> = emptyList(),
    val serverUrl: String = "",
    val nickname: String = "",
    val bio: String = "",
    val currentPassword: String = "",
    val newPassword: String = "",
    val message: String? = null,
    val error: String? = null,
    val signedOut: Boolean = false,
    val notify: NotifySettings? = null,
    val defaultVisibility: String = DefaultVisibilityPolicy.DEFAULT_KEY,
    val bound: Boolean = false,
    val exportState: ExportState = ExportState.Idle,
    val lastExportAtMs: Long = 0L,
    val pendingExportUri: String? = null,
    val pendingExportName: String = "",
    // 「邀请朋友」：只在邀请制站点显示（对齐 Web InviteCard）。
    val invitesVisible: Boolean = false,
    val invites: List<InviteCode> = emptyList(),
    val invitesLimit: Int = 5,
    val invitesOpenCount: Int = 0,
    val invitesLoading: Boolean = false,
    val invitesError: String? = null,
    val inviteDays: Int = 7,
    val inviteBusy: Boolean = false,
    /** 顶部/底部短提示（已复制、已删除、失败原因）。 */
    val inviteNotice: String? = null,
    /** 新生成的邀请码：UI 监听它做自动复制，完成后调 consumeInviteCopy。 */
    val invitePendingCopy: String? = null,
    /** 换头像：上传 + PATCH 进行中。 */
    val avatarBusy: Boolean = false,
    /** 手动「检查更新」进行中。 */
    val checkingUpdate: Boolean = false,
)

@HiltViewModel
class MeViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val auth: AuthRepository,
    private val entries: EntryRepository,
    private val settings: ServerSettings,
    private val rituals: RitualRepository,
    private val exporter: DataExporter,
    private val defaultVisibilityStore: DefaultVisibilityStore,
    private val inviteRepo: InviteRepository,
    private val updater: AppUpdater,
    private val social: com.union.core.data.SocialRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(MeUiState())
    val state: StateFlow<MeUiState> = _state.asStateFlow()

    /** App 内更新状态：卡片只在有新版本（或下载/安装进行中）时出现。 */
    val update: StateFlow<UpdateState> = updater.state

    fun startUpdate() = updater.startDownload()

    fun installUpdate() = updater.install()

    /** 「我」页底的当前版本号，例如 0.1.26122218。 */
    val appVersionName: String get() = updater.localVersionName

    /** 手动检查更新（无视自动检查的节流），结果写到 message / error。 */
    fun checkUpdate() {
        if (_state.value.checkingUpdate) return
        _state.update { it.copy(checkingUpdate = true, message = null, error = null) }
        viewModelScope.launch {
            val res = runCatching { updater.checkNow() }.getOrNull()
            _state.update {
                it.copy(
                    checkingUpdate = false,
                    message = when (res) {
                        true -> "有新版本，点上面的卡片更新"
                        false -> "已是最新版本"
                        null -> null
                    },
                    error = if (res == null) "没连上服务器，再试一次" else null,
                )
            }
        }
    }

    private fun userKey(uid: String? = _state.value.me?.uid): String = uid?.takeIf { it.isNotBlank() } ?: "current"

    init {
        // 资料变了（换头像、改昵称）立刻跟上，不等下次进页面
        viewModelScope.launch {
            auth.profile.collect { me ->
                if (me != null) _state.update { it.copy(me = me) }
            }
        }
        // 绑定、解绑、屏蔽后（在「绑定与屏蔽」或绑定引导里操作）这里跟着刷新
        viewModelScope.launch {
            social.revision.drop(1).collect { refresh() }
        }
        viewModelScope.launch {
            // 冷启动先摆上次的资料（头像、名字、简介），联网结果回来再覆盖
            val cached = runCatching { auth.meCached() }.getOrNull()
            val today = runCatching { rituals.todayCached() }.getOrNull()
            if (cached != null) {
                _state.update {
                    if (it.me != null) it else it.copy(
                        loading = false,
                        me = cached,
                        nickname = cached.nickname,
                        bio = cached.bio,
                        bound = today?.bound ?: it.bound,
                    )
                }
            }
            refresh()
        }
    }

    fun refresh() {
        viewModelScope.launch {
            val (meResult, trash, notifyResult, today, status) = coroutineScope {
                val meDef = async { runCatching { auth.me() } }
                val trashDef = async { runCatching { entries.trash() }.getOrElse { emptyList() } }
                val notifyDef = async { runCatching { rituals.notifySettings() } }
                val todayDef = async { runCatching { rituals.today() }.getOrNull() }
                val statusDef = async { runCatching { auth.setupStatus() }.getOrNull() }
                RefreshBundle(meDef.await(), trashDef.await(), notifyDef.await(), todayDef.await(), statusDef.await())
            }
            val me = meResult.getOrNull()
            val url = settings.baseUrl()
            val notify = notifyResult.getOrNull()
            val bound = today?.bound ?: false
            if (me != null) {
                com.union.core.designsystem.MemberRoles.bindCouple(me.uid, today?.partner?.uid)
            } else {
                com.union.core.designsystem.MemberRoles.clear()
            }
            val loadError = when {
                meResult.isFailure && _state.value.me == null -> "资料没能加载，再试一次"
                notifyResult.isFailure -> "通知设置没能加载，再试一次"
                else -> null
            }
            val key = userKey(me?.uid)
            val inviteSite = status?.registrationMode == "invite"
            val inviteList = if (inviteSite) runCatching { inviteRepo.mine() }.getOrNull() else null
            val lastExport = ExportCooldown.readLastExportAt(context, key)
            val savedVisibility = DefaultVisibilityPolicy.effective(
                stored = me?.defaultVisibility?.takeIf { it.isNotBlank() }?.let { DefaultVisibilityPolicy.normalize(it) }
                    ?: defaultVisibilityStore.get(key),
                bound = bound,
            )
            _state.update {
                it.copy(
                    loading = false,
                    error = loadError ?: it.error,
                    // 离线时保留快照里的资料，不把页面清空
                    me = me ?: it.me,
                    trash = trash,
                    serverUrl = url,
                    nickname = me?.nickname ?: it.nickname,
                    bio = me?.bio ?: it.bio,
                    notify = notify,
                    defaultVisibility = savedVisibility,
                    bound = if (today != null) bound else it.bound,
                    lastExportAtMs = lastExport,
                    invitesVisible = inviteSite,
                    invitesLoading = false,
                    invites = inviteList?.items ?: it.invites,
                    invitesLimit = inviteList?.limit ?: it.invitesLimit,
                    invitesOpenCount = inviteList?.openCount ?: it.invitesOpenCount,
                    invitesError = if (inviteSite && inviteList == null) "没读出来，稍后再试" else null,
                )
            }
        }
    }

    fun setInviteDays(days: Int) {
        if (days !in listOf(1, 7, 30)) return
        _state.update { it.copy(inviteDays = days) }
    }

    fun refreshInvites() {
        if (_state.value.invitesLoading) return
        _state.update { it.copy(invitesLoading = true, invitesError = null) }
        viewModelScope.launch {
            runCatching { inviteRepo.mine() }
                .onSuccess { list ->
                    _state.update {
                        it.copy(
                            invitesLoading = false,
                            invitesError = null,
                            invites = list.items,
                            invitesLimit = list.limit,
                            invitesOpenCount = list.openCount,
                        )
                    }
                }
                .onFailure {
                    _state.update { it.copy(invitesLoading = false, invitesError = "没读出来，稍后再试") }
                }
        }
    }

    fun createInvite() {
        val s = _state.value
        if (s.inviteBusy || s.invitesOpenCount >= s.invitesLimit) return
        val days = s.inviteDays
        _state.update { it.copy(inviteBusy = true) }
        viewModelScope.launch {
            runCatching { inviteRepo.create(days) }
                .onSuccess { inv ->
                    val list = runCatching { inviteRepo.mine() }.getOrNull()
                    _state.update {
                        it.copy(
                            inviteBusy = false,
                            invites = list?.items ?: (listOf(inv) + it.invites),
                            invitesLimit = list?.limit ?: it.invitesLimit,
                            invitesOpenCount = list?.openCount ?: (it.invitesOpenCount + 1),
                            invitesError = null,
                            invitePendingCopy = inv.code,
                        )
                    }
                }
                .onFailure { e ->
                    _state.update {
                        it.copy(
                            inviteBusy = false,
                            inviteNotice = (e as? UnionApiException)?.message ?: "没生成成功，再试一次",
                        )
                    }
                }
        }
    }

    fun deleteInvite(id: Long) {
        viewModelScope.launch {
            runCatching { inviteRepo.remove(id) }
                .onSuccess {
                    val list = runCatching { inviteRepo.mine() }.getOrNull()
                    _state.update {
                        if (list != null) {
                            it.copy(
                                invites = list.items,
                                invitesLimit = list.limit,
                                invitesOpenCount = list.openCount,
                                inviteNotice = "已删除",
                            )
                        } else {
                            it.copy(
                                invites = it.invites.filterNot { x -> x.id == id },
                                invitesOpenCount = (it.invitesOpenCount - 1).coerceAtLeast(0),
                                inviteNotice = "已删除",
                            )
                        }
                    }
                }
                .onFailure { e ->
                    _state.update { it.copy(inviteNotice = (e as? UnionApiException)?.message ?: "没删掉，再试一次") }
                }
        }
    }

    fun consumeInviteCopy() = _state.update { it.copy(invitePendingCopy = null) }

    fun showInviteNotice(text: String) = _state.update { it.copy(inviteNotice = text) }

    fun clearInviteNotice() = _state.update { it.copy(inviteNotice = null) }

    fun setDefaultVisibility(key: String) {
        if (key !in DefaultVisibilityPolicy.ALLOWED) return
        val prev = _state.value.defaultVisibility
        defaultVisibilityStore.set(userKey(), key)
        val effective = DefaultVisibilityPolicy.effective(key, _state.value.bound)
        _state.update { it.copy(defaultVisibility = effective) }
        viewModelScope.launch {
            runCatching { auth.updateProfile(nickname = null, bio = null, defaultVisibility = key) }
                .onSuccess { me -> _state.update { it.copy(me = me) } }
                .onFailure { e ->
                    defaultVisibilityStore.set(userKey(), prev)
                    _state.update { it.copy(defaultVisibility = prev, error = e.toDisplayMessage("没保存，再试一次")) }
                }
        }
    }

    /** P-C6：三类通知开关（partner / event / capsule）。 */
    fun setNotify(key: String, on: Boolean) {
        viewModelScope.launch {
            runCatching { rituals.updateNotify(key, on) }
                .onSuccess { n -> _state.update { it.copy(notify = n) } }
                .onFailure { e -> _state.update { it.copy(error = e.toDisplayMessage("没保存，再试一次")) } }
        }
    }

    fun rotateTopic() {
        viewModelScope.launch {
            runCatching { rituals.rotateNotifyTopic() }
                .onSuccess { n -> _state.update { it.copy(notify = n, message = "已换新主题，请在 ntfy 里重新订阅") } }
                .onFailure { e -> _state.update { it.copy(error = e.toDisplayMessage("没成功，再试一次")) } }
        }
    }

    fun testNotify() {
        viewModelScope.launch {
            runCatching { rituals.testNotify() }
                .onSuccess { r -> _state.update { it.copy(message = if (r.sent) "已发送测试推送" else "没有发出去，检查一下订阅") } }
                .onFailure { e -> _state.update { it.copy(error = e.toDisplayMessage("没发出去，再试一次")) } }
        }
    }

    fun setNickname(v: String) = _state.update { it.copy(nickname = v) }

    fun setBio(v: String) = _state.update { it.copy(bio = v) }

    fun setCurrentPassword(v: String) = _state.update { it.copy(currentPassword = v) }

    fun setNewPassword(v: String) = _state.update { it.copy(newPassword = v) }

    fun setServerUrl(url: String) {
        viewModelScope.launch {
            settings.setBaseUrl(url)
            com.union.core.designsystem.MediaBase.origin = url.trim().removeSuffix("/").removeSuffix("/api/v1").trimEnd('/')
            _state.update { it.copy(serverUrl = url, message = "服务器地址已保存") }
        }
    }

    /** 选好图后：先在 IO 线程拷进缓存（拿真实 mime），再传附件并 PATCH /me，结束后清理临时文件。 */
    fun pickAvatar(uri: Uri) {
        viewModelScope.launch {
            _state.update { it.copy(avatarBusy = true, message = null, error = null) }
            runCatching {
                val (file, mime) = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    val resolver = context.contentResolver
                    val m = resolver.getType(uri).orEmpty()
                    require(m.startsWith("image/")) { "头像要用图片" }
                    val ext = when {
                        m.contains("png") -> "png"
                        m.contains("webp") -> "webp"
                        m.contains("gif") -> "gif"
                        else -> "jpg"
                    }
                    val f = java.io.File(context.cacheDir, "avatar-" + System.currentTimeMillis() + "." + ext)
                    resolver.openInputStream(uri)?.use { input -> f.outputStream().use { input.copyTo(it) } }
                        ?: throw IllegalArgumentException("读不到这张图")
                    f to m
                }
                try {
                    auth.setAvatar(file, mime)
                } finally {
                    runCatching { file.delete() }
                }
            }.onSuccess { me ->
                _state.update { it.copy(avatarBusy = false, me = me, message = "头像已更新") }
                refresh()
            }.onFailure { e ->
                val msg = (e as? IllegalArgumentException)?.message ?: e.toDisplayMessage("头像没换成功")
                _state.update { it.copy(avatarBusy = false, error = msg) }
            }
        }
    }

    fun saveProfile() {
        viewModelScope.launch {
            val me = _state.value.me ?: return@launch
            runCatching {
                auth.updateProfile(
                    nickname = _state.value.nickname.trim(),
                    bio = _state.value.bio.trim(),
                    defaultVisibility = null,
                )
            }.onSuccess {
                _state.update { it.copy(message = "已保存") }
                refresh()
            }.onFailure { e ->
                _state.update { it.copy(error = (e as? UnionApiException)?.message ?: "没保存，再试一次") }
            }
        }
    }

    fun changePassword() {
        val s = _state.value
        if (s.currentPassword.isBlank() || s.newPassword.length < 8) {
            _state.update { it.copy(error = "新密码至少 8 位") }
            return
        }
        viewModelScope.launch {
            runCatching { auth.changePassword(s.currentPassword, s.newPassword) }
                .onSuccess {
                    _state.update { it.copy(currentPassword = "", newPassword = "", message = "密码已修改，其他设备需要重新登录") }
                }
                .onFailure { e ->
                    _state.update { it.copy(error = (e as? UnionApiException)?.message ?: "没改成，再试一次") }
                }
        }
    }

    fun restore(uid: String) {
        viewModelScope.launch {
            runCatching { entries.restore(uid) }
                .onSuccess { _state.update { it.copy(message = "已恢复") }; refresh() }
                .onFailure { e -> _state.update { it.copy(error = (e as? UnionApiException)?.message ?: "没恢复，再试一次") } }
        }
    }

    fun purge(uid: String) {
        viewModelScope.launch {
            runCatching { entries.purge(uid) }
                .onSuccess { _state.update { it.copy(message = "已彻底删除") }; refresh() }
                .onFailure { e -> _state.update { it.copy(error = (e as? UnionApiException)?.message ?: "没删掉，再试一次") } }
        }
    }

    /** M2 数据导出：将当前登录账号的数据流式写入 SAF 选好的 zip 位置。 */
    fun exportData(
        uriString: String,
        displayName: String,
        openOutput: () -> OutputStream?,
    ) {
        if (_state.value.exportState is ExportState.Running) return
        val key = userKey()
        if (ExportCooldown.isInCooldown(ExportCooldown.readLastExportAt(context, key))) {
            val now = System.currentTimeMillis()
            _state.update { it.copy(lastExportAtMs = ExportCooldown.readLastExportAt(context, key), exportState = ExportState.Idle) }
            return
        }
        _state.update {
            it.copy(
                exportState = ExportState.Running(0L, 0L, null),
                pendingExportUri = uriString,
                pendingExportName = displayName,
                error = null,
            )
        }
        viewModelScope.launch {
            runCatching {
                val out = withContext(Dispatchers.IO) { openOutput() }
                    ?: throw IllegalStateException("无法写入所选位置")
                out.use { stream ->
                    exporter.exportTo(stream) { written, total ->
                        val fraction = if (total > 0L) (written.toFloat() / total.toFloat()).coerceIn(0f, 1f) else null
                        _state.update { it.copy(exportState = ExportState.Running(written, total, fraction)) }
                    }
                }
            }.onSuccess { bytes ->
                val now = System.currentTimeMillis()
                ExportCooldown.markExportedNow(context, key, now)
                _state.update {
                    it.copy(
                        exportState = ExportState.Success(bytesWritten = bytes, filename = displayName),
                        lastExportAtMs = now,
                        pendingExportUri = null,
                    )
                }
            }.onFailure { e ->
                val isRateLimited = (e as? UnionApiException)?.code == "RATE_LIMITED"
                val now = System.currentTimeMillis()
                if (isRateLimited) {
                    ExportCooldown.markExportedNow(context, key, now)
                }
                val reason = (e as? UnionApiException)?.message
                    ?: e.message?.takeIf { it.isNotBlank() }
                    ?: "导出失败，请检查网络后重试"
                _state.update {
                    it.copy(
                        exportState = ExportState.Failed(reason = reason, isRateLimited = isRateLimited),
                        lastExportAtMs = if (isRateLimited) now else it.lastExportAtMs,
                    )
                }
            }
        }
    }

    fun clearExportState() {
        _state.update { it.copy(exportState = ExportState.Idle, pendingExportUri = null) }
    }

    fun resolveDisplayName(resolver: android.content.ContentResolver, uri: Uri): String {
        val queried = runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
        return queried?.takeIf { it.isNotBlank() } ?: uri.lastPathSegment?.substringAfterLast('/') ?: "union-export.zip"
    }

    fun logout() {
        viewModelScope.launch {
            runCatching { auth.logout() }
            _state.update { it.copy(signedOut = true) }
        }
    }

    fun clearFeedback() = _state.update { it.copy(message = null, error = null) }

    private data class RefreshBundle(
        val me: Result<Me>,
        val trash: List<Entry>,
        val notify: Result<NotifySettings>,
        val today: com.union.core.network.dto.TodaySummary?,
        val status: com.union.core.network.dto.SetupStatus?,
    )
}
