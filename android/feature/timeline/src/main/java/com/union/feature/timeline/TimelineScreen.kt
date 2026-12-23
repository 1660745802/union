package com.union.feature.timeline

import com.union.core.designsystem.Union
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.union.core.data.PendingEntry
import com.union.core.designsystem.AccountAvatarButton
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.UnionCard
import com.union.core.designsystem.UnionPageHeader
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.VisibilityLevel
import com.union.core.designsystem.layout
import com.union.core.designsystem.softCard

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TimelineScreen(
    onOpenEntry: (String) -> Unit,
    composeRequest: Int = 0,
    onComposeRequestConsumed: () -> Unit = {},
    onOpenRituals: () -> Unit = {},
    onOpenBind: () -> Unit = {},
    onComposerOpenChange: (Boolean) -> Unit = {},
    onOpenAccount: () -> Unit = {},
    incomingShare: com.union.core.data.SharePayload? = null,
    onConsumeShare: () -> Unit = {},
    vm: TimelineViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsStateWithLifecycle()
    // 底栏居中「写一页」每点一次递增
    // 请求在外层（UnionRoot）持久保存；处理后必须清零，否则从详情页返回、页面重新进入组合时会再次弹出发布器
    androidx.compose.runtime.LaunchedEffect(composeRequest) {
        if (composeRequest > 0) {
            vm.openComposer()
            onComposeRequestConsumed()
        }
    }
    // 分享直达：消费系统分享内容并打开发布器
    androidx.compose.runtime.LaunchedEffect(incomingShare) {
        val share = incomingShare ?: return@LaunchedEffect
        vm.openComposerWithShare(share.text, share.imageUris)
        onConsumeShare()
    }
    var openStampEntry by remember { mutableStateOf<String?>(null) }
    var confirmDelete by remember { mutableStateOf<com.union.core.network.dto.Entry?>(null) }
    // 发布成功：6 秒内可撤回
    androidx.compose.runtime.LaunchedEffect(state.undoEntry?.uid) {
        if (state.undoEntry != null) {
            kotlinx.coroutines.delay(6_000)
            vm.clearUndo()
        }
    }

    // 入口条的「照片」：选完图直接带图打开发布器
    val photoPicker = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia(9),
    ) { uris ->
        if (uris.isNotEmpty()) {
            vm.openComposer()
            vm.addImages(uris)
        }
    }

    UnionTheme {
        val layout = Union.layout
        val hPad = layout.horizontalPadding
        val maxW = layout.wideMaxWidth
        val twoColumns = layout.isExpanded
        Box(Modifier.fillMaxSize().background(Union.colors.paper)) {
            val inUnion = state.space == Space.Union
            when {
                inUnion && state.loading && state.items.isEmpty() -> Column(
                    Modifier
                        .align(Alignment.TopCenter)
                        .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                        .fillMaxWidth()
                        .padding(start = hPad, end = hPad, top = 4.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
                ) {
                    UnionPageHeader(
                        title = androidx.compose.ui.text.buildAnnotatedString {
                            pushStyle(androidx.compose.ui.text.SpanStyle(color = Union.colors.aInk)); append("并"); pop()
                            pushStyle(androidx.compose.ui.text.SpanStyle(color = Union.colors.b)); append("集"); pop()
                        },
                    ) {
                        AccountAvatarButton(
                            name = state.myName,
                            slot = MemberRoles.slotFor(state.myUid, state.myUsername.ifBlank { state.myName }),
                            avatarUid = state.myAvatarUid,
                            onClick = onOpenAccount,
                        )
                    }
                    com.union.core.designsystem.CardSkeleton()
                    com.union.core.designsystem.CardSkeleton()
                }

                inUnion && state.error != null && state.items.isEmpty() -> com.union.core.designsystem.ErrorBlock(
                    message = state.error?.takeIf { it.isNotBlank() && !it.contains("（") } ?: "没能加载，再试一次",
                    onRetry = vm::load,
                    modifier = Modifier.align(Alignment.Center).widthIn(max = 420.dp).padding(horizontal = 20.dp),
                )

                else -> androidx.compose.material3.pulltorefresh.PullToRefreshBox(
                    isRefreshing = state.refreshing,
                    onRefresh = vm::refresh,
                    modifier = Modifier.fillMaxSize(),
                ) {
                Box(
                    Modifier.fillMaxSize(),
                    contentAlignment = Alignment.TopCenter,
                ) {
                // 三个分段各自一份滚动位置，切走再切回来不丢
                val listStates = Space.entries.associateWith { androidx.compose.foundation.lazy.rememberLazyListState() }
                val listState = listStates.getValue(state.space)
                val feed = state.feeds[state.space]
                if (!inUnion) {
                    androidx.compose.runtime.LaunchedEffect(state.space, listState) {
                        androidx.compose.runtime.snapshotFlow {
                            val info = listState.layoutInfo
                            (info.visibleItemsInfo.lastOrNull()?.index ?: 0) >= info.totalItemsCount - 3
                        }.collect { nearEnd -> if (nearEnd) vm.loadMoreFeed(state.space) }
                    }
                }
                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                        .fillMaxSize(),
                    contentPadding = PaddingValues(start = hPad, end = hPad, top = 4.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
                ) {
                    item(key = "brand") {
                        Column {
                            com.union.core.designsystem.UnionPageHeader(
                                title = androidx.compose.ui.text.buildAnnotatedString {
                                    pushStyle(androidx.compose.ui.text.SpanStyle(color = Union.colors.aInk)); append("并"); pop()
                                    pushStyle(androidx.compose.ui.text.SpanStyle(color = Union.colors.b)); append("集"); pop()
                                },
                            ) {
                                AccountAvatarButton(
                                    name = state.myName,
                                    slot = MemberRoles.slotFor(state.myUid, state.myUsername.ifBlank { state.myName }),
                                    avatarUid = state.myAvatarUid,
                                    onClick = onOpenAccount,
                                )
                            }
                            state.notice?.let { n ->
                                Spacer(Modifier.height(8.dp))
                                Text(
                                    n,
                                    color = Union.colors.goldInk,
                                    fontSize = UnionType.note,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .background(Union.colors.goldSoft, RoundedCornerShape(Union.radius.inner))
                                        .padding(horizontal = 14.dp, vertical = 10.dp),
                                )
                            }
                        }
                    }
                    item(key = "space-tabs") {
                        com.union.core.designsystem.UnionSegmentedTabs(items = Space.entries, selected = state.space, label = { it.label }, onSelect = vm::selectSpace)
                    }
                    if (!inUnion) {
                        val f = feed ?: SpaceFeed()
                        when {
                            f.loading && f.items.isEmpty() -> {
                                item(key = "feed-skeleton") {
                                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16)) {
                                        com.union.core.designsystem.CardSkeleton()
                                        com.union.core.designsystem.CardSkeleton()
                                    }
                                }
                            }
                            f.error != null && f.items.isEmpty() -> {
                                item(key = "feed-error") {
                                    com.union.core.designsystem.ErrorBlock(
                                        message = f.error,
                                        onRetry = { vm.loadFeed(state.space) },
                                        modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                                    )
                                }
                            }
                            f.loaded && f.items.isEmpty() -> {
                                item(key = "feed-empty") {
                                    if (state.space == Space.Square) {
                                        com.union.core.designsystem.UnionEmpty(
                                            art = com.union.core.R.drawable.empty_plaza,
                                            title = "广场还很安静",
                                            body = "写一页公开的，让大家认识你。",
                                            primary = "写一页" to vm::openComposer,
                                        )
                                    } else {
                                        com.union.core.designsystem.UnionEmpty(
                                            art = com.union.core.R.drawable.empty_timeline,
                                            title = "我的一页还空着",
                                            body = "有些话只想自己留着，就写在这里。",
                                            primary = "写一页" to vm::openComposer,
                                        )
                                    }
                                }
                            }
                            else -> {
                                if (twoColumns) {
                                    items(f.items.chunked(2), key = { row -> state.space.key + "-" + row.joinToString("-") { it.uid } }) { row ->
                                        Row(
                                            modifier = Modifier.fillMaxWidth().animateItem(),
                                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
                                        ) {
                                            row.forEach { entry ->
                                                Box(Modifier.weight(1f)) {
                                                    EntryCard(
                                                        entry = entry,
                                                        onOpen = { onOpenEntry(entry.uid) },
                                                        onStamp = { stamp -> vm.react(entry, stamp) },
                                                    )
                                                }
                                            }
                                            if (row.size == 1) Spacer(Modifier.weight(1f))
                                        }
                                    }
                                } else {
                                    items(f.items, key = { state.space.key + "-" + it.uid }) { entry ->
                                        Box(Modifier.animateItem()) {
                                            EntryCard(
                                                entry = entry,
                                                onOpen = { onOpenEntry(entry.uid) },
                                                onStamp = { stamp -> vm.react(entry, stamp) },
                                            )
                                        }
                                    }
                                }
                                if (f.loadingMore) {
                                    item(key = "feed-more") { com.union.core.designsystem.CardSkeleton() }
                                }
                            }
                        }
                    }
                    if (inUnion) item(key = "today-header") {
                        TodayHeader(
                            today = state.today,
                            myName = state.myName,
                            myAvatarUid = state.myAvatarUid,
                            mySlot = MemberRoles.slotFor(state.myUid, state.myUsername.ifBlank { state.myName }),
                            streak = state.questionStats?.currentRun ?: 0,
                            soloMode = state.soloMode,
                            pendingPartnerName = state.pendingCouple
                                ?.takeIf { it.status == "pending" }
                                ?.couple?.partner
                                ?.let { it.nickname.ifBlank { it.username } },
                            onOpenEntry = onOpenEntry,
                            onOpenRituals = onOpenRituals,
                            onOpenBind = onOpenBind,
                            onEnterSolo = { vm.setSoloMode(true) },
                            greetingBusy = state.greetingBusy,
                            onSendGreeting = { vm.sendGreeting() },
                            todayFailed = state.todayFailed,
                            onRetryToday = vm::retryToday,
                            onCompose = { mode ->
                                when (mode) {
                                    ComposeMode.Text -> vm.openComposer()
                                    ComposeMode.Capsule -> { vm.openComposer(); vm.setCapsule(true) }
                                    ComposeMode.Photo -> photoPicker.launch(
                                        androidx.activity.result.PickVisualMediaRequest(
                                            androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly,
                                        ),
                                    )
                                }
                            },
                        )
                    }
                    if (inUnion && state.items.isEmpty() && state.pending.isEmpty() && !state.loading) {
                        item(key = "empty") { TimelineEmpty(onCompose = vm::openComposer, onOpenRituals = onOpenRituals) }
                    }
                    if (inUnion) items(state.pending, key = { "pending-" + it.clientId }) { p ->
                        Box(Modifier.animateItem()) {
                            PendingCard(p, onRetry = { vm.retryPending(p) }, onDiscard = { vm.discardPending(p) })
                        }
                    }
                    if (inUnion) {
                        if (twoColumns) {
                            items(state.items.chunked(2), key = { row -> row.joinToString("-") { it.uid } }) { row ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().animateItem(),
                                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
                                ) {
                                    row.forEach { entry ->
                                        Box(Modifier.weight(1f)) {
                                            EntryCard(
                                                entry = entry,
                                                onOpen = {
                                                    if (state.selectMode) vm.toggleSelect(entry.uid)
                                                    else onOpenEntry(entry.uid)
                                                },
                                                onStamp = { stamp -> vm.react(entry, stamp) },
                                                selected = if (state.selectMode) (entry.uid in state.selectedUids) else null,
                                                onLongClick = { vm.enterSelectMode(entry.uid) },
                                            )
                                        }
                                    }
                                    if (row.size == 1) Spacer(Modifier.weight(1f))
                                }
                            }
                        } else {
                            items(state.items, key = { it.uid }) { entry ->
                                Box(Modifier.animateItem()) {
                                    EntryCard(
                                        entry = entry,
                                        onOpen = {
                                            if (state.selectMode) vm.toggleSelect(entry.uid)
                                            else onOpenEntry(entry.uid)
                                        },
                                        onStamp = { stamp -> vm.react(entry, stamp) },
                                        selected = if (state.selectMode) (entry.uid in state.selectedUids) else null,
                                        onLongClick = { vm.enterSelectMode(entry.uid) },
                                    )
                                }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(if (state.selectMode) 96.dp else 60.dp)) }
                }
                }
                }
            }

            if (state.selectMode) {
                val c = Union.colors
                val dark = androidx.compose.foundation.isSystemInDarkTheme()
                Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .widthIn(max = 720.dp)
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 14.dp),
                ) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .softCard(RoundedCornerShape(Union.radius.pill), c.card, dark)
                            .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
                            .padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(
                            onClick = vm::exitSelectMode,
                            enabled = !state.draftImporting,
                            modifier = Modifier.heightIn(min = 44.dp),
                        ) {
                            Text("取消", color = c.ink2, fontSize = UnionType.body)
                        }
                        Text(
                            if (state.draftImporting) "正在保存图片到草稿…" else "已选 ${state.selectedUids.size} 项",
                            color = c.ink,
                            fontSize = UnionType.body,
                            fontWeight = androidx.compose.ui.text.font.FontWeight.Medium,
                            modifier = Modifier.weight(1f),
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                        )
                        Box(
                            Modifier
                                .heightIn(min = 44.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(if (!state.draftImporting) c.aInk else c.line)
                                .clickable(enabled = !state.draftImporting) { vm.composeDraftFromSelected() }
                                .padding(horizontal = 18.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                "写草稿",
                                color = c.onPrimary,
                                fontSize = UnionType.body,
                                fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }

        confirmDelete?.let { e ->
            DeleteConfirmDialog(
                commentCount = e.commentCount,
                onConfirm = {
                    vm.delete(e)
                    confirmDelete = null
                },
                onDismiss = { confirmDelete = null },
            )
        }
        state.undoEntry?.let { posted ->
            val postedText = when {
                posted.kind == "capsule" -> "已封存 · ta 也能看到"
                posted.visibility == "public" -> "已发布 · 大家都能看到"
                posted.visibility == "private" -> "已发布 · 只有自己能看"
                else -> "已发布 · ta 也能看到"
            }
            Box(Modifier.fillMaxSize().padding(UnionSpacing.x16), contentAlignment = Alignment.BottomCenter) {
                Row(
                    Modifier
                        .widthIn(max = 520.dp)
                        .fillMaxWidth()
                        .background(Union.colors.ink, RoundedCornerShape(Union.radius.md))
                        .padding(start = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(postedText, color = Union.colors.paper, modifier = Modifier.weight(1f))
                    TextButton(onClick = vm::undoPost, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("撤回", color = Union.colors.paper)
                    }
                }
            }
        }
        androidx.compose.runtime.LaunchedEffect(state.composerOpen) {
            onComposerOpenChange(state.composerOpen)
        }
        if (state.composerOpen) {
            val knownTags = remember(state.items) {
                state.items.flatMap { it.tags }.groupingBy { it }.eachCount().entries
                    .sortedByDescending { it.value }.map { it.key }
            }
            androidx.compose.ui.window.Dialog(
                onDismissRequest = vm::closeComposer,
                properties = androidx.compose.ui.window.DialogProperties(
                    usePlatformDefaultWidth = false,
                    decorFitsSystemWindows = false,
                ),
            ) {
                UnionTheme {
                    var shown by remember { mutableStateOf(false) }
                    androidx.compose.runtime.LaunchedEffect(Unit) { shown = true }
                    androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxSize()) {
                        val isWide = minOf(maxWidth, maxHeight) >= 600.dp
                        val cardMaxH = maxHeight * 0.7f
                        val sheet: @Composable (Boolean) -> Unit = { full ->
                            ComposerSheet(
                                draft = state.draft,
                                bound = state.bound,
                                posting = state.posting,
                                hint = state.composerHint,
                                knownTags = knownTags,
                                starterPrompts = state.starterPrompts,
                                allowed = { vm.allowed(it) },
                                onChange = vm::updateDraft,
                                onCapsule = vm::setCapsule,
                                onPickImages = vm::addImages,
                                onRetryImage = vm::upload,
                                onRemoveImage = vm::removeImage,
                                onOpenBind = {
                                    vm.closeComposer()
                                    onOpenBind()
                                },
                                onSend = vm::post,
                                onDismiss = vm::closeComposer,
                                fullScreen = full,
                            )
                        }
                        if (isWide) {
                            Box(
                                Modifier
                                    .fillMaxSize()
                                    .background(Union.colors.scrim)
                                    .clickable(
                                        indication = null,
                                        interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                                        onClick = vm::closeComposer,
                                    )
                                    .imePadding()
                                    .navigationBarsPadding()
                                    .statusBarsPadding(),
                                contentAlignment = Alignment.Center,
                            ) {
                                androidx.compose.animation.AnimatedVisibility(
                                    visible = shown,
                                    enter = androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(160)) +
                                        androidx.compose.animation.slideInVertically(androidx.compose.animation.core.tween(220)) { it / 12 },
                                ) {
                                    Box(
                                        Modifier
                                            .widthIn(max = 640.dp)
                                            .fillMaxWidth(0.92f)
                                            .heightIn(max = cardMaxH)
                                            .fillMaxHeight()
                                            .softCard(RoundedCornerShape(Union.radius.sheet), Union.colors.paper, androidx.compose.foundation.isSystemInDarkTheme())
                                            .clickable(
                                                indication = null,
                                                interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                                            ) {},
                                    ) { sheet(false) }
                                }
                            }
                        } else {
                            androidx.compose.animation.AnimatedVisibility(
                                visible = shown,
                                enter = androidx.compose.animation.slideInVertically(androidx.compose.animation.core.tween(240)) { it },
                            ) { sheet(true) }
                        }
                    }
                }
            }
        }
    }
}

