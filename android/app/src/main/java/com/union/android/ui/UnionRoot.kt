package com.union.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.mutableStateOf
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.selection.selectable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Build
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.UnionType
import com.union.feature.auth.AuthScreen
import com.union.feature.me.MeScreen
import com.union.feature.play.PlayScreen
import com.union.feature.rituals.RitualsScreen
import com.union.feature.social.BindGuideScreen
import com.union.feature.social.ConnectionsScreen
import com.union.feature.timeline.CalendarScreen
import com.union.feature.timeline.EntryDetailScreen
import com.union.feature.timeline.TimelineScreen

object Routes {
    const val Auth = "auth"
    const val Timeline = "timeline"
    const val Calendar = "calendar"
    const val Play = "play"
    const val Rituals = "rituals"
    const val Me = "me"
    const val Social = "social"
    const val BindGuide = "bind-guide"
    const val Entry = "entry/{uid}"
    fun entry(uid: String) = "entry/$uid"
}

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val LeftTabs = listOf(
    Tab(Routes.Timeline, "今天", Icons.Filled.Home),
    Tab(Routes.Calendar, "日历", Icons.Filled.DateRange),
)
private val RightTabs = listOf(
    Tab(Routes.Play, "工具箱", Icons.Filled.Build),
    Tab(Routes.Rituals, "我们", Icons.Filled.Favorite),
)

/** 四个主 Tab 保留底栏；「我」与「关系」通过顶栏右上角头像进入独立页。 */
private fun tabOf(route: String?): String? = when (route) {
    in (LeftTabs + RightTabs).map { it.route } -> route
    else -> null
}

@Composable
fun UnionRoot(
    signedIn: Boolean,
    onSignedIn: () -> Unit,
    onSignedOut: () -> Unit,
    debugPreviewWait: Boolean = false,
    stagedShare: com.union.core.data.SharePayload? = null,
    onConsumeShare: () -> Unit = {},
) {
    val nav = rememberNavController()
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route
    val current = tabOf(route)
    // 每点一次「写一页」+1，今天页据此打开发布器
    var composeRequest by remember { mutableIntStateOf(0) }
    var composerOpen by remember { mutableStateOf(false) }
    var composeReturnRoute by remember { mutableStateOf<String?>(null) }

    // 分享直达：已登录时立刻切到「今天」页，由 TimelineScreen 接收暂存内容并打开
    // 发布器；未登录时保留在登录页，待 signedIn 变 true 后自动接续进入发布器。
    androidx.compose.runtime.LaunchedEffect(signedIn, stagedShare, route) {
        if (signedIn && stagedShare != null && route != null && route != Routes.Timeline) {
            nav.goTo(Routes.Timeline)
        }
    }

    UnionTheme {
        Box(Modifier.fillMaxSize()) {
            Scaffold(
                bottomBar = {
                    if (signedIn && current != null) {
                        UnionBottomBar(
                            current = current,
                            dimmed = composerOpen,
                            onTab = { if (!composerOpen) nav.goTo(it) },
                            onCompose = {
                                if (!composerOpen) {
                                    if (route != Routes.Timeline) {
                                        composeReturnRoute = current
                                        nav.goTo(Routes.Timeline)
                                    }
                                    composeRequest++
                                }
                            },
                        )
                    }
                },
            ) { padding ->
                // 外层 Scaffold 已经让出了状态栏/导航栏，必须同时标记为已消费：
                // 否则详情页的 TopAppBar、全屏编辑器、看图层里的 statusBarsPadding 会再让一遍，顶部空出两倍状态栏高度
                Box(Modifier.padding(padding).consumeWindowInsets(padding)) {
                    NavHost(
                        navController = nav,
                        startDestination = when {
                            signedIn && debugPreviewWait -> Routes.Rituals
                            signedIn -> Routes.Timeline
                            else -> Routes.Auth
                        },
                    ) {
                        composable(Routes.Auth) {
                            AuthScreen(onAuthed = {
                                onSignedIn()
                                nav.navigate(Routes.Timeline) { popUpTo(Routes.Auth) { inclusive = true } }
                            })
                        }
                        composable(Routes.Timeline) {
                            TimelineScreen(
                                onOpenEntry = { nav.navigate(Routes.entry(it)) },
                                composeRequest = composeRequest,
                                onComposeRequestConsumed = { composeRequest = 0 },
                                onOpenRituals = { nav.goTo(Routes.Rituals) },
                                onOpenBind = { nav.navigate(Routes.BindGuide) },
                                onComposerOpenChange = { open ->
                                    composerOpen = open
                                    if (!open) {
                                        composeReturnRoute?.let { nav.goTo(it) }
                                        composeReturnRoute = null
                                    }
                                },
                                onOpenAccount = { nav.navigate(Routes.Me) },
                                incomingShare = stagedShare,
                                onConsumeShare = onConsumeShare,
                            )
                        }
                        composable(Routes.Calendar) {
                            CalendarScreen(
                                onOpenEntry = { nav.navigate(Routes.entry(it)) },
                                onOpenAccount = { nav.navigate(Routes.Me) },
                            )
                        }
                        composable(Routes.Play) {
                            PlayScreen(
                                onOpenAccount = { nav.navigate(Routes.Me) },
                            )
                        }
                        composable(Routes.Rituals) {
                            RitualsScreen(
                                onOpenBind = { nav.navigate(Routes.BindGuide) },
                                onOpenCompose = { nav.navigate(Routes.Timeline) },
                                onOpenEntry = { nav.navigate(Routes.entry(it)) },
                                onOpenAccount = { nav.navigate(Routes.Me) },
                                debugWaitPreview = debugPreviewWait,
                            )
                        }
                        composable(Routes.BindGuide) {
                            BindGuideScreen(
                                onBack = { nav.popBackStack() },
                                onSoloDone = { nav.goTo(Routes.Timeline) },
                                onWriteFirstPage = {
                                    nav.goTo(Routes.Timeline)
                                    composeRequest++
                                },
                                onOpenToday = { nav.goTo(Routes.Timeline) },
                                onOpenRituals = { nav.goTo(Routes.Rituals) },
                            )
                        }
                        composable(Routes.Me) {
                            MeScreen(
                                onSignedOut = onSignedOut,
                                onOpenConnections = { nav.navigate(Routes.Social) },
                                onBack = { nav.popBackStack() },
                            )
                        }
                        composable(Routes.Social) {
                            ConnectionsScreen(onBack = { nav.popBackStack() })
                        }
                        composable(
                            Routes.Entry,
                            arguments = listOf(navArgument("uid") { type = NavType.StringType }),
                        ) { entry ->
                            EntryDetailScreen(uid = entry.arguments?.getString("uid").orEmpty(), onBack = { nav.popBackStack() })
                        }
                    }
                }
            }
            if (composerOpen) {
                // 弹层期间显式给整窗（含底栏与橘色「+」）压一层均匀深遮罩，并拦截底栏点击
                Box(
                    Modifier
                        .fillMaxSize()
                        .background(com.union.core.designsystem.Union.colors.scrim)
                        .pointerInput(Unit) {
                            detectTapGestures { }
                        },
                )
            }
        }
    }
}

