package com.union.feature.social

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.union.core.data.AuthRepository
import com.union.core.data.SocialRepository
import com.union.core.network.UnionApiException
import com.union.core.network.dto.BlockedUser
import com.union.core.network.dto.CoupleState
import com.union.core.network.dto.UserBrief
import com.union.core.network.toDisplayMessage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class ConnectionsUiState(
    val loading: Boolean = true,
    val couple: CoupleState? = null,
    val blocked: List<BlockedUser> = emptyList(),
    val query: String = "",
    val results: List<UserBrief> = emptyList(),
    val busy: Boolean = false,
    val error: String? = null,
    val message: String? = null,
)

@HiltViewModel
class ConnectionsViewModel @Inject constructor(
    private val repo: SocialRepository,
    private val auth: AuthRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(ConnectionsUiState())
    val state: StateFlow<ConnectionsUiState> = _state.asStateFlow()
    private var searchJob: Job? = null

    init {
        load()
    }

    fun load() {
        viewModelScope.launch {
            // 先摆上次的绑定状态，联网结果回来再覆盖
            val cached = if (_state.value.couple == null) runCatching { repo.coupleCached() }.getOrNull() else null
            _state.update {
                val c = it.couple ?: cached
                it.copy(loading = c == null, error = null, couple = c)
            }
            val (coupleRes, blocksRes) = coroutineScope {
                val coupleDef = async { runCatching { repo.couple() } }
                val blocksDef = async { runCatching { repo.blocks() } }
                coupleDef.await() to blocksDef.await()
            }
            coupleRes
                .onSuccess { c -> _state.update { it.copy(loading = false, couple = c) } }
                .onFailure { _ ->
                    _state.update { if (it.couple != null) it.copy(loading = false) else it.copy(loading = false, error = "没能加载，再试一次") }
                }
            blocksRes.onSuccess { list -> _state.update { it.copy(blocked = list) } }
        }
    }

    fun setQuery(q: String) {
        _state.update { it.copy(query = q) }
        searchJob?.cancel()
        if (q.isBlank()) {
            _state.update { it.copy(results = emptyList()) }
            return
        }
        searchJob = viewModelScope.launch {
            delay(250)
            val trimmed = q.trim()
            val list = runCatching { repo.searchUsers(trimmed) }.getOrElse { emptyList() }
            if (_state.value.query.trim() == trimmed) {
                _state.update { it.copy(results = list) }
            }
        }
    }

    fun requestCouple(username: String) = act({ repo.requestCouple(username) }, "绑定请求已发出")

    fun acceptCouple(uid: String, startDate: String? = null) = act({ repo.acceptCouple(uid, startDate) }, "已绑定")

    fun enterSolo(onDone: () -> Unit) {
        viewModelScope.launch {
            runCatching { auth.setSoloMode(true) }
            onDone()
        }
    }

    fun declineCouple(uid: String) = act({ repo.declineCouple(uid) }, "已拒绝")

    /** 发起方撤回自己发出的请求，与对方「拒绝」同一个接口，提示不同。 */
    fun withdrawCouple(uid: String) = act({ repo.declineCouple(uid) }, "已撤回请求")

    fun requestUnbind(uid: String) = act({ repo.requestUnbind(uid) }, "已请求解绑")

    fun confirmUnbind(uid: String) = act({ repo.confirmUnbind(uid) }, "已解绑")

    fun withdrawUnbind(uid: String) = act({ repo.withdrawUnbind(uid) }, "已撤回解绑请求")

    fun block(uid: String) = act({ repo.block(uid) }, "已屏蔽，ta 的内容不会再出现")

    fun unblock(uid: String) = act({ repo.unblock(uid) }, "已取消屏蔽")

    private fun act(block: suspend () -> Any, ok: String) {
        if (_state.value.busy) return
        viewModelScope.launch {
            _state.update { it.copy(busy = true, error = null, message = null) }
            runCatching { block() }
                .onSuccess { _state.update { it.copy(busy = false, message = ok) }; load() }
                .onFailure { e ->
                    _state.update {
                        it.copy(busy = false, error = e.toDisplayMessage("没成功，再试一次"))
                    }
                }
        }
    }

    fun clearMessage() = _state.update { it.copy(message = null, error = null) }

    /** 静默轮询情侣状态（绑定向导 Step 2 每 10 秒调用），不切 loading，状态变为 active 时清掉旧消息。 */
    fun pollCouple() {
        viewModelScope.launch {
            val fresh = runCatching { repo.couple() }.getOrNull() ?: return@launch
            _state.update { old ->
                if (fresh.status == "active") {
                    old.copy(couple = fresh, message = null)
                } else {
                    old.copy(couple = fresh)
                }
            }
        }
    }
}
