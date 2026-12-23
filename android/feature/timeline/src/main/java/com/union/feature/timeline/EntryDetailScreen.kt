package com.union.feature.timeline

import android.content.Context
import android.graphics.Bitmap
import android.provider.Settings
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.union.core.data.DefaultVisibilityPolicy
import com.union.core.data.EntryRepository
import com.union.core.data.RitualRepository
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.UnionAlertDialog
import com.union.core.designsystem.UnionBackHeader
import com.union.core.designsystem.UnionChip
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionTextField
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.isHelperAuthor
import com.union.core.designsystem.MemberSlot
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.PaperGrain
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.VisibilityLevel
import com.union.core.designsystem.layout
import com.union.core.designsystem.mediaUrl
import com.union.core.designsystem.softCard
import com.union.core.designsystem.timeAgo
import com.union.core.network.UnionApiException
import com.union.core.network.isNotFoundError
import com.union.core.network.toDisplayMessage
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.SingletonImageLoader
import coil3.request.SuccessResult
import coil3.toBitmap
import com.union.core.network.dto.Attachment
import com.union.core.network.dto.Entry
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

data class EntryDetailUiState(
    val loading: Boolean = true,
    val entry: Entry? = null,
    val comments: List<Entry> = emptyList(),
    val draft: String = "",
    val sending: Boolean = false,
    val saving: Boolean = false,
    val bound: Boolean = true,
    val notice: String? = null,
    val error: String? = null,
)