/** 底栏（方案 A）：四项等分，中间 88dp 位放「写一页」，按钮上凸 26dp，外面一圈纸色光环把按钮和内容分开。 */
@Composable
private fun UnionBottomBar(
    current: String,
    dimmed: Boolean = false,
    onTab: (String) -> Unit,
    onCompose: () -> Unit,
) {
    val c = Union.colors
    // 系统手势条/三键导航区：标签完整可见，按钮与内容都不被底边裁切
    Box(Modifier.fillMaxWidth().navigationBarsPadding()) {
    Box(Modifier.fillMaxWidth()) {
        Surface(color = c.glass, modifier = Modifier.fillMaxWidth().padding(top = 26.dp)) {
            Column {
                HorizontalDivider(color = c.line)
                Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    LeftTabs.forEach { TabItem(it, it.route == current, onTab) }
                    Spacer(Modifier.width(88.dp))
                    RightTabs.forEach { TabItem(it, it.route == current, onTab) }
                }
            }
        }
        Box(
            Modifier
                .align(Alignment.TopCenter)
                .size(72.dp)
                .background(c.paper, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier
                    .size(52.dp)
                    .background(if (dimmed) c.ink2.copy(alpha = 0.45f) else c.aInk, CircleShape)
                    .selectable(selected = false, enabled = !dimmed, role = Role.Button, onClick = onCompose)
                    .semantics { contentDescription = "写一页" },
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Filled.Add, contentDescription = null, tint = c.onPrimary.copy(alpha = if (dimmed) 0.6f else 1f), modifier = Modifier.size(26.dp))
            }
        }
    }
    }
}

@Composable
private fun RowScope.TabItem(tab: Tab, selected: Boolean, onTab: (String) -> Unit) {
    val color = if (selected) Union.colors.aInk else Union.colors.ink2
    Column(
        Modifier
            .weight(1f)
            .heightIn(min = 48.dp)
            .selectable(selected = selected, role = Role.Tab, onClick = { onTab(tab.route) }),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        // 当前 Tab：顶部 2dp 印章金短线（不只靠颜色）
        Box(
            Modifier
                .width(20.dp)
                .height(2.dp)
                .background(if (selected) Union.colors.gold else androidx.compose.ui.graphics.Color.Transparent, RoundedCornerShape(2.dp)),
        )
        Icon(tab.icon, contentDescription = null, tint = color, modifier = Modifier.padding(top = 4.dp).size(22.dp))
        Text(tab.label, color = color, fontSize = UnionType.label)
    }
}

private fun androidx.navigation.NavHostController.goTo(route: String) {
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}
