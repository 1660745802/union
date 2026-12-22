package com.union.android

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.fragment.app.FragmentActivity
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewModelScope
import com.union.android.ui.UnionRoot
import com.union.core.data.AuthRepository
import com.union.core.data.WidgetSyncer
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.UnionTheme
import com.union.core.network.SessionStore
import dagger.hilt.android.AndroidEntryPoint
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class RootViewModel @Inject constructor(
    private val store: SessionStore,
    private val auth: AuthRepository,
    private val widgetSyncer: WidgetSyncer,
    private val updater: com.union.core.data.AppUpdater,
) : ViewModel() {
    private val _state = MutableStateFlow(RootUiState())
    val state: StateFlow<RootUiState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            val session = store.session.first()
            if (session == null) {
                widgetSyncer.clear()
                _state.value = RootUiState(ready = true, signedIn = false)
            } else {
                // 有本地会话就直接进首页先看缓存，不等 /me；离线时 me() 失败也保留登录态。
                // 只有令牌已被清掉（刷新失败）才退回登录页。
                _state.value = RootUiState(ready = true, signedIn = true)
                val me = runCatching { auth.me() }.getOrNull()
                if (me == null && store.current() == null) {
                    widgetSyncer.clear()
                    // NavHost 的起始页只在首次组合时生效：换一个 epoch 让整棵导航树按未登录重建
                    _state.value = RootUiState(ready = true, signedIn = false, epoch = _state.value.epoch + 1)
                    return@launch
                }
                runCatching { widgetSyncer.refresh() }
            }
        }
        // 持续监听会话：运行中刷新令牌被服务端吊销（RefreshRejected）清空会话时，立刻递增 epoch 切回登录页
        viewModelScope.launch {
            store.session.drop(1).collect { session ->
                if (session == null && _state.value.signedIn) {
                    widgetSyncer.clear()
                    _state.value = RootUiState(ready = true, signedIn = false, epoch = _state.value.epoch + 1)
                }
            }
        }
    }

    fun onSignedIn() {
        _state.value = _state.value.copy(ready = true, signedIn = true)
        viewModelScope.launch {
            runCatching { widgetSyncer.refresh() }
        }
        // 启动时还没登录就查不了更新；登录成功后补一次
        viewModelScope.launch { runCatching { updater.checkIfDue() } }
    }

    fun onSignedOut() {
        viewModelScope.launch {
            runCatching { auth.logout() }
            widgetSyncer.clear()
            // 递增 epoch 让 NavHost 按未登录起始页重建，避免退出后仍停留在「我」页
            _state.value = RootUiState(ready = true, signedIn = false, epoch = _state.value.epoch + 1)
        }
    }

    fun refreshWidget() {
        if (!_state.value.signedIn) return
        viewModelScope.launch {
            runCatching { widgetSyncer.refresh() }
        }
    }
}

data class RootUiState(val ready: Boolean = false, val signedIn: Boolean = false, val epoch: Int = 0)

@AndroidEntryPoint
class MainActivity : FragmentActivity() {
    @Inject lateinit var shareStaging: com.union.core.data.ShareStagingStore

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) {
            handleShareIntent(intent)
        }
        setContent {
            val vm: RootViewModel = hiltViewModel()
            val state by vm.state.collectAsStateWithLifecycle()
            // 读本地会话只要几毫秒：这段时间留着启动图，不露白屏
            splash.setKeepOnScreenCondition { !vm.state.value.ready }
            val stagedShare by shareStaging.staged.collectAsStateWithLifecycle()

            UnionTheme {
                if (state.ready) {
                    val isDebuggable = (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
                    val debugWait = isDebuggable && intent?.getStringExtra("debug_us_state") == "wait"
                    androidx.compose.runtime.key(state.epoch) { UnionRoot(
                        signedIn = state.signedIn,
                        onSignedIn = vm::onSignedIn,
                        onSignedOut = vm::onSignedOut,
                        debugPreviewWait = debugWait,
                        stagedShare = stagedShare,
                        onConsumeShare = { shareStaging.consume() },
                    ) }
                }
            }
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    private fun handleShareIntent(incoming: android.content.Intent?) {
        val raw = ShareIntentExtractor.extract(incoming) ?: return
        lifecycleScope.launch {
            shareStaging.stageFromUris(raw.text, raw.uris)
        }
    }
}