@HiltViewModel
class EntryDetailViewModel @Inject constructor(
    private val repo: EntryRepository,
    private val rituals: RitualRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(EntryDetailUiState())
    val state: StateFlow<EntryDetailUiState> = _state.asStateFlow()

    fun load(uid: String) {
        viewModelScope.launch {
            // 从时间轴点进来：本地已有这一条就先上屏（评论用上次的快照），联网结果回来再覆盖
            val cached = if (_state.value.entry?.uid == uid) null else runCatching { repo.entryCached(uid) }.getOrNull()
            val cachedComments = if (cached != null) runCatching { repo.commentsCached(uid) }.getOrNull() else null
            val cachedBound = runCatching { rituals.todayCached()?.bound }.getOrNull()
            _state.update {
                val nextBound = cachedBound ?: it.bound
                if (cached != null) it.copy(loading = false, error = null, entry = cached, comments = cachedComments ?: it.comments, bound = nextBound)
                else it.copy(loading = it.entry?.uid != uid, error = null, bound = nextBound)
            }
            val (entryRes, commentsRes, todayRes) = coroutineScope {
                val eDef = async { runCatching { repo.entry(uid) } }
                val cDef = async { runCatching { repo.comments(uid) } }
                val tDef = async { runCatching { rituals.today() }.getOrNull() }
                Triple(eDef.await(), cDef.await(), tDef.await())
            }
            entryRes.onSuccess { e ->
                val c = commentsRes.getOrElse { _state.value.comments }
                val bound = todayRes?.bound ?: (e.visibility == "couple" || _state.value.bound)
                _state.update { it.copy(loading = false, entry = e, comments = c, bound = bound) }
            }.onFailure { e ->
                _state.update {
                    // 404：这一页已经被删或看不到了，即使有本地副本也不再展示
                    val gone = e.isNotFoundError()
                    if (it.entry != null && !gone) it.copy(loading = false)
                    else it.copy(loading = false, entry = null, error = e.toDisplayMessage("打不开这一页"))
                }
            }
        }
    }

    fun update(uid: String, content: String? = null, visibility: String? = null, onDone: () -> Unit) {
        if (_state.value.saving) return
        viewModelScope.launch {
            _state.update { it.copy(saving = true, error = null, notice = null) }
            runCatching { repo.update(uid, content = content, visibility = visibility) }
                .onSuccess { updated ->
                    _state.update {
                        it.copy(
                            saving = false,
                            entry = updated,
                            notice = if (visibility != null && content == null) "可见范围已更新" else "已保存修改",
                        )
                    }
                    onDone()
                }
                .onFailure { e ->
                    _state.update { it.copy(saving = false, error = e.toDisplayMessage("没保存上，再试一次")) }
                }
        }
    }

    fun clearNotice() = _state.update { it.copy(notice = null) }

    fun delete(uid: String, onDone: () -> Unit) {
        viewModelScope.launch {
            runCatching { repo.delete(uid) }
                .onSuccess { onDone() }
                .onFailure { e -> _state.update { it.copy(error = e.toDisplayMessage("没删掉，再试一次")) } }
        }
    }

    fun stamp(uid: String, stamp: String) {
        viewModelScope.launch {
            val mine = _state.value.entry?.reactions?.any { it.mine } == true
            runCatching {
                repo.react(uid, stamp, mine)
                repo.refreshAndBroadcast(uid)
            }
                .onSuccess { refreshed -> _state.update { it.copy(entry = refreshed) } }
                .onFailure { e -> _state.update { it.copy(error = e.toDisplayMessage("没盖上，再试一次")) } }
        }
    }

    fun setDraft(text: String) = _state.update { it.copy(draft = text) }

    fun send(uid: String) {
        val text = _state.value.draft.trim()
        if (text.isEmpty() || _state.value.sending) return
        viewModelScope.launch {
            _state.update { it.copy(sending = true) }
            runCatching { repo.comment(uid, text) }
                .onSuccess {
                    _state.update { it.copy(sending = false, draft = "") }
                    // 评论数变了：时间轴卡片同步
                    runCatching { repo.refreshAndBroadcast(uid) }
                    load(uid)
                }
                .onFailure { e ->
                    _state.update {
                        it.copy(sending = false, error = (e as? UnionApiException)?.message ?: "没评论上，再试一次")
                    }
                }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EntryDetailScreen(uid: String, onBack: () -> Unit, vm: EntryDetailViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    LaunchedEffect(uid) { vm.load(uid) }
    var menuOpen by remember { mutableStateOf(false) }
    var editingContent by remember { mutableStateOf(false) }
    var editingVisibility by remember { mutableStateOf(false) }
    var confirmPublicVis by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var fullscreenIndex by remember { mutableStateOf<Int?>(null) }
    val detailPhotos = state.entry?.let { e ->
        if (e.locked) emptyList() else e.attachments.filter { it.mimeType.startsWith("image/") }
    }.orEmpty()

    val layout = Union.layout
    val hPad = layout.horizontalPadding
    val maxW = layout.readingMaxWidth

    Scaffold(
        containerColor = c.paper,
        topBar = {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(c.paper),
                contentAlignment = Alignment.Center,
            ) {
                UnionBackHeader(
                    title = "这一页",
                    onBack = onBack,
                    modifier = Modifier
                        .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                        .padding(start = hPad, end = hPad, top = 4.dp),
                    actions = {
                        val e = state.entry
                        if (e != null && e.viewerCanEdit && !isHelperAuthor(e.author)) {
                            val isSystemKind = e.kind in setOf("question", "wish_done", "milestone")
                            Box {
                                IconButton(onClick = { menuOpen = true }) { Icon(Icons.Rounded.MoreHoriz, "更多", tint = c.ink) }
                                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }, containerColor = c.card) {
                                    if (!e.locked && !isSystemKind) {
                                        DropdownMenuItem(
                                            text = { Text("编辑正文", color = c.ink) },
                                            onClick = { menuOpen = false; editingContent = true },
                                        )
                                    }
                                    if (!e.locked && e.kind != "comment") {
                                        DropdownMenuItem(
                                            text = { Text("修改谁能看到", color = c.ink) },
                                            onClick = { menuOpen = false; editingVisibility = true },
                                        )
                                    }
                                    DropdownMenuItem(
                                        text = { Text("删除这一页", color = c.danger) },
                                        onClick = { menuOpen = false; confirmDelete = true },
                                    )
                                }
                            }
                        }
                    },
                )
            }
        },
        bottomBar = {
            // 边到边下 adjustResize 不再缩窗口：评论栏自己让出键盘高度（外层已消费的导航栏不会重复算）
            if (!isHelperAuthor(state.entry?.author)) Column(
                Modifier.fillMaxWidth().background(c.card).imePadding(),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                HorizontalDivider(color = c.line)
                Row(
                    Modifier
                        .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                        .fillMaxWidth()
                        .padding(horizontal = hPad, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier
                            .weight(1f)
                            .height(48.dp)
                            .softCard(RoundedCornerShape(Union.radius.pill), c.paper, dark)
                            .padding(horizontal = 16.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (state.draft.isEmpty()) {
                            Text("写条评论…", fontSize = UnionType.bodyXL, color = c.ink2)
                        }
                        BasicTextField(
                            value = state.draft,
                            onValueChange = vm::setDraft,
                            singleLine = true,
                            textStyle = TextStyle(fontSize = UnionType.bodyXL, color = c.ink),
                            cursorBrush = SolidColor(c.aInk),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    val canSend = !state.sending && state.draft.isNotBlank()
                    Box(
                        Modifier
                            .height(48.dp)
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .background(if (canSend) c.aInk else c.line)
                            .clickable(enabled = canSend, onClickLabel = "发送评论") { vm.send(uid) }
                            .padding(horizontal = 20.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "发送",
                            fontSize = UnionType.bodyXL,
                            fontWeight = FontWeight.Medium,
                            color = if (canSend) c.onPrimary else c.ink2,
                        )
                    }
                }
            }
        },
    ) { padding ->
        Box(
            Modifier.fillMaxSize().padding(padding),
            contentAlignment = Alignment.TopCenter,
        ) {
            when {
                state.loading && state.entry == null -> com.union.core.designsystem.CardSkeleton(
                    Modifier
                        .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                        .padding(horizontal = hPad, vertical = 12.dp),
                )
                state.entry == null && state.error != null -> com.union.core.designsystem.ErrorBlock(
                    message = "没能加载，再试一次",
                    onRetry = { vm.load(uid) },
                    modifier = Modifier.align(Alignment.Center),
                )
                else -> LazyColumn(
                    Modifier
                        .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                        .fillMaxSize(),
                    contentPadding = PaddingValues(horizontal = hPad, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                ) {
                    state.notice?.let { msg ->
                        item(key = "notice") {
                            Text(msg, fontSize = UnionType.note, color = c.aInk, modifier = Modifier.padding(horizontal = 4.dp))
                        }
                    }
                    state.entry?.let { e ->
                        item(key = "entry") {
                            DetailEntryCard(
                                entry = e,
                                onStamp = { vm.stamp(uid, it) },
                                onPhotoClick = { idx -> fullscreenIndex = idx },
                            )
                        }
                    }
                    if (isHelperAuthor(state.entry?.author)) {
                        // 小助手的帖子只能盖章，不开评论
                    } else if (state.comments.isEmpty()) {
                        item(key = "empty-comments") {
                            Column(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(top = 8.dp, start = 4.dp, end = 4.dp, bottom = 24.dp),
                                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
                            ) {
                                Text(
                                    "还没有评论",
                                    fontSize = UnionType.body,
                                    fontWeight = FontWeight.Medium,
                                    color = c.ink,
                                )
                                Text(
                                    "写下你想说的",
                                    fontSize = UnionType.body,
                                    color = c.ink2,
                                )
                            }
                        }
                    } else {
                        items(state.comments, key = { it.uid }) { cm ->
                            val slot = MemberRoles.slotFor(cm.author.uid, cm.author.username, cm.author.nickname)
                            Column(
                                Modifier
                                    .fillMaxWidth()
                                    .softCard(RoundedCornerShape(Union.radius.inner), c.card, dark)
                                    .padding(UnionSpacing.x14),
                                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    com.union.core.designsystem.UnionAvatar(
                                        name = cm.author.nickname.ifBlank { cm.author.username },
                                        slot = slot,
                                        avatarUid = com.union.core.designsystem.AvatarOverrides.resolve(cm.author.uid, cm.author.avatarUid),
                                        size = 28.dp,
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    Text(
                                        cm.author.nickname.ifBlank { cm.author.username },
                                        fontSize = UnionType.body,
                                        fontWeight = FontWeight.SemiBold,
                                        color = c.ink,
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    Text(timeAgo(cm.createdAt), fontSize = UnionType.label, color = c.ink2)
                                }
                                Text(cm.content.orEmpty(), fontSize = UnionType.bodyXL, color = c.ink, lineHeight = UnionType.line22)
                            }
                        }
                    }
                }
            }
        }

        if (editingContent) {
            state.entry?.let { e ->
                var draftText by remember(e.uid) { mutableStateOf(e.content.orEmpty()) }
                val canSave = !state.saving && (draftText.isNotBlank() || e.attachments.isNotEmpty())
                UnionAlertDialog(
                    onDismissRequest = { if (!state.saving) editingContent = false },
                    title = "编辑这一页",
                    content = {
                        UnionTextField(
                            value = draftText,
                            onValueChange = { draftText = it },
                            placeholder = "写下你想留住的…",
                            singleLine = false,
                            minLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    },
                    confirmLabel = if (state.saving) "保存中…" else "保存",
                    confirmEnabled = canSave,
                    onConfirm = {
                        vm.update(uid, content = draftText) { editingContent = false }
                    },
                    onDismiss = { if (!state.saving) editingContent = false },
                )
            }
        }

        if (editingVisibility) {
            state.entry?.let { e ->
                val options = buildList {
                    if (state.bound || e.visibility == "couple") add("couple" to "只有我们俩")
                    add("private" to "只有我自己")
                    add("public" to "所有人（广场）")
                }
                var picked by remember(e.uid, e.visibility) {
                    mutableStateOf(DefaultVisibilityPolicy.normalize(e.visibility))
                }
                UnionAlertDialog(
                    onDismissRequest = { if (!state.saving) editingVisibility = false },
                    title = "修改谁能看到",
                    content = {
                        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                            options.forEach { (key, label) ->
                                UnionChip(
                                    label = label,
                                    selected = picked == key,
                                    onClick = { picked = key },
                                    role = Role.RadioButton,
                                )
                            }
                            if (picked == "public" && e.visibility != "public") {
                                MutedText("改成「所有人」后，广场上都能看到这一页。")
                            }
                        }
                    },
                    confirmLabel = if (state.saving) "保存中…" else "确定",
                    confirmEnabled = !state.saving && picked != e.visibility,
                    onConfirm = {
                        if (picked == "public" && e.visibility != "public") {
                            editingVisibility = false
                            confirmPublicVis = true
                        } else {
                            vm.update(uid, visibility = picked) { editingVisibility = false }
                        }
                    },
                    onDismiss = { if (!state.saving) editingVisibility = false },
                )
            }
        }

        if (confirmPublicVis) {
            UnionAlertDialog(
                onDismissRequest = { if (!state.saving) confirmPublicVis = false },
                title = "公开到广场？",
                content = { MutedText("这一页将变成所有人可见，广场上都能看到它。随时可以再改回私密或只有我们俩。") },
                confirmLabel = if (state.saving) "保存中…" else "确认公开",
                confirmEnabled = !state.saving,
                onConfirm = {
                    vm.update(uid, visibility = "public") { confirmPublicVis = false }
                },
                onDismiss = { if (!state.saving) confirmPublicVis = false },
            )
        }

        if (confirmDelete) {
            DeleteConfirmDialog(
                commentCount = state.entry?.commentCount ?: 0,
                onConfirm = { confirmDelete = false; vm.delete(uid, onBack) },
                onDismiss = { confirmDelete = false },
            )
        }

        val startIdx = fullscreenIndex
        if (startIdx != null && detailPhotos.isNotEmpty()) {
            FullScreenPhotoViewer(
                photos = detailPhotos,
                initialIndex = startIdx.coerceIn(0, detailPhotos.lastIndex),
                onDismiss = { fullscreenIndex = null },
            )
        }
    }
}

/**
 * 详情页主体卡片：照片按原始比例纵向排开，16dp 圆角、8dp 间距，点击进入全屏双指缩放与左右滑切换。
 */
@Composable
private fun DetailEntryCard(
    entry: Entry,
    onStamp: (String) -> Unit,
    onPhotoClick: (Int) -> Unit,
) {
    val dark = isSystemInDarkTheme()
    val c = Union.colors
    val shape = RoundedCornerShape(Union.radius.card)
    val vis = VisibilityLevel.fromKey(entry.visibility)
    val haptics = LocalHapticFeedback.current
    val photos = if (entry.locked) emptyList() else entry.attachments.filter { it.mimeType.startsWith("image/") }

    Column(
        Modifier
            .fillMaxWidth()
            .softCard(shape, c.card, dark, elevation = 4.dp),
    ) {
        Box(Modifier.fillMaxWidth()) {
            PaperGrain(Modifier.matchParentSize())
            Column(
                Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
            ) {
                Row(Modifier.heightIn(min = 36.dp), verticalAlignment = Alignment.CenterVertically) {
                    AvatarDot(entry.author, if (entry.pinned) c.gold else null)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                entry.author.nickname.ifBlank { entry.author.username },
                                fontSize = UnionType.bodyXL,
                                fontWeight = FontWeight.SemiBold,
                                color = c.ink,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            if (isHelperAuthor(entry.author)) {
                                Spacer(Modifier.width(6.dp))
                                HelperTag()
                            }
                        }
                        Text(timeAgo(entry.occurredAt), fontSize = UnionType.label, color = c.ink2)
                    }
                    if (!isHelperAuthor(entry.author)) Row(
                        Modifier
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .background(c.card2)
                            .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
                            .padding(horizontal = 9.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(6.dp).clip(CircleShape).background(vis.color))
                        Spacer(Modifier.width(5.dp))
                        Text(vis.label, fontSize = UnionType.label, color = c.ink2, maxLines = 1)
                    }
                }

                entry.question?.let { q ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Union.radius.inner))
                            .background(c.goldSoft)
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
                    ) {
                        Text("今日一问", fontSize = UnionType.label, fontWeight = FontWeight.Medium, color = c.goldInk)
                        Text(
                            q.text,
                            fontFamily = UnionSerif,
                            fontSize = UnionType.bodyXL,
                            fontWeight = FontWeight.SemiBold,
                            color = c.ink,
                            lineHeight = UnionType.line22,
                        )
                    }
                }

                if (entry.locked) {
                    LockedEnvelope(entry)
                } else if (entry.kind == "question") {
                    QuestionBlock(entry)
                } else if (entry.kind == "wish_done") {
                    WishDoneBlock(entry)
                } else {
                    val titleText = entry.title
                    val contentText = entry.content
                    if (!titleText.isNullOrBlank()) {
                        Text(
                            titleText,
                            fontFamily = UnionSerif,
                            fontSize = UnionType.title1,
                            fontWeight = FontWeight.SemiBold,
                            color = c.ink,
                            lineHeight = UnionType.line24,
                        )
                    }
                    if (!contentText.isNullOrBlank()) {
                        Text(
                            contentText,
                            fontFamily = UnionSerif,
                            fontSize = UnionType.bodyXL,
                            color = c.ink,
                            lineHeight = UnionType.line27,
                        )
                    }
                    if (photos.isNotEmpty()) {
                        Column(
                            Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                        ) {
                            photos.forEachIndexed { idx, att ->
                                DetailOriginalPhoto(
                                    attachment = att,
                                    onClick = { onPhotoClick(idx) },
                                )
                            }
                        }
                    }
                }
            }
        }

        HorizontalDivider(color = c.line.copy(alpha = 0.65f), thickness = 0.5.dp)
        val heart = entry.reactions.firstOrNull { it.stamp == STAMP_HEART }
        val stamped = heart?.mine == true
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .clickable(onClickLabel = if (stamped) "取消红心" else "盖个红心") {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        onStamp(STAMP_HEART)
                    }
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    if (stamped) Icons.Rounded.Favorite else Icons.Outlined.FavoriteBorder,
                    contentDescription = null,
                    tint = if (stamped) c.a else c.ink2,
                    modifier = Modifier.size(20.dp),
                )
                if ((heart?.count ?: 0) > 0) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "${heart?.count}",
                        fontSize = UnionType.note,
                        color = if (stamped) c.aInk else c.ink2,
                    )
                }
            }
        }
    }
}

