package com.union.feature.play

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.union.core.data.AuthRepository
import com.union.core.data.MiniappRepository
import com.union.core.di.ServerSettings
import com.union.core.network.UnionApiException
import com.union.core.network.dto.Miniapp
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class PlayUiState(
    val loading: Boolean = true,
    val apps: List<Miniapp> = emptyList(),
    val error: String? = null,
    val myUid: String = "",
    val myUsername: String = "",
    val myName: String = "我",
    val myAvatarUid: String? = null,
    /** 服务端根地址（不含 /api/v1），用来拼包内图标。 */
    val assetBase: String = "",
)

@HiltViewModel
class PlayViewModel @Inject constructor(
    private val repo: MiniappRepository,
    private val auth: AuthRepository,
    private val settings: ServerSettings,
    @ApplicationContext private val context: Context,
) : ViewModel() {

    private val _state = MutableStateFlow(PlayUiState())
    val state: StateFlow<PlayUiState> = _state.asStateFlow()

    init {
        // 资料变了（换头像、改昵称）立刻跟上，不等下次进页面
        viewModelScope.launch {
            auth.profile.collect { me ->
                if (me != null) _state.update { it.copy(myUid = me.uid, myUsername = me.username, myName = me.nickname.ifBlank { me.username }, myAvatarUid = me.avatarUid) }
            }
        }
        viewModelScope.launch {
            runCatching { auth.meCached() }.getOrNull()?.let { me ->
                _state.update {
                    if (it.myUid.isNotBlank()) it else it.copy(
                        myUid = me.uid,
                        myUsername = me.username,
                        myName = me.nickname.ifBlank { me.username },
                        myAvatarUid = me.avatarUid,
                    )
                }
            }
            runCatching { auth.me() }.onSuccess { me ->
                _state.update {
                    it.copy(
                        myUid = me.uid,
                        myUsername = me.username,
                        myName = me.nickname.ifBlank { me.username },
                        myAvatarUid = me.avatarUid,
                    )
                }
            }
        }
    }

    fun load() {
        viewModelScope.launch {
            val base = runCatching { settings.baseUrl() }.getOrDefault("").trimEnd('/').removeSuffix("/api/v1")
            // 先摆上次的列表（图标走 Coil 磁盘缓存），联网结果回来再覆盖
            val cached = if (_state.value.apps.isEmpty()) runCatching { repo.listCached() }.getOrNull().orEmpty() else emptyList()
            _state.update {
                val apps = it.apps.ifEmpty { cached }
                it.copy(loading = apps.isEmpty(), error = null, assetBase = base, apps = apps)
            }
            runCatching { repo.list() }
                .onSuccess { apps -> _state.update { it.copy(loading = false, apps = apps) } }
                .onFailure { err ->
                    val msg = (err as? UnionApiException)?.message?.takeIf { !it.contains("（") } ?: "没能加载，再试一次"
                    // 已有内容（快照）时不整页报错
                    _state.update { if (it.apps.isNotEmpty()) it.copy(loading = false) else it.copy(loading = false, error = msg) }
                }
        }
    }

    fun open(app: Miniapp) {
        context.startActivity(MiniappActivity.intent(context, app.slug))
    }
}
