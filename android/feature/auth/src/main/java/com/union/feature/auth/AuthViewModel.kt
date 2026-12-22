package com.union.feature.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.union.core.data.AuthRepository
import com.union.core.network.UnionApiException
import com.union.core.network.dto.SetupStatus
import com.union.core.di.ServerSettings
import com.union.core.network.debugLog
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import retrofit2.HttpException
import javax.inject.Inject

data class AuthUiState(
    val loading: Boolean = false,
    val status: SetupStatus? = null,
    val error: String? = null,
    val done: Boolean = false,
    val serverUrl: String = "",
)

@HiltViewModel
class AuthViewModel @Inject constructor(
    private val auth: AuthRepository,
    private val settings: ServerSettings,
) : ViewModel() {
    private val _state = MutableStateFlow(AuthUiState())
    val state: StateFlow<AuthUiState> = _state.asStateFlow()

    init {
        refreshStatus()
    }

    fun refreshStatus() {
        viewModelScope.launch {
            val url = settings.baseUrl()
            val status = runCatching { auth.setupStatus() }.getOrNull()
            _state.update { it.copy(status = status, serverUrl = url) }
        }
    }

    fun setServerUrl(url: String) {
        viewModelScope.launch {
            settings.setBaseUrl(url)
            com.union.core.designsystem.MediaBase.origin = url.trim().removeSuffix("/").removeSuffix("/api/v1").trimEnd('/')
            refreshStatus()
        }
    }

    fun login(username: String, password: String) = run {
        if (username.isBlank() || password.isBlank()) {
            _state.update { it.copy(error = "请填写账号和密码") }
            return@run
        }
        submit { auth.login(username.trim(), password) }
    }

    fun register(username: String, password: String, nickname: String?, inviteCode: String?) = run {
        if (username.isBlank() || password.length < 8) {
            _state.update { it.copy(error = "账号必填，密码至少 8 位") }
            return@run
        }
        submit { auth.register(username.trim(), password, nickname?.trim(), inviteCode?.trim()) }
    }

    fun setup(username: String, password: String, nickname: String?) = run {
        if (username.isBlank() || password.length < 8) {
            _state.update { it.copy(error = "账号必填，密码至少 8 位") }
            return@run
        }
        submit { auth.setup(username.trim(), password, nickname?.trim()) }
    }

    fun clearError() = _state.update { it.copy(error = null) }

    private fun submit(block: suspend () -> Unit) {
        viewModelScope.launch {
            _state.update { it.copy(loading = true, error = null) }
            runCatching { block() }
                .onSuccess { _state.update { it.copy(loading = false, done = true) } }
                .onFailure { e ->
                    debugLog("Union", "auth submit failed", e)
                    val msg = when (e) {
                        is UnionApiException -> e.message
                        is HttpException -> when (e.code()) {
                            401 -> "账号或密码错误"
                            429 -> "尝试太频繁，请稍后再试"
                            else -> "暂时连不上，稍后再试"
                        }
                        else -> "暂时连不上，检查服务器地址"
                    }
                    _state.update { it.copy(loading = false, error = msg) }
                }
        }
    }
}