private sealed interface PhotoLoadState {
    data object Loading : PhotoLoadState
    data class Success(val bitmap: Bitmap, val aspect: Float) : PhotoLoadState
    data object Error : PhotoLoadState
}

@Composable
private fun DetailOriginalPhoto(
    attachment: Attachment,
    onClick: () -> Unit,
) {
    val c = Union.colors
    val context = LocalContext.current
    val url = mediaUrl(attachment.url).orEmpty()
    val metaAspect = run {
        val w = attachment.width ?: 0
        val h = attachment.height ?: 0
        if (w > 0 && h > 0) (w.toFloat() / h.toFloat()).coerceIn(0.35f, 4.0f) else null
    }
    var retryKey by remember { mutableIntStateOf(0) }
    val loadState by produceState<PhotoLoadState>(initialValue = PhotoLoadState.Loading, context, url, retryKey) {
        value = if (url.isBlank()) {
            PhotoLoadState.Error
        } else {
            loadSampledBitmap(context, url)
                ?.let { PhotoLoadState.Success(it.first, it.second) }
                ?: PhotoLoadState.Error
        }
    }
    val aspect = when (val s = loadState) {
        is PhotoLoadState.Success -> s.aspect.coerceIn(0.35f, 4.0f)
        else -> metaAspect ?: (4f / 3f)
    }
    val label = attachment.filename.ifBlank { "照片" }
    Box(
        Modifier
            .fillMaxWidth()
            .aspectRatio(aspect)
            .clip(RoundedCornerShape(Union.radius.md))
            .background(c.sunken)
            .clickable(
                role = Role.Button,
                onClickLabel = when (loadState) {
                    is PhotoLoadState.Error -> "重试加载照片"
                    else -> "全屏查看照片"
                },
                onClick = {
                    if (loadState is PhotoLoadState.Error) retryKey++ else onClick()
                },
            ),
        contentAlignment = Alignment.Center,
    ) {
        when (val s = loadState) {
            is PhotoLoadState.Success -> {
                Image(
                    bitmap = s.bitmap.asImageBitmap(),
                    contentDescription = label,
                    contentScale = ContentScale.FillWidth,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            PhotoLoadState.Loading -> {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                ) {
                    CircularProgressIndicator(color = c.lineCtl, strokeWidth = 2.dp, modifier = Modifier.size(28.dp))
                    Text("照片加载中…", fontSize = UnionType.note, color = c.ink2)
                }
            }
            PhotoLoadState.Error -> {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
                ) {
                    Text("照片没加载出来", fontSize = UnionType.body, color = c.ink2)
                    Text("点击重试", fontSize = UnionType.note, fontWeight = FontWeight.Medium, color = c.aInk)
                }
            }
        }
    }
}