/** 离线待发条目：显示在时间轴顶部，可手动重试或丢弃。 */
@Composable
private fun PendingCard(p: PendingEntry, onRetry: () -> Unit, onDiscard: () -> Unit) {
    val vis = VisibilityLevel.fromKey(p.input.visibility)
    UnionCard {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (p.failed) "没发出去，再试一次" else if (p.retryNote != null) "待送达 · ${p.retryNote}，稍后自动重试" else "待送达 · 联网后自动发出",
                    color = if (p.failed) MaterialTheme.colorScheme.error else Union.colors.aInk,
                    fontSize = UnionType.label,
                )
                Spacer(Modifier.weight(1f))
                Text(
                    vis.label,
                    color = vis.color,
                    fontSize = UnionType.label,
                    modifier = Modifier
                        .background(vis.color.copy(alpha = 0.14f), RoundedCornerShape(Union.radius.pill))
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            Spacer(Modifier.height(8.dp))
            Text(
                when {
                    p.input.kind == "capsule" -> "时空胶囊 · 封存中"
                    p.input.content.isBlank() -> "[照片]"
                    else -> p.input.content
                } + if (p.pendingImages > 0) "（${p.pendingImages} 张照片待上传）" else "",
                style = MaterialTheme.typography.bodyLarge,
            )
            p.lastError?.let { err ->
                if (p.failed) {
                    Spacer(Modifier.height(6.dp))
                    MutedText(err)
                }
            }
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6)) {
                TextButton(onClick = onRetry) { Text("重试") }
                TextButton(onClick = onDiscard) { Text("丢弃") }
            }
        }
    }
}