/** 全屏图片查看器：左右滑切换 + 双指缩放 + 双击放大/复原。 */
@Composable
private fun FullScreenPhotoViewer(
    photos: List<Attachment>,
    initialIndex: Int,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val motion = remember {
        runCatching { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f }
            .getOrDefault(true)
    }
    val pagerState = rememberPagerState(initialPage = initialIndex, pageCount = { photos.size })
    var currentZoom by remember { mutableFloatStateOf(1f) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Color(0xFF111014)),
        ) {
            HorizontalPager(
                state = pagerState,
                modifier = Modifier.fillMaxSize(),
            ) { page ->
                ZoomablePhotoPage(
                    attachment = photos[page],
                    active = pagerState.currentPage == page,
                    motion = motion,
                    onScaleChanged = { if (pagerState.currentPage == page) currentZoom = it },
                )
            }

            // 顶栏：关闭 / 页码 / 缩放比例
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.45f))
                        .clickable(role = Role.Button, onClickLabel = "关闭全屏查看", onClick = onDismiss),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Outlined.Close, contentDescription = "关闭", tint = Color.White, modifier = Modifier.size(22.dp))
                }
                Spacer(Modifier.weight(1f))
                if (photos.size > 1) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .background(Color.Black.copy(alpha = 0.45f))
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text(
                            "${pagerState.currentPage + 1} / ${photos.size}",
                            color = Color.White,
                            fontSize = UnionType.note,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
                Spacer(Modifier.weight(1f))
                if (currentZoom > 1.03f) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .background(Color.Black.copy(alpha = 0.45f))
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text(
                            "${(currentZoom * 100).toInt()}%",
                            color = Color.White,
                            fontSize = UnionType.label,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                } else {
                    Spacer(Modifier.size(44.dp))
                }
            }

            // 底部轻提示
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .navigationBarsPadding()
                    .padding(bottom = 18.dp)
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .background(Color.Black.copy(alpha = 0.42f))
                    .padding(horizontal = 14.dp, vertical = 6.dp),
            ) {
                Text(
                    if (photos.size > 1) "双指缩放 · 双击放大 · 左右滑动切换" else "双指缩放 · 双击放大",
                    color = Color.White.copy(alpha = 0.85f),
                    fontSize = UnionType.label,
                )
            }
        }
    }
}

@Composable
private fun ZoomablePhotoPage(
    attachment: Attachment,
    active: Boolean,
    motion: Boolean,
    onScaleChanged: (Float) -> Unit,
) {
    val context = LocalContext.current
    val url = mediaUrl(attachment.url).orEmpty()
    var retryKey by remember { mutableIntStateOf(0) }
    val loadState by produceState<PhotoLoadState>(initialValue = PhotoLoadState.Loading, context, url, retryKey) {
        value = if (url.isBlank()) {
            PhotoLoadState.Error
        } else {
            loadSampledBitmap(context, url)
                ?.let { PhotoLoadState.Success(it.first, it.second) }
                ?: PhotoLoadState.Error
        }
    }

    var targetScale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var viewport by remember { mutableStateOf(Offset(1f, 1f)) }

    LaunchedEffect(active) {
        if (!active) {
            targetScale = 1f
            offset = Offset.Zero
            onScaleChanged(1f)
        }
    }
    val renderedScale by animateFloatAsState(
        targetValue = targetScale,
        animationSpec = tween(durationMillis = if (motion) 180 else 0),
        label = "photoZoom",
    )

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(active) {
                detectTapGestures(
                    onDoubleTap = {
                        if (targetScale > 1.2f) {
                            targetScale = 1f
                            offset = Offset.Zero
                        } else {
                            targetScale = 2.5f
                        }
                        onScaleChanged(targetScale)
                    },
                )
            }
            .pointerInput(active) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    var scaling = false
                    do {
                        val event = awaitPointerEvent()
                        val pressed = event.changes.count { it.pressed }
                        val zoomChange = event.calculateZoom()
                        val panChange = event.calculatePan()
                        if (pressed >= 2) {
                            scaling = true
                        }
                        if (scaling || targetScale > 1.02f) {
                            val nextScale = (targetScale * zoomChange).coerceIn(1f, 5f)
                            val maxX = ((nextScale - 1f) * viewport.x * 0.5f).coerceAtLeast(0f)
                            val maxY = ((nextScale - 1f) * viewport.y * 0.5f).coerceAtLeast(0f)
                            val nextX = (offset.x + panChange.x).coerceIn(-maxX, maxX)
                            val nextY = (offset.y + panChange.y).coerceIn(-maxY, maxY)
                            targetScale = nextScale
                            offset = if (nextScale <= 1.01f) Offset.Zero else Offset(nextX, nextY)
                            onScaleChanged(nextScale)
                            event.changes.forEach { it.consume() }
                        }
                    } while (event.changes.any { it.pressed })
                    scaling = false
                    if (targetScale < 1.03f) {
                        targetScale = 1f
                        offset = Offset.Zero
                        onScaleChanged(1f)
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        viewport = Offset(constraints.maxWidth.toFloat(), constraints.maxHeight.toFloat())
        when (val s = loadState) {
            is PhotoLoadState.Success -> {
                Image(
                    bitmap = s.bitmap.asImageBitmap(),
                    contentDescription = attachment.filename.ifBlank { "照片" },
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            scaleX = renderedScale
                            scaleY = renderedScale
                            translationX = offset.x
                            translationY = offset.y
                        },
                )
            }
            PhotoLoadState.Loading -> {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                ) {
                    CircularProgressIndicator(color = Color.White.copy(alpha = 0.75f), strokeWidth = 2.dp, modifier = Modifier.size(30.dp))
                    Text("照片加载中…", fontSize = UnionType.note, color = Color.White.copy(alpha = 0.75f))
                }
            }
            PhotoLoadState.Error -> {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                ) {
                    Text("照片没加载出来", fontSize = UnionType.body, color = Color.White.copy(alpha = 0.85f))
                    Text(
                        "点击重试",
                        fontSize = UnionType.note,
                        fontWeight = FontWeight.Medium,
                        color = Color(0xFFF2C48D),
                        modifier = Modifier
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .clickable(role = Role.Button, onClickLabel = "重试加载照片") { retryKey++ }
                            .padding(horizontal = 14.dp, vertical = 8.dp),
                    )
                }
            }
        }
    }
}

private suspend fun loadSampledBitmap(context: Context, url: String): Pair<Bitmap, Float>? = withContext(Dispatchers.IO) {
    runCatching {
        val loader = SingletonImageLoader.get(context)
        val result = loader.execute(
            ImageRequest.Builder(context)
                .data(url)
                .size(2048)
                .allowHardware(false)
                .build(),
        )
        val bmp = (result as? SuccessResult)?.image?.toBitmap() ?: return@runCatching null
        bmp to (bmp.width.toFloat() / bmp.height.toFloat().coerceAtLeast(1f))
    }.getOrNull()
}
