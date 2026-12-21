package com.union.feature.rituals

import android.graphics.BitmapFactory
import android.icu.util.ChineseCalendar
import android.os.Build
import android.provider.Settings
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.compose.SubcomposeAsyncImage
import coil3.compose.SubcomposeAsyncImageContent
import coil3.request.ImageRequest
import coil3.request.crossfade
import java.net.URL
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.HourglassEmpty
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import com.union.core.network.dto.QuestionHistoryItem
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.hilt.navigation.compose.hiltViewModel
import com.union.core.designsystem.AccountAvatarButton
import com.union.core.designsystem.PaperGrain
import com.union.core.R
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionEmpty
import com.union.core.designsystem.mediaUrl
import com.union.core.designsystem.softCard
import com.union.core.network.dto.EventItem
import com.union.core.network.dto.UserBrief
import com.union.core.network.dto.WishItem
import kotlin.math.roundToInt

@Composable
private fun motionEnabled(): Boolean {
    val context = LocalContext.current
    return remember {
        runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
        }.getOrDefault(true)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RitualsScreen(
    onOpenBind: () -> Unit = {},
    onOpenCompose: () -> Unit = {},
    onOpenEntry: (String) -> Unit = {},
    onOpenAccount: () -> Unit = {},
    debugWaitPreview: Boolean = false,
    vm: RitualsViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsState()
    LaunchedEffect(debugWaitPreview, state.loading, state.question) {
        if (debugWaitPreview && !state.loading) {
            vm.applyWaitPreviewOnce()
        }
    }
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val motion = motionEnabled()
    val pullState = rememberPullToRefreshState()

    var answerDraft by rememberSaveable { mutableStateOf("") }
    var wishTitle by rememberSaveable { mutableStateOf("") }
    var completingUid by remember { mutableStateOf<String?>(null) }
    var completeNote by rememberSaveable { mutableStateOf("") }
    var showAddEvent by remember { mutableStateOf(false) }
    var editingEvent by remember { mutableStateOf<EventItem?>(null) }
    var deletingEvent by remember { mutableStateOf<EventItem?>(null) }
    var selectedPastQuestion by remember { mutableStateOf<QuestionHistoryItem?>(null) }

    selectedPastQuestion?.let { past ->
        PastQuestionDetailDialog(
            item = past,
            state = state,
            onDismiss = { selectedPastQuestion = null },
        )
    }

    if (showAddEvent || editingEvent != null) {
        val target = editingEvent
        EventEditorDialog(
            existing = target,
            onDismiss = {
                showAddEvent = false
                editingEvent = null
            },
            onSave = { title, date, repeat, lunar, r7, r1 ->
                if (target == null) {
                    vm.addEvent(title, date, repeat, lunar, r7, r1)
                } else {
                    vm.updateEvent(target.uid, title, date, repeat, lunar, r7, r1)
                }
                showAddEvent = false
                editingEvent = null
            },
        )
    }

    deletingEvent?.let { ev ->
        DeleteEventConfirmDialog(
            event = ev,
            onDismiss = { deletingEvent = null },
            onConfirm = {
                vm.deleteEvent(ev.uid)
                deletingEvent = null
            },
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(c.paper),
        contentAlignment = Alignment.TopCenter,
    ) {
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .widthIn(max = 720.dp),
        ) {
            val wide = maxWidth >= 600.dp
            val hPad = if (wide) 28.dp else 16.dp

            PullToRefreshBox(
                isRefreshing = state.loading,
                onRefresh = vm::refresh,
                state = pullState,
                modifier = Modifier.fillMaxSize(),
                indicator = {
                    PullToRefreshDefaults.Indicator(
                        state = pullState,
                        isRefreshing = state.loading,
                        modifier = Modifier.align(Alignment.TopCenter),
                        containerColor = c.card,
                        color = c.aInk,
                    )
                },
            ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = hPad, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
            ) {
                // 顶栏标题 + 右上角「我」头像入口
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        "我们",
                        fontSize = UnionType.n28,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.Bold,
                        color = c.ink,
                    )
                    AccountAvatarButton(
                        name = state.myName,
                        slot = state.mySlot,
                        avatarUid = state.myAvatarUid,
                        onClick = onOpenAccount,
                    )
                }

                // 情侣头部卡（已绑定：双方重叠头像 + 在一起天数；未绑定：单人引导入口）
                CoupleHeaderCard(
                    state = state,
                    onOpenBind = onOpenBind,
                )

                // 顶部 4 分段 Tab（滑块动画）
                SegmentedTabs(
                    selected = state.tab,
                    motion = motion,
                    onSelect = vm::select,
                )

                // 轻量提示条
                val feedback = state.error ?: state.notice
                if (feedback != null) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Union.radius.sm))
                            .background(if (state.error != null) c.danger.copy(alpha = 0.10f) else c.aSoft)
                            .clickable { vm.clearNotice() }
                            .padding(horizontal = 14.dp, vertical = 11.dp),
                    ) {
                        Text(
                            feedback,
                            fontSize = UnionType.note,
                            color = if (state.error != null) c.danger else c.aInk,
                        )
                    }
                }

                when {
                    state.loading -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(220.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("正在整理你们的记录…", fontSize = UnionType.body, color = c.ink2)
                        }
                    }
                    !state.bound -> {
                        UnboundTabBody(
                            tab = state.tab,
                            onOpenBind = onOpenBind,
                            onOpenCompose = onOpenCompose,
                        )
                    }
                    else -> when (state.tab) {
                        RitualTab.Question -> QuestionTabBody(
                            state = state,
                            answerDraft = answerDraft,
                            onAnswerDraft = { if (it.length <= 500) answerDraft = it },
                            onSubmit = {
                                if (answerDraft.isNotBlank()) {
                                    vm.answer(answerDraft)
                                    answerDraft = ""
                                }
                            },
                            onOpenPastQuestion = { selectedPastQuestion = it },
                        )
                        RitualTab.Wishes -> WishesTabBody(
                            state = state,
                            wishTitle = wishTitle,
                            onWishTitle = { wishTitle = it },
                            onAddWish = {
                                if (wishTitle.isNotBlank()) {
                                    vm.addWish(wishTitle, null)
                                    wishTitle = ""
                                }
                            },
                            completingUid = completingUid,
                            completeNote = completeNote,
                            onStartComplete = { uid ->
                                completingUid = uid
                                completeNote = ""
                            },
                            onCancelComplete = { completingUid = null },
                            onCompleteNote = { completeNote = it },
                            onConfirmComplete = { uid, note ->
                                vm.completeWish(uid, note)
                                completingUid = null
                                completeNote = ""
                            },
                            onDeleteWish = vm::deleteWish,
                            onDrawOne = vm::drawOne,
                            onAddTemplate = vm::addTemplate,
                            onAddTen = vm::addTen,
                            onToggleTemplateLib = vm::toggleTemplateLib,
                            onSelectTemplateCat = vm::selectTemplateCat,
                        )
                        RitualTab.Events -> EventsTabBody(
                            state = state,
                            onOpenAdd = { showAddEvent = true },
                            onEdit = { editingEvent = it },
                            onDelete = { deletingEvent = it },
                            onToggleMemories = vm::toggleEventMemories,
                            onOpenEntry = onOpenEntry,
                        )
                        RitualTab.Memories -> MemoriesTabBody(
                            state = state,
                            onFlipRandom = vm::flipRandom,
                            onOpenYearRecap = vm::openYearRecap,
                            onOpenEntry = onOpenEntry,
                        )
                    }
                }

                Spacer(Modifier.height(16.dp))
            }
            }
        }

        if (state.showYearRecap) {
            YearRecapDialog(
                state = state,
                onSelectYear = vm::selectYear,
                onClose = vm::closeYearRecap,
            )
        }
    }
}

@Composable
private fun CoupleHeaderCard(
    state: RitualsUiState,
    onOpenBind: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val shape = RoundedCornerShape(Union.radius.card)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .softCard(shape, c.card, dark, elevation = 4.dp)
            .clickable(role = Role.Button, onClick = onOpenBind)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // 重叠头像组
        Box(modifier = Modifier.height(46.dp).width(if (state.bound) 76.dp else 46.dp)) {
            SlotAvatar(
                name = state.myName,
                slot = state.mySlot,
                avatarUid = state.myAvatarUid,
                size = 44.dp,
                ring = c.card,
                modifier = Modifier.align(Alignment.CenterStart),
            )
            if (state.bound) {
                SlotAvatar(
                    name = state.partnerName,
                    slot = state.partnerSlot,
                    avatarUid = state.partner?.avatarUid,
                    size = 44.dp,
                    ring = c.card,
                    modifier = Modifier.align(Alignment.CenterEnd),
                )
            }
        }

        Spacer(Modifier.width(12.dp))

        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = if (state.bound) "${state.myName} & ${state.partnerName}" else "${state.myName} · 还没绑定 ta",
                fontSize = UnionType.title3,
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(3.dp))
            val sub = when {
                !state.bound -> "绑定后可以一起答题、记 99 件小事和纪念日"
                state.togetherDays > 1 -> "在一起第 ${state.togetherDays} 天"
                state.togetherDays == 1 -> "今天是在一起的第 1 天"
                else -> "一起记下属于你们的日子"
            }
            Text(
                text = sub,
                fontSize = UnionType.note,
                lineHeight = UnionType.line18,
                color = c.ink2,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (!state.bound) {
            Spacer(Modifier.width(8.dp))
            Text(
                "去绑定 →",
                fontSize = UnionType.note,
                fontWeight = FontWeight.Medium,
                color = c.aInk,
            )
        }
    }
}

@Composable
private fun SlotAvatar(
    name: String,
    slot: com.union.core.designsystem.MemberSlot,
    avatarUid: String?,
    size: Dp,
    ring: Color? = null,
    modifier: Modifier = Modifier,
) {
    val c = Union.colors
    val shape = CircleShape
    val base = Modifier.size(size).clip(shape)
    Box(
        (if (ring != null) base.border(2.dp, ring, shape) else base).then(modifier),
        contentAlignment = Alignment.Center,
    ) {
        val url = avatarUid?.takeIf { it.isNotBlank() }?.let { mediaUrl("/api/v1/attachments/$it") }
        val bitmap by produceState<android.graphics.Bitmap?>(initialValue = null, key1 = url) {
            value = if (url != null) {
                withContext(Dispatchers.IO) {
                    runCatching { URL(url).openStream().use { BitmapFactory.decodeStream(it) } }.getOrNull()
                }
            } else null
        }
        val bmp = bitmap
        if (bmp != null) {
            Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(size).clip(shape),
            )
        } else {
            val memberColor = when (slot) {
                com.union.core.designsystem.MemberSlot.A -> c.a
                com.union.core.designsystem.MemberSlot.B -> c.b
            }
            val bg = memberColor.copy(alpha = 0.15f)
            val initial = name.trim().ifBlank { "·" }.take(1)
            Box(
                modifier = Modifier
                    .size(size)
                    .clip(shape)
                    .background(bg),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    initial,
                    fontSize = (size.value * 0.42f).sp,
                    color = memberColor,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

@Composable
private fun SegmentedTabs(
    selected: RitualTab,
    motion: Boolean,
    onSelect: (RitualTab) -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val tabs = RitualTab.entries
    val index = tabs.indexOf(selected).coerceAtLeast(0)

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(56.dp)
            .softCard(RoundedCornerShape(Union.radius.pill), c.sunken, dark)
            .padding(UnionSpacing.x3),
    ) {
        BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
            val tabWidth = maxWidth / tabs.size
            val targetX = tabWidth * index
            val animX by animateDpAsState(
                targetValue = targetX,
                animationSpec = tween(durationMillis = if (motion) 280 else 0, easing = FastOutSlowInEasing),
                label = "ritualTabIndicator",
            )

            // 浮动胶囊滑块
            Box(
                modifier = Modifier
                    .offset(x = animX)
                    .width(tabWidth)
                    .fillMaxHeight()
                    .softCard(RoundedCornerShape(Union.radius.pill), c.card, dark, elevation = 2.dp),
            )

            Row(modifier = Modifier.fillMaxSize()) {
                tabs.forEach { tab ->
                    val active = tab == selected
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .clickable(role = Role.Tab) { onSelect(tab) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center,
                        ) {
                            Text(
                                tab.label,
                                fontSize = UnionType.body,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                color = if (active) c.ink else c.ink2,
                            )
                            Spacer(Modifier.height(3.dp))
                            Box(
                                modifier = Modifier
                                    .width(18.dp)
                                    .height(2.5.dp)
                                    .clip(RoundedCornerShape(2.dp))
                                    .background(if (active) c.aInk else Color.Transparent),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun UnboundTabBody(
    tab: RitualTab,
    onOpenBind: () -> Unit,
    onOpenCompose: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val (art, title, body) = when (tab) {
        RitualTab.Question -> Triple(
            R.drawable.bind_step1,
            "邀请 ta，一起答每日一问",
            "绑定情侣后，每天都会收到一道专属于你们的问题，各自写完再一起揭晓。",
        )
        RitualTab.Wishes -> Triple(
            R.drawable.bind_step2,
            "把想和 ta 做的小事记在这里",
            "绑定情侣后，一起挑满 99 件小事，每完成一件都会自动生成一条里程碑。",
        )
        RitualTab.Events -> Triple(
            R.drawable.anniversary,
            "记下属于你们的日子",
            "绑定情侣后，可以记下在一起纪念日、生日和重要的日子，公历与农历都能自动换算提醒。",
        )
        RitualTab.Memories -> Triple(
            R.drawable.empty_timeline,
            "把日子慢慢攒成回忆",
            "绑定情侣后，这里会收录你们的「那年今日」和月度回忆，也可以随时随机翻开过去的一页。",
        )
    }

    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16)) {
        SoloGuideCard(
            art = art,
            title = title,
            body = body,
            primaryLabel = "去绑定 ta",
            secondaryLabel = "先自己记一页",
            onPrimary = onOpenBind,
            onSecondary = onOpenCompose,
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .softCard(RoundedCornerShape(Union.radius.card), c.card2, dark)
                .padding(horizontal = 18.dp, vertical = 16.dp),
        ) {
            Text(
                "未绑定期间，你随时可以先用「写一页」记下日常碎碎念（默认仅自己可见，绑定后可选情侣可见）；等 ta 加入后，专属的今日一问、99 件小事、纪念日和回忆都会自动开启。",
                fontSize = UnionType.note,
                lineHeight = UnionType.line20,
                color = c.ink2,
            )
        }
    }
}

@Composable
private fun SoloGuideCard(
    art: Int,
    title: String,
    body: String,
    primaryLabel: String,
    secondaryLabel: String,
    onPrimary: () -> Unit,
    onSecondary: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val shape = RoundedCornerShape(Union.radius.card)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .softCard(shape, c.card, dark, elevation = 6.dp),
    ) {
        PaperGrain(Modifier.matchParentSize(), alpha = 0.025f)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp, vertical = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14),
        ) {
            Image(
                painter = painterResource(art),
                contentDescription = null,
                modifier = Modifier
                    .size(148.dp)
                    .clip(RoundedCornerShape(20.dp)),
                contentScale = ContentScale.Fit,
            )
            Text(
                title,
                fontSize = UnionType.title1,
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
                textAlign = TextAlign.Center,
            )
            Text(
                body,
                fontSize = UnionType.body,
                lineHeight = UnionType.line22,
                color = c.ink2,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(4.dp))
            Row(
                horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .height(48.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(c.aInk)
                        .clickable(role = Role.Button, onClick = onPrimary)
                        .padding(horizontal = 24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(primaryLabel, fontSize = UnionType.body, fontWeight = FontWeight.SemiBold, color = c.onPrimary)
                }
                Box(
                    modifier = Modifier
                        .height(48.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
                        .clickable(role = Role.Button, onClick = onSecondary)
                        .padding(horizontal = 20.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(secondaryLabel, fontSize = UnionType.body, color = c.ink2)
                }
            }
        }
    }
}

@Composable
private fun QuestionTabBody(
    state: RitualsUiState,
    answerDraft: String,
    onAnswerDraft: (String) -> Unit,
    onSubmit: () -> Unit,
    onOpenPastQuestion: (QuestionHistoryItem) -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val q = state.question

    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16)) {
        if (q == null) {
            UnionEmpty(
                art = R.drawable.empty_timeline,
                title = "今天还没有问题",
                body = "稍后再来看看，每天都有一道新问题等着你们。",
            )
        } else {
            val shape = RoundedCornerShape(Union.radius.card)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .softCard(shape, c.card, dark, elevation = 6.dp),
            ) {
                PaperGrain(Modifier.matchParentSize(), alpha = 0.025f)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(UnionSpacing.x20),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
                ) {
                    // 顶行：日期 + 连续/累计天数 pill（金底金墨）
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(formatMonthDayWeekday(q.day), fontSize = UnionType.note, color = c.ink2)
                        val stats = state.questionStats
                        if (stats != null && stats.totalDays > 0) {
                            val label = buildString {
                                append("一起答了 ${stats.totalDays} 天")
                                if (stats.currentRun >= 2) append(" · 连着 ${stats.currentRun} 天")
                            }
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(Union.radius.pill))
                                    .background(c.goldSoft)
                                    .padding(horizontal = 10.dp, vertical = 5.dp),
                            ) {
                                Text(
                                    label,
                                    fontSize = UnionType.label,
                                    fontWeight = FontWeight.Medium,
                                    color = c.goldInk,
                                )
                            }
                        }
                    }

                    // 24sp 衬线题目（核心排版要求）
                    Text(
                        q.text,
                        fontSize = UnionType.head,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.SemiBold,
                        lineHeight = UnionType.line38,
                        color = c.ink,
                    )

                    if (q.revealed) {
                        // 已揭晓：颜色归属人（A 橘 aSoft / B 蓝 bSoft）
                        val aName = if (state.mySlot == com.union.core.designsystem.MemberSlot.A) state.myName else state.partnerName
                        val aAv = if (state.mySlot == com.union.core.designsystem.MemberSlot.A) state.myAvatarUid else state.partner?.avatarUid
                        val aAns = if (state.mySlot == com.union.core.designsystem.MemberSlot.A) q.myAnswer else q.partnerAnswer
                        val bName = if (state.mySlot == com.union.core.designsystem.MemberSlot.B) state.myName else state.partnerName
                        val bAv = if (state.mySlot == com.union.core.designsystem.MemberSlot.B) state.myAvatarUid else state.partner?.avatarUid
                        val bAns = if (state.mySlot == com.union.core.designsystem.MemberSlot.B) q.myAnswer else q.partnerAnswer

                        RevealedAnswerCard(
                            name = aName,
                            isMe = state.mySlot == com.union.core.designsystem.MemberSlot.A,
                            slot = com.union.core.designsystem.MemberSlot.A,
                            avatarUid = aAv,
                            answer = aAns.orEmpty().ifBlank { "（没有作答）" },
                        )
                        RevealedAnswerCard(
                            name = bName,
                            isMe = state.mySlot == com.union.core.designsystem.MemberSlot.B,
                            slot = com.union.core.designsystem.MemberSlot.B,
                            avatarUid = bAv,
                            answer = bAns.orEmpty().ifBlank { "（没有作答）" },
                        )
                        Text(
                            "双方都写完了，答案已揭晓，并生成了一条共享一页。",
                            fontSize = UnionType.note,
                            lineHeight = UnionType.line20,
                            color = c.ink2,
                        )
                    } else {
                        // 未揭晓：两半并排 + 未揭晓半侧模糊遮罩
                        val aName = if (state.mySlot == com.union.core.designsystem.MemberSlot.A) "我" else state.partnerName
                        val aAv = if (state.mySlot == com.union.core.designsystem.MemberSlot.A) state.myAvatarUid else state.partner?.avatarUid
                        val aText = if (state.mySlot == com.union.core.designsystem.MemberSlot.A && q.answered) q.myAnswer else null
                        val aIsMe = state.mySlot == com.union.core.designsystem.MemberSlot.A

                        val bName = if (state.mySlot == com.union.core.designsystem.MemberSlot.B) "我" else state.partnerName
                        val bAv = if (state.mySlot == com.union.core.designsystem.MemberSlot.B) state.myAvatarUid else state.partner?.avatarUid
                        val bText = if (state.mySlot == com.union.core.designsystem.MemberSlot.B && q.answered) q.myAnswer else null
                        val bIsMe = state.mySlot == com.union.core.designsystem.MemberSlot.B

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                        ) {
                            BlurredHalfCard(
                                modifier = Modifier.weight(1f),
                                label = aName,
                                slot = com.union.core.designsystem.MemberSlot.A,
                                avatarUid = aAv,
                                isMe = aIsMe,
                                myAnswerText = aText,
                                partnerName = state.partnerName,
                                waitingForPartner = q.answered,
                                partnerAlreadyWrote = !q.answered && q.partnerAnswered,
                            )
                            BlurredHalfCard(
                                modifier = Modifier.weight(1f),
                                label = bName,
                                slot = com.union.core.designsystem.MemberSlot.B,
                                avatarUid = bAv,
                                isMe = bIsMe,
                                myAnswerText = bText,
                                partnerName = state.partnerName,
                                waitingForPartner = q.answered,
                                partnerAlreadyWrote = !q.answered && q.partnerAnswered,
                            )
                        }

                        if (q.answered) {
                            // 我已经写完了，等 ta 态
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(Union.radius.inner))
                                    .background(c.card2)
                                    .padding(horizontal = 14.dp, vertical = 14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                            ) {
                                Icon(
                                    Icons.Outlined.HourglassEmpty,
                                    contentDescription = null,
                                    tint = c.goldInk,
                                    modifier = Modifier.size(20.dp),
                                )
                                Text(
                                    "双方都写完了才会同时揭晓；你的答案已写好，等${state.partnerName}写完就一起看。",
                                    fontSize = UnionType.note,
                                    lineHeight = UnionType.line20,
                                    color = c.ink,
                                )
                            }
                        } else {
                            if (q.partnerAnswered) {
                                Text(
                                    "${state.partnerName} 已经写好了，写下你的答案就可以一起看。",
                                    fontSize = UnionType.body,
                                    lineHeight = UnionType.line20,
                                    color = c.aInk,
                                )
                            }
                            // 自绘无边框回答输入区
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .softCard(RoundedCornerShape(Union.radius.inner), c.paper, dark)
                                    .padding(UnionSpacing.x14),
                            ) {
                                Box(Modifier.fillMaxWidth().heightIn(min = 96.dp)) {
                                    if (answerDraft.isEmpty()) {
                                        Text("写下你的答案（最多 500 字）", fontSize = UnionType.bodyXL, color = c.ink2)
                                    }
                                    BasicTextField(
                                        value = answerDraft,
                                        onValueChange = onAnswerDraft,
                                        textStyle = TextStyle(fontSize = UnionType.bodyXL, lineHeight = UnionType.line22, color = c.ink),
                                        cursorBrush = SolidColor(c.aInk),
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text("${answerDraft.length}/500", fontSize = UnionType.label, color = c.ink2)
                                val enabled = answerDraft.isNotBlank() && !state.answering
                                Box(
                                    modifier = Modifier
                                        .height(48.dp)
                                        .clip(RoundedCornerShape(Union.radius.pill))
                                        .background(if (enabled) c.aInk else c.sunken)
                                        .clickable(enabled = enabled, role = Role.Button, onClick = onSubmit)
                                        .padding(horizontal = 24.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        if (state.answering) "提交中…" else "提交答案",
                                        fontSize = UnionType.body,
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (enabled) c.onPrimary else c.ink2,
                                    )
                                }
                            }
                            Text(
                                "双方都写完了才会同时揭晓；想到什么就写，不用顾虑对方怎么看。",
                                fontSize = UnionType.note,
                                lineHeight = UnionType.line20,
                                color = c.ink2,
                            )
                        }
                    }
                }
            }
        }

        // 往年今日的一问回放
        state.replay?.let { replay ->
            val shape = RoundedCornerShape(Union.radius.card)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .softCard(shape, c.card, dark, elevation = 4.dp),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(UnionSpacing.x20),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                ) {
                    Text("往年的今天 · ${formatMonthDayWeekday(replay.day)}", fontSize = UnionType.note, color = c.goldInk)
                    Text(
                        replay.text,
                        fontSize = UnionType.title1,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.SemiBold,
                        lineHeight = UnionType.line27,
                        color = c.ink,
                    )
                    replay.mine?.takeIf { it.isNotBlank() }?.let {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(Union.radius.inner))
                                .background(c.aSoft)
                                .padding(UnionSpacing.x14),
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4)) {
                                Text(state.myName, fontSize = UnionType.label, fontWeight = FontWeight.SemiBold, color = c.a)
                                Text(it, fontSize = UnionType.bodyXL, lineHeight = UnionType.line22, color = c.ink)
                            }
                        }
                    }
                    replay.partner?.takeIf { it.isNotBlank() }?.let {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(Union.radius.inner))
                                .background(c.bSoft)
                                .padding(UnionSpacing.x14),
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4)) {
                                Text(state.partnerName, fontSize = UnionType.label, fontWeight = FontWeight.SemiBold, color = c.b)
                                Text(it, fontSize = UnionType.bodyXL, lineHeight = UnionType.line22, color = c.ink)
                            }
                        }
                    }
                }
            }
        }

        // 往期回答（最近 5 天；跨日有历史时逐条可点开看全文，今天首日无历史时给出清晰说明与明晚更新提示）
        PastQuestionsSection(
            state = state,
            todayQuestion = q,
            onOpenPastQuestion = onOpenPastQuestion,
        )
    }
}

private fun formatMonthDayWeekday(ymd: String): String {
    if (ymd.isBlank()) return ymd
    return runCatching {
        val parser = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        val date = parser.parse(ymd) ?: return ymd
        SimpleDateFormat("M月d日 EEE", Locale.CHINA).format(date)
    }.getOrDefault(ymd)
}

@Composable
private fun PastQuestionsSection(
    state: RitualsUiState,
    todayQuestion: com.union.core.network.dto.QuestionItem?,
    onOpenPastQuestion: (QuestionHistoryItem) -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val past = state.pastQuestions.take(5)
    val aName = if (state.mySlot == com.union.core.designsystem.MemberSlot.A) state.myName else state.partnerName
    val bName = if (state.mySlot == com.union.core.designsystem.MemberSlot.B) state.myName else state.partnerName

    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                "往期回答",
                fontSize = UnionType.bodyXL,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
            )
            Text(
                if (past.isNotEmpty()) "最近 ${past.size} 天" else "每天 1 题",
                fontSize = UnionType.label,
                color = c.ink2,
            )
        }

        if (past.isNotEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .softCard(RoundedCornerShape(Union.radius.card), c.card, dark, elevation = 4.dp),
            ) {
                past.forEachIndexed { idx, item ->
                    if (idx > 0) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 18.dp)
                                .height(1.dp)
                                .background(c.line),
                        )
                    }
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 64.dp)
                            .clickable(role = Role.Button) { onOpenPastQuestion(item) }
                            .padding(horizontal = 18.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(
                                formatMonthDayWeekday(item.day),
                                fontSize = UnionType.label,
                                color = c.ink2,
                            )
                            Icon(
                                Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                                contentDescription = "查看全文",
                                tint = c.ink2.copy(alpha = 0.6f),
                                modifier = Modifier.size(18.dp),
                            )
                        }
                        Text(
                            item.text,
                            fontSize = UnionType.bodyXL,
                            fontFamily = FontFamily.Serif,
                            fontWeight = FontWeight.SemiBold,
                            color = c.ink,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(6.dp)
                                    .clip(CircleShape)
                                    .background(c.a),
                            )
                            Text(
                                "$aName：${item.mine ?: "未作答"}",
                                fontSize = UnionType.note,
                                color = c.ink2,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(6.dp)
                                    .clip(CircleShape)
                                    .background(c.b),
                            )
                            Text(
                                "$bName：${item.partner ?: "未揭晓"}",
                                fontSize = UnionType.note,
                                color = c.ink2,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 18.dp)
                        .height(1.dp)
                        .background(c.line),
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 18.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                ) {
                    Icon(
                        Icons.Outlined.HourglassEmpty,
                        contentDescription = null,
                        tint = c.goldInk,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(
                        "明天 00:00 有新的一问",
                        fontSize = UnionType.note,
                        color = c.ink2,
                    )
                }
            }
        } else {
            // 还没有跨日往期记录时：清晰说明空态 + 今晚 00:00 预告 + 本周答题节奏（纯真实当日状态，不造历史）
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .softCard(RoundedCornerShape(Union.radius.card), c.card, dark, elevation = 4.dp)
                    .padding(UnionSpacing.x20),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14),
            ) {
                Text(
                    "还没有往期回答",
                    fontSize = UnionType.bodyXL,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.SemiBold,
                    color = c.ink,
                )
                Text(
                    "每天只有一道新问题。从明天起，答完的每一问都会自动收进这里，随时点开回看你们当时写下的话。",
                    fontSize = UnionType.note,
                    lineHeight = UnionType.line20,
                    color = c.ink2,
                )
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Union.radius.inner))
                        .background(c.card2)
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                ) {
                    WeekRhythmRow(todayQuestion = todayQuestion)
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                ) {
                    Icon(
                        Icons.Outlined.HourglassEmpty,
                        contentDescription = null,
                        tint = c.goldInk,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(
                        "明天 00:00 有新的一问",
                        fontSize = UnionType.note,
                        color = c.ink2,
                    )
                }
            }
        }
    }
}

@Composable
private fun WeekRhythmRow(
    todayQuestion: com.union.core.network.dto.QuestionItem?,
) {
    val c = Union.colors
    val labels = listOf("一", "二", "三", "四", "五", "六", "日")
    // Calendar.MONDAY=2..SUNDAY=1 -> 转为 0..6
    val todayIdx = remember(todayQuestion?.day) {
        runCatching {
            val cal = Calendar.getInstance()
            val t = cal.timeInMillis
            val parsed = SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(todayQuestion?.day.orEmpty())
            if (parsed != null) cal.time = parsed
            val dow = cal.get(Calendar.DAY_OF_WEEK) // 1=Sun, 2=Mon...
            if (dow == Calendar.SUNDAY) 6 else dow - 2
        }.getOrDefault(6)
    }
    val revealed = todayQuestion?.revealed == true
    val halfAnswered = !revealed && (todayQuestion?.answered == true || todayQuestion?.partnerAnswered == true)

    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            labels.forEachIndexed { idx, label ->
                val isToday = idx == todayIdx
                val isPast = idx < todayIdx
                val bg = when {
                    isToday && revealed -> c.goldSoft
                    isToday && halfAnswered -> c.aSoft
                    isToday -> c.card
                    else -> c.sunken.copy(alpha = 0.55f)
                }
                val borderCol = when {
                    isToday && revealed -> c.gold.copy(alpha = 0.7f)
                    isToday -> c.a.copy(alpha = 0.55f)
                    else -> Color.Transparent
                }
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(CircleShape)
                        .background(bg)
                        .border(1.dp, borderCol, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        label,
                        fontSize = UnionType.note,
                        fontWeight = if (isToday) FontWeight.SemiBold else FontWeight.Normal,
                        color = when {
                            isToday && revealed -> c.goldInk
                            isToday -> c.aInk
                            isPast -> c.ink2
                            else -> c.ink2
                        },
                    )
                }
            }
        }
        Text(
            when {
                revealed -> "本周今日已一起答完，每答完一天就亮起一格。"
                halfAnswered -> "今天已有一人写好，等对方写完这一格就会点亮。"
                else -> "写完今天的一问，就会点亮本周的第一格。"
            },
            fontSize = UnionType.label,
            color = c.ink2,
        )
    }
}

@Composable
private fun PastQuestionDetailDialog(
    item: QuestionHistoryItem,
    state: RitualsUiState,
    onDismiss: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    Dialog(onDismissRequest = onDismiss) {
        Box(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 480.dp)
                    .softCard(RoundedCornerShape(Union.radius.sheet), c.card, dark, elevation = 12.dp)
                    .padding(UnionSpacing.x22),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        formatMonthDayWeekday(item.day),
                        fontSize = UnionType.note,
                        color = c.goldInk,
                        fontWeight = FontWeight.Medium,
                    )
                    Text(
                        "关闭",
                        fontSize = UnionType.body,
                        color = c.ink2,
                        modifier = Modifier
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .clickable(role = Role.Button, onClick = onDismiss)
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
                Text(
                    item.text,
                    fontSize = UnionType.titleXL,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.SemiBold,
                    lineHeight = UnionType.line31,
                    color = c.ink,
                )
                RevealedAnswerCard(
                    name = if (state.mySlot == com.union.core.designsystem.MemberSlot.A) state.myName else state.partnerName,
                    isMe = state.mySlot == com.union.core.designsystem.MemberSlot.A,
                    slot = com.union.core.designsystem.MemberSlot.A,
                    avatarUid = if (state.mySlot == com.union.core.designsystem.MemberSlot.A) state.myAvatarUid else state.partner?.avatarUid,
                    answer = (if (state.mySlot == com.union.core.designsystem.MemberSlot.A) item.mine else item.partner)
                        .orEmpty().ifBlank { "当时没有作答" },
                )
                RevealedAnswerCard(
                    name = if (state.mySlot == com.union.core.designsystem.MemberSlot.B) state.myName else state.partnerName,
                    isMe = state.mySlot == com.union.core.designsystem.MemberSlot.B,
                    slot = com.union.core.designsystem.MemberSlot.B,
                    avatarUid = if (state.mySlot == com.union.core.designsystem.MemberSlot.B) state.myAvatarUid else state.partner?.avatarUid,
                    answer = (if (state.mySlot == com.union.core.designsystem.MemberSlot.B) item.mine else item.partner)
                        .orEmpty().ifBlank { "当时没有作答" },
                )
            }
        }
    }
}

@Composable
private fun RevealedAnswerCard(
    name: String,
    isMe: Boolean,
    slot: com.union.core.designsystem.MemberSlot,
    avatarUid: String?,
    answer: String,
) {
    val c = Union.colors
    val bg = if (slot == com.union.core.designsystem.MemberSlot.A) c.aSoft else c.bSoft
    val accent = if (slot == com.union.core.designsystem.MemberSlot.A) c.a else c.b

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Union.radius.inner))
            .background(bg)
            .padding(UnionSpacing.x14),
        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
        ) {
            SlotAvatar(name = name, slot = slot, avatarUid = avatarUid, size = 24.dp)
            Text(
                if (isMe) "$name · 我" else name,
                fontSize = UnionType.note,
                fontWeight = FontWeight.SemiBold,
                color = accent,
            )
        }
        Text(
            answer,
            fontSize = UnionType.bodyXL,
            lineHeight = UnionType.line24,
            color = c.ink,
        )
    }
}

@Composable
private fun BlurredHalfCard(
    modifier: Modifier,
    label: String,
    slot: com.union.core.designsystem.MemberSlot,
    avatarUid: String?,
    isMe: Boolean,
    myAnswerText: String?,
    partnerName: String,
    waitingForPartner: Boolean,
    partnerAlreadyWrote: Boolean,
) {
    val c = Union.colors
    val bg = if (slot == com.union.core.designsystem.MemberSlot.A) c.aSoft else c.bSoft
    val accent = if (slot == com.union.core.designsystem.MemberSlot.A) c.a else c.b
    val canSeeMine = isMe && !myAnswerText.isNullOrBlank()

    Column(
        modifier = modifier
            .heightIn(min = 148.dp)
            .clip(RoundedCornerShape(Union.radius.inner))
            .background(bg)
            .padding(UnionSpacing.x12),
        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
        ) {
            SlotAvatar(name = label, slot = slot, avatarUid = avatarUid, size = 20.dp)
            Text(
                label,
                fontSize = UnionType.label,
                fontWeight = FontWeight.SemiBold,
                color = accent,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (canSeeMine) {
            Text(
                myAnswerText.orEmpty(),
                fontSize = UnionType.body,
                lineHeight = UnionType.line20,
                color = c.ink,
            )
        } else {
            // 未揭晓：底层放模糊文字占位（Android 12+ 原生模糊，低版本低透明兜底），顶层盖锁提示
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 84.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "答案藏在这里等你们一起翻开，写完以后就能看到彼此的心意。",
                    fontSize = UnionType.note,
                    lineHeight = UnionType.line20,
                    color = c.ink2,
                    modifier = Modifier
                        .fillMaxWidth()
                        .then(
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                                Modifier.blur(7.dp)
                            } else {
                                Modifier
                            },
                        ),
                )
                val caption = when {
                    !isMe && partnerAlreadyWrote -> "已写好 · 写完即看"
                    !isMe && waitingForPartner -> "等${partnerName}写完"
                    isMe -> "写下你的答案"
                    else -> "写完一起揭晓"
                }
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(bg.copy(alpha = 0.88f))
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
                ) {
                    Icon(
                        Icons.Outlined.Lock,
                        contentDescription = null,
                        tint = accent,
                        modifier = Modifier.size(13.dp),
                    )
                    Text(
                        caption,
                        fontSize = UnionType.label,
                        fontWeight = FontWeight.Medium,
                        color = accent,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

@Composable
private fun WishesTabBody(
    state: RitualsUiState,
    wishTitle: String,
    onWishTitle: (String) -> Unit,
    onAddWish: () -> Unit,
    completingUid: String?,
    completeNote: String,
    onStartComplete: (String) -> Unit,
    onCancelComplete: () -> Unit,
    onCompleteNote: (String) -> Unit,
    onConfirmComplete: (String, String?) -> Unit,
    onDeleteWish: (String) -> Unit,
    onDrawOne: () -> Unit,
    onAddTemplate: (com.union.core.network.dto.WishTemplate) -> Unit,
    onAddTen: () -> Unit,
    onToggleTemplateLib: () -> Unit,
    onSelectTemplateCat: (String) -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val motion = motionEnabled()
    val totalLimit = 99
    val listCount = state.wishes.size.coerceAtLeast(state.wishesTotal)
    val ratio = (state.wishesDone.toFloat() / totalLimit.toFloat()).coerceIn(0f, 1f)
    val animatedRatio by animateFloatAsState(
        targetValue = ratio,
        animationSpec = tween(if (motion) 450 else 0, easing = FastOutSlowInEasing),
        label = "wishProgress",
    )

    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14)) {
        // 进度环卡
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .softCard(RoundedCornerShape(Union.radius.card), c.card, dark, elevation = 5.dp)
                .padding(UnionSpacing.x18),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
        ) {
            Box(modifier = Modifier.size(66.dp), contentAlignment = Alignment.Center) {
                Canvas(modifier = Modifier.fillMaxSize()) {
                    val stroke = Stroke(width = 6.dp.toPx(), cap = StrokeCap.Round)
                    val inset = 6.dp.toPx() / 2f
                    val arcSize = Size(size.width - inset * 2, size.height - inset * 2)
                    drawArc(
                        color = c.line,
                        startAngle = -90f,
                        sweepAngle = 360f,
                        useCenter = false,
                        topLeft = Offset(inset, inset),
                        size = arcSize,
                        style = stroke,
                    )
                    if (animatedRatio > 0f) {
                        drawArc(
                            color = c.aInk,
                            startAngle = -90f,
                            sweepAngle = 360f * animatedRatio,
                            useCenter = false,
                            topLeft = Offset(inset, inset),
                            size = arcSize,
                            style = stroke,
                        )
                    }
                }
                Text(
                    "${state.wishesDone}/$totalLimit",
                    fontSize = UnionType.note,
                    fontWeight = FontWeight.Bold,
                    color = c.ink,
                )
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4)) {
                Text(
                    "一起做的 99 件小事",
                    fontSize = UnionType.title1,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.SemiBold,
                    color = c.ink,
                )
                Text(
                    "已完成 ${state.wishesDone} 件 · 清单 $listCount 件",
                    fontSize = UnionType.note,
                    color = c.ink2,
                )
                Text(
                    "完成一件会自动生成一条里程碑。",
                    fontSize = UnionType.label,
                    color = c.ink2,
                )
            }
        }

        // 三个操作按钮：随机加 10 件 / 抽一张 / 模板库
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
        ) {
            ActionPill(
                text = if (state.bulkBusy) "正在加…" else "随机加 10 件",
                primary = true,
                enabled = !state.bulkBusy,
                modifier = Modifier.weight(1.15f),
                onClick = onAddTen,
            )
            ActionPill(
                text = "抽一张",
                primary = false,
                enabled = true,
                modifier = Modifier.weight(0.85f),
                onClick = onDrawOne,
            )
            ActionPill(
                text = if (state.showTemplateLib) "收起模板" else "模板库",
                primary = false,
                enabled = true,
                modifier = Modifier.weight(0.9f),
                onClick = onToggleTemplateLib,
            )
        }

        // 抽到的单张模板卡
        state.drawnTemplate?.let { tpl ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Union.radius.card))
                    .background(c.goldSoft)
                    .padding(UnionSpacing.x18),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
            ) {
                Text(
                    FALLBACK_WISH_CATS.firstOrNull { it.first == tpl.cat }?.second ?: "小事模板",
                    fontSize = UnionType.label,
                    fontWeight = FontWeight.Medium,
                    color = c.goldInk,
                )
                Text(
                    tpl.title,
                    fontSize = UnionType.title1,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.SemiBold,
                    lineHeight = UnionType.line27,
                    color = c.ink,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
                    ActionPill(
                        text = "加入清单",
                        primary = true,
                        enabled = true,
                        onClick = { onAddTemplate(tpl) },
                    )
                    ActionPill(
                        text = "换一张",
                        primary = false,
                        enabled = true,
                        onClick = onDrawOne,
                    )
                }
            }
        }

        // 模板库面板
        if (state.showTemplateLib) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .softCard(RoundedCornerShape(Union.radius.card), c.card, dark)
                    .padding(UnionSpacing.x16),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
            ) {
                Text(
                    "模板库",
                    fontSize = UnionType.title3,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.SemiBold,
                    color = c.ink,
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                ) {
                    FALLBACK_WISH_CATS.forEach { (key, label) ->
                        val active = state.selectedTemplateCat == key
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(if (active) c.aSoft else c.card2)
                                .clickable { onSelectTemplateCat(key) },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                label,
                                fontSize = UnionType.label,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                color = if (active) c.aInk else c.ink2,
                            )
                        }
                    }
                }
                val existing = state.wishes.map { it.title }.toSet()
                val list = state.templates.filter { it.cat == state.selectedTemplateCat }
                Column {
                    list.forEachIndexed { idx, tpl ->
                        val already = tpl.title in existing
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 46.dp)
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(
                                tpl.title,
                                fontSize = UnionType.body,
                                color = if (already) c.ink2 else c.ink,
                                modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(8.dp))
                            if (already) {
                                Text("已在清单", fontSize = UnionType.label, color = c.ink2)
                            } else {
                                Box(
                                    modifier = Modifier
                                        .height(44.dp)
                                        .clickable { onAddTemplate(tpl) }
                                        .padding(horizontal = 10.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text("加入", fontSize = UnionType.note, fontWeight = FontWeight.SemiBold, color = c.aInk)
                                }
                            }
                        }
                        if (idx < list.lastIndex) {
                            Box(Modifier.fillMaxWidth().height(1.dp).background(c.line.copy(alpha = 0.6f)))
                        }
                    }
                }
            }
        }

        // 手动添加一件
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .softCard(RoundedCornerShape(Union.radius.card), c.card, dark)
                .padding(horizontal = 14.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
        ) {
            Box(modifier = Modifier.weight(1f).heightIn(min = 44.dp), contentAlignment = Alignment.CenterStart) {
                if (wishTitle.isEmpty()) {
                    Text("想一起做的事…", fontSize = UnionType.bodyXL, color = c.ink2)
                }
                BasicTextField(
                    value = wishTitle,
                    onValueChange = onWishTitle,
                    singleLine = true,
                    textStyle = TextStyle(fontSize = UnionType.bodyXL, color = c.ink),
                    cursorBrush = SolidColor(c.aInk),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            val canAdd = wishTitle.isNotBlank()
            Box(
                modifier = Modifier
                    .height(44.dp)
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .background(if (canAdd) c.aInk else c.sunken)
                    .clickable(enabled = canAdd) {
                        onAddWish()
                    }
                    .padding(horizontal = 18.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "加入",
                    fontSize = UnionType.body,
                    fontWeight = FontWeight.SemiBold,
                    color = if (canAdd) c.onPrimary else c.ink2,
                )
            }
        }

        // 清单列表：进行中在上；已完成沉底单独可折叠一组；删除收进左滑/长按二级确认
        if (state.wishes.isEmpty()) {
            UnionEmpty(
                art = R.drawable.empty_timeline,
                title = "清单还是空的",
                body = "抽一张，或者一次加 10 件，不喜欢的随时删。",
            )
        } else {
            var showDone by rememberSaveable { mutableStateOf(false) }
            var pendingDeleteWish by remember { mutableStateOf<WishItem?>(null) }

            val activeWishes = state.wishes.filter { !it.done }
            val doneWishes = state.wishes.filter { it.done }

            Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12)) {
                if (activeWishes.isNotEmpty()) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .softCard(RoundedCornerShape(Union.radius.card), c.card, dark),
                    ) {
                        activeWishes.forEachIndexed { idx, wish ->
                            WishRow(
                                wish = wish,
                                completing = completingUid == wish.uid,
                                completeNote = completeNote,
                                onStartComplete = { onStartComplete(wish.uid) },
                                onCancelComplete = onCancelComplete,
                                onCompleteNote = onCompleteNote,
                                onConfirmComplete = { note -> onConfirmComplete(wish.uid, note) },
                                onRequestDelete = { pendingDeleteWish = wish },
                            )
                            if (idx < activeWishes.lastIndex) {
                                Box(
                                    Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 16.dp)
                                        .height(1.dp)
                                        .background(c.line.copy(alpha = 0.55f)),
                                )
                            }
                        }
                    }
                }

                if (doneWishes.isNotEmpty()) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .softCard(RoundedCornerShape(Union.radius.card), c.card2, dark),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 52.dp)
                                .clickable(role = Role.Button) { showDone = !showDone }
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                            ) {
                                Text(
                                    "已完成 ${doneWishes.size}",
                                    fontSize = UnionType.body,
                                    fontWeight = FontWeight.Medium,
                                    color = c.ink2,
                                )
                                Text(
                                    if (showDone) "收起" else "展开",
                                    fontSize = UnionType.label,
                                    color = c.ink2,
                                )
                            }
                            Icon(
                                imageVector = if (showDone) Icons.Outlined.KeyboardArrowUp else Icons.Outlined.KeyboardArrowDown,
                                contentDescription = if (showDone) "收起已完成" else "展开已完成",
                                tint = c.ink2,
                                modifier = Modifier.size(20.dp),
                            )
                        }
                        if (showDone) {
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 16.dp)
                                    .height(1.dp)
                                    .background(c.line.copy(alpha = 0.55f)),
                            )
                            doneWishes.forEachIndexed { idx, wish ->
                                WishRow(
                                    wish = wish,
                                    completing = false,
                                    completeNote = completeNote,
                                    onStartComplete = {},
                                    onCancelComplete = onCancelComplete,
                                    onCompleteNote = onCompleteNote,
                                    onConfirmComplete = {},
                                    onRequestDelete = { pendingDeleteWish = wish },
                                )
                                if (idx < doneWishes.lastIndex) {
                                    Box(
                                        Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 16.dp)
                                            .height(1.dp)
                                            .background(c.line.copy(alpha = 0.55f)),
                                    )
                                }
                            }
                        }
                    }
                }
            }

            pendingDeleteWish?.let { target ->
                WishDeleteConfirmDialog(
                    wish = target,
                    onDismiss = { pendingDeleteWish = null },
                    onConfirm = {
                        pendingDeleteWish = null
                        onDeleteWish(target.uid)
                    },
                )
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun WishRow(
    wish: WishItem,
    completing: Boolean,
    completeNote: String,
    onStartComplete: () -> Unit,
    onCancelComplete: () -> Unit,
    onCompleteNote: (String) -> Unit,
    onConfirmComplete: (String?) -> Unit,
    onRequestDelete: () -> Unit,
) {
    val c = Union.colors
    val revealWidthDp = 76.dp
    var rawOffsetDp by remember(wish.uid) { mutableStateOf(0f) }
    val offsetDp by animateDpAsState(
        targetValue = rawOffsetDp.coerceIn(-revealWidthDp.value, 0f).dp,
        animationSpec = tween(durationMillis = if (motionEnabled()) 180 else 0),
        label = "wishSwipe",
    )
    var menuOpen by remember(wish.uid) { mutableStateOf(false) }
    val revealed = offsetDp < (-8).dp

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .pointerInput(wish.uid, revealWidthDp) {
                detectHorizontalDragGestures(
                    onDragEnd = {
                        rawOffsetDp = if (rawOffsetDp < -revealWidthDp.value * 0.45f) -revealWidthDp.value else 0f
                    },
                    onHorizontalDrag = { _, dragAmount ->
                        val next = rawOffsetDp + dragAmount / density
                        rawOffsetDp = next.coerceIn(-revealWidthDp.value, 0f)
                    },
                )
            },
    ) {
        // 底层右侧露出的删除区（左滑露出，点击弹二次确认）
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(c.danger.copy(alpha = 0.12f)),
            contentAlignment = Alignment.CenterEnd,
        ) {
            Box(
                modifier = Modifier
                    .fillMaxHeight()
                    .width(revealWidthDp)
                    .clickable(role = Role.Button) {
                        menuOpen = false
                        onRequestDelete()
                    },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "删除",
                    fontSize = UnionType.note,
                    fontWeight = FontWeight.Medium,
                    color = c.danger,
                )
            }
        }

        // 前景内容层，随左滑左移
        Column(
            modifier = Modifier
                .offset { androidx.compose.ui.unit.IntOffset(offsetDp.roundToPx(), 0) }
                .fillMaxWidth()
                .background(c.card)
                .padding(horizontal = 14.dp, vertical = 6.dp),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .combinedClickable(
                        onClick = {
                            if (revealed) rawOffsetDp = 0f
                        },
                        onLongClick = {
                            rawOffsetDp = 0f
                            menuOpen = true
                        },
                    ),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // 44dp 圆形勾选热区
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .clickable(enabled = !wish.done) {
                            rawOffsetDp = 0f
                            onStartComplete()
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier = Modifier
                            .size(24.dp)
                            .clip(CircleShape)
                            .background(if (wish.done) c.aInk else Color.Transparent)
                            .border(1.6.dp, if (wish.done) c.aInk else c.line, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (wish.done) {
                            Icon(
                                Icons.Outlined.Check,
                                contentDescription = "已完成",
                                tint = c.onPrimary,
                                modifier = Modifier.size(15.dp),
                            )
                        }
                    }
                }

                Spacer(Modifier.width(6.dp))

                Column(modifier = Modifier.weight(1f).padding(vertical = 4.dp)) {
                    Text(
                        wish.title,
                        fontSize = UnionType.bodyXL,
                        lineHeight = UnionType.line22,
                        color = if (wish.done) c.ink2 else c.ink,
                        textDecoration = if (wish.done) TextDecoration.LineThrough else TextDecoration.None,
                    )
                    wish.note?.takeIf { it.isNotBlank() }?.let { note ->
                        Spacer(Modifier.height(2.dp))
                        Text(note, fontSize = UnionType.label, lineHeight = UnionType.line18, color = c.ink2)
                    }
                }

                // 轻量 ⋯ 入口（长按菜单等效），不常显「删除」文字
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button) { menuOpen = true },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        Icons.Outlined.MoreHoriz,
                        contentDescription = "更多操作",
                        tint = c.ink2.copy(alpha = 0.7f),
                        modifier = Modifier.size(20.dp),
                    )
                    DropdownMenu(
                        expanded = menuOpen,
                        onDismissRequest = { menuOpen = false },
                        containerColor = c.card,
                    ) {
                        DropdownMenuItem(
                            text = { Text("删除这件小事", fontSize = UnionType.body, color = c.danger) },
                            onClick = {
                                menuOpen = false
                                onRequestDelete()
                            },
                        )
                    }
                }
            }

            if (completing && !wish.done) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 44.dp, bottom = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Union.radius.inner))
                            .background(c.paper)
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                    ) {
                        Box(Modifier.fillMaxWidth().heightIn(min = 28.dp), contentAlignment = Alignment.CenterStart) {
                            if (completeNote.isEmpty()) {
                                Text("补一句话（可选）", fontSize = UnionType.note, color = c.ink2)
                            }
                            BasicTextField(
                                value = completeNote,
                                onValueChange = onCompleteNote,
                                singleLine = true,
                                textStyle = TextStyle(fontSize = UnionType.note, color = c.ink),
                                cursorBrush = SolidColor(c.aInk),
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        ActionPill(
                            text = "完成",
                            primary = true,
                            enabled = true,
                            onClick = { onConfirmComplete(completeNote) },
                        )
                        ActionPill(
                            text = "取消",
                            primary = false,
                            enabled = true,
                            onClick = onCancelComplete,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun WishDeleteConfirmDialog(
    wish: WishItem,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    Dialog(onDismissRequest = onDismiss) {
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 420.dp)
                    .softCard(RoundedCornerShape(Union.radius.sheet), c.card, dark, elevation = 12.dp)
                    .padding(UnionSpacing.x22),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14),
            ) {
                Text(
                    "删除这件小事？",
                    fontSize = UnionType.title1,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    color = c.ink,
                )
                Text(
                    "确定删除「${wish.title}」吗？删除后不会再出现在清单里。",
                    fontSize = UnionType.body,
                    lineHeight = UnionType.line22,
                    color = c.ink2,
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .height(48.dp)
                            .clickable(onClick = onDismiss)
                            .padding(horizontal = 16.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("取消", fontSize = UnionType.body, color = c.ink2)
                    }
                    Spacer(Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .height(48.dp)
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .background(c.danger)
                            .clickable(role = Role.Button, onClick = onConfirm)
                            .padding(horizontal = 20.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("确认删除", fontSize = UnionType.body, fontWeight = FontWeight.SemiBold, color = c.onPrimary)
                    }
                }
            }
        }
    }
}

@Composable
private fun EventsTabBody(
    state: RitualsUiState,
    onOpenAdd: () -> Unit,
    onEdit: (EventItem) -> Unit,
    onDelete: (EventItem) -> Unit,
    onToggleMemories: (String) -> Unit,
    onOpenEntry: (String) -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()

    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14)) {
        // 在一起天数金卡
        val togetherShape = RoundedCornerShape(Union.radius.card)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .softCard(togetherShape, c.goldSoft, dark, elevation = 5.dp),
        ) {
            PaperGrain(Modifier.matchParentSize(), alpha = 0.03f)
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
            ) {
                Text(
                    if (state.togetherDays > 0) "在一起第 ${state.togetherDays} 天" else "我们的纪念日",
                    fontSize = UnionType.head,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    color = c.ink,
                )
                Text(
                    buildString {
                        state.startDate?.takeIf { it.isNotBlank() }?.let { append("从 ${com.union.core.designsystem.formatCoupleStart(it)} 起 · ") }
                        append("共记录了 ${state.events.size} 个重要日子")
                    },
                    fontSize = UnionType.note,
                    color = c.goldInk,
                )
            }
        }

        // 添加纪念日按钮
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
                .clip(RoundedCornerShape(Union.radius.pill))
                .background(c.aInk)
                .clickable(role = Role.Button, onClick = onOpenAdd),
            contentAlignment = Alignment.Center,
        ) {
            Text("＋ 添加纪念日", fontSize = UnionType.bodyXL, fontWeight = FontWeight.SemiBold, color = c.onPrimary)
        }

        if (state.events.isEmpty()) {
            UnionEmpty(
                art = R.drawable.anniversary,
                title = "还没有纪念日",
                body = "记在一起的第一天、生日和那些只属于你们的日子。",
                primary = "添加第一个纪念日" to onOpenAdd,
            )
        } else {
            state.events.forEach { event ->
                EventCard(
                    event = event,
                    memoriesLoaded = state.eventMemories.containsKey(event.uid),
                    memories = state.eventMemories[event.uid],
                    onToggleMemories = { onToggleMemories(event.uid) },
                    onOpenEntry = onOpenEntry,
                    onEdit = { onEdit(event) },
                    onDelete = { onDelete(event) },
                )
            }
        }
    }
}

@Composable
private fun EventCard(
    event: EventItem,
    memoriesLoaded: Boolean,
    memories: List<com.union.core.network.dto.EventMemoryYear>?,
    onToggleMemories: () -> Unit,
    onOpenEntry: (String) -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    var expanded by remember(event.uid) { mutableStateOf(false) }
    val dateText = (event.nextDate?.ifBlank { null } ?: event.date).let { d ->
        runCatching {
            val parts = d.takeLast(5).split("-")
            "${parts[0].toInt()}月${parts[1].toInt()}日"
        }.getOrDefault(d)
    }
    val countdown = when {
        event.daysLeft == null -> "已过"
        event.daysLeft == 0 -> "就是今天"
        else -> "还有 ${event.daysLeft} 天"
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .softCard(RoundedCornerShape(Union.radius.card), c.card, dark)
            .padding(UnionSpacing.x16),
        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
    ) {
        // 收起时只留：名称 + 日期 + 「还有 N 天」；其余进详情
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clip(RoundedCornerShape(Union.radius.inner))
                .clickable(role = Role.Button, onClickLabel = if (expanded) "收起详情" else "展开详情") { expanded = !expanded },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x2)) {
                Text(
                    event.title,
                    fontSize = UnionType.title3,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.SemiBold,
                    color = c.ink,
                )
                Text(dateText, fontSize = UnionType.note, color = c.ink2)
            }
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .background(c.goldSoft)
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Text(countdown, fontSize = UnionType.body, fontWeight = FontWeight.SemiBold, color = c.goldInk, maxLines = 1)
            }
        }

        if (expanded) {
            val creatorName = event.createdBy?.nickname?.takeIf { it.isNotBlank() }
            val cleanLunar = event.lunarLabel?.takeIf { it.isNotBlank() }?.removePrefix("农历")
            val meta = buildString {
                if (event.repeat) append("每年") else append("单次")
                if (event.calendar == "lunar") {
                    if (!cleanLunar.isNullOrBlank()) append(" · 农历$cleanLunar") else append(" · 农历")
                } else {
                    append(" · 公历")
                }
                val yrs = event.years ?: 0
                if (yrs > 0) append(" · 第 $yrs 年")
            }
            val remind = listOfNotNull(
                if (event.remind7) "提前 7 天" else null,
                if (event.remind1) "提前 1 天" else null,
            ).joinToString(" · ").ifEmpty { "不提醒" }
            Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4)) {
                Text(meta, fontSize = UnionType.note, color = c.ink2)
                Text("提醒：$remind", fontSize = UnionType.note, color = c.ink2)
                Text(
                    if (creatorName != null) "${creatorName}添加的 · 双方都能编辑" else "双方都能编辑",
                    fontSize = UnionType.note,
                    color = c.ink2,
                )
                if (event.calendar == "lunar" && cleanLunar != null && cleanLunar.startsWith("闰")) {
                    val nonLeap = cleanLunar.removePrefix("闰")
                    val monthNames = listOf("十一", "十二", "正", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊")
                    val matchedMonth = monthNames.firstOrNull { nonLeap.startsWith(it) }
                    Text(
                        if (matchedMonth != null) "没有闰${matchedMonth}月的年份按${nonLeap}提醒" else "没有闰月的年份按${nonLeap}提醒",
                        fontSize = UnionType.note,
                        color = c.ink2,
                    )
                }
                if (event.note.isNotBlank()) {
                    Text(event.note, fontSize = UnionType.body, color = c.ink, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x4), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(Union.radius.pill)).clickable(role = Role.Button, onClick = onEdit).padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) { Text("编辑", fontSize = UnionType.body, fontWeight = FontWeight.Medium, color = c.aInk) }
                Box(
                    Modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(Union.radius.pill)).clickable(role = Role.Button, onClick = onToggleMemories).padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) { Text(if (memoriesLoaded) "收起往年" else "往年", fontSize = UnionType.body, color = c.ink2) }
                Spacer(Modifier.weight(1f))
                Box(
                    Modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(Union.radius.pill)).clickable(role = Role.Button, onClick = onDelete).padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) { Text("删除", fontSize = UnionType.body, color = c.danger) }
            }
        }

        if (expanded && memoriesLoaded) {
            when {
                memories == null -> Text("正在整理往年记录…", fontSize = UnionType.note, color = c.ink2)
                memories.isEmpty() -> Text("还没有往年这一天的记录。", fontSize = UnionType.note, color = c.ink2)
                else -> Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                    memories.forEach { yearGroup ->
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(Union.radius.inner))
                                .background(c.card2)
                                .padding(UnionSpacing.x12),
                            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                        ) {
                            Text(
                                "${yearGroup.year} 年 · ${yearGroup.date}",
                                fontSize = UnionType.label,
                                fontWeight = FontWeight.SemiBold,
                                color = c.goldInk,
                            )
                            yearGroup.items.take(5).forEach { entry ->
                                val line = entry.title?.takeIf { it.isNotBlank() }
                                    ?: entry.content?.takeIf { it.isNotBlank() }
                                    ?: entry.question?.text
                                    ?: "一条记录"
                                Text(
                                    "· $line",
                                    fontSize = UnionType.note,
                                    lineHeight = UnionType.line20,
                                    color = c.ink,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.clickable { onOpenEntry(entry.uid) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MemoriesTabBody(
    state: RitualsUiState,
    onFlipRandom: () -> Unit,
    onOpenYearRecap: () -> Unit,
    onOpenEntry: (String) -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val otd = state.onThisDay
    val recap = state.recap
    val yr = state.yearRecap

    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14)) {
        // 年度回顾入口（读 /api/v1/recap/year/:year，与 Web 对齐）
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .softCard(RoundedCornerShape(Union.radius.card), c.card, dark, elevation = 2.dp)
                .clickable(role = Role.Button, onClick = onOpenYearRecap)
                .padding(UnionSpacing.x18),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x2)) {
                    Text(
                        "${state.selectedYear} 年度回顾",
                        fontSize = UnionType.title1,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.SemiBold,
                        color = c.ink,
                    )
                    Text(
                        if (yr != null) {
                            val daysPart = if (yr.bound && yr.togetherDays > 0) "在一起 ${yr.togetherDays} 天 · " else ""
                            "${daysPart}${yr.entryCount} 条记录 · ${yr.photoCount} 张照片"
                        } else {
                            "查看这一年的数字、12 月节奏、照片墙与两人摘录"
                        },
                        fontSize = UnionType.note,
                        color = c.ink2,
                    )
                }
                Spacer(Modifier.width(10.dp))
                Box(
                    modifier = Modifier
                        .height(44.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(c.aSoft)
                        .padding(horizontal = 14.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        "看回顾 ›",
                        fontSize = UnionType.note,
                        fontWeight = FontWeight.SemiBold,
                        color = c.aInk,
                    )
                }
            }
        }

        // 那年今日
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .softCard(RoundedCornerShape(Union.radius.card), c.card, dark)
                .padding(UnionSpacing.x18),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
        ) {
            Text(
                "那年今日",
                fontSize = UnionType.title1,
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
            )
            if (otd == null || otd.years.isEmpty()) {
                Text("去年的今天还没有记录。", fontSize = UnionType.body, color = c.ink2)
            } else {
                otd.years.forEach { year ->
                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                        Text("${year.year} 年", fontSize = UnionType.body, fontWeight = FontWeight.SemiBold, color = c.ink)
                        year.items.forEach { item ->
                            val slot = com.union.core.designsystem.MemberRoles.slotFor(item.authorUid, null, item.authorName)
                            val bg = if (slot == com.union.core.designsystem.MemberSlot.B) c.bSoft else c.aSoft
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(Union.radius.inner))
                                    .background(bg)
                                    .clickable { onOpenEntry(item.uid) }
                                    .padding(UnionSpacing.x12),
                                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
                            ) {
                                Text(
                                    "${item.authorName} · ${item.title.ifBlank { "这一页" }}",
                                    fontSize = UnionType.label,
                                    color = c.ink2,
                                )
                                Text(item.content, fontSize = UnionType.bodyXL, lineHeight = UnionType.line22, color = c.ink)
                            }
                        }
                    }
                }
            }
        }

        // 随手翻一页
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .softCard(RoundedCornerShape(Union.radius.card), c.card, dark)
                .padding(UnionSpacing.x18),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
        ) {
            Text(
                "随手翻一页",
                fontSize = UnionType.title1,
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
            )
            Text("随机从你们过去写过的页里翻出一张。", fontSize = UnionType.note, color = c.ink2)
            ActionPill(
                text = if (state.randomBusy) "正在翻…" else "随机翻开一页",
                primary = true,
                enabled = !state.randomBusy,
                onClick = onFlipRandom,
            )
            state.randomEntry?.let { entry ->
                val snippet = entry.title?.takeIf { it.isNotBlank() }
                    ?: entry.content?.takeIf { it.isNotBlank() }
                    ?: entry.question?.text
                    ?: "一条记录"
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Union.radius.inner))
                        .background(c.card2)
                        .clickable { onOpenEntry(entry.uid) }
                        .padding(UnionSpacing.x14),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                ) {
                    Text(
                        "${entry.author.nickname.ifBlank { entry.author.username }} · ${entry.kind}",
                        fontSize = UnionType.label,
                        color = c.ink2,
                    )
                    Text(snippet, fontSize = UnionType.bodyXL, lineHeight = UnionType.line24, color = c.ink)
                    Text("点开看整页 ›", fontSize = UnionType.label, color = c.aInk)
                }
            }
        }

        // 这个月的我们（月度回忆）
        if (recap != null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .softCard(RoundedCornerShape(Union.radius.card), c.card, dark)
                    .padding(UnionSpacing.x18),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
            ) {
                Text(
                    "这个月的我们 · ${recap.month}",
                    fontSize = UnionType.title1,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.SemiBold,
                    color = c.ink,
                )
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                    listOf(
                        "${recap.entryCount}" to "记录",
                        "${recap.photoCount}" to "照片",
                        "${recap.daysWritten}" to "写了几天",
                        "${recap.wishesDone}" to "完成小事",
                    ).forEach { (num, label) ->
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(Union.radius.inner))
                                .background(c.card2)
                                .padding(vertical = 12.dp, horizontal = 6.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text(
                                num,
                                fontSize = UnionType.titleXL,
                                fontFamily = FontFamily.Serif,
                                fontWeight = FontWeight.Bold,
                                color = c.ink,
                            )
                            Spacer(Modifier.height(2.dp))
                            Text(label, fontSize = UnionType.label, color = c.ink2)
                        }
                    }
                }
                if (recap.tags.isNotEmpty()) {
                    Text(
                        "常写的标签：" + recap.tags.joinToString("  ") { "#${it.tag}(${it.count})" },
                        fontSize = UnionType.note,
                        color = c.ink2,
                    )
                }
                if (recap.locations.isNotEmpty()) {
                    Text(
                        "一起去过：" + recap.locations.joinToString("、"),
                        fontSize = UnionType.note,
                        color = c.ink2,
                    )
                }
                listOfNotNull(recap.quoteA, recap.quoteB).forEach { q ->
                    val slot = com.union.core.designsystem.MemberRoles.slotFor(q.uid, null, q.name)
                    val bg = if (slot == com.union.core.designsystem.MemberSlot.B) c.bSoft else c.aSoft
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Union.radius.inner))
                            .background(bg)
                            .padding(UnionSpacing.x12),
                        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
                    ) {
                        Text(q.name.ifBlank { if (slot == com.union.core.designsystem.MemberSlot.A) "成员 A" else "成员 B" }, fontSize = UnionType.label, fontWeight = FontWeight.SemiBold, color = c.ink2)
                        Text(cleanQuoteText(q.text), fontSize = UnionType.bodyXL, lineHeight = UnionType.line22, color = c.ink)
                    }
                }
            }
        }
    }
}

/** 年度回顾弹层（读 GET /api/v1/recap/year/:year，与 Web 对齐：数字卡、12 月柱、照片墙 3×3、两人各一句；本轮不做分享图）。 */
@Composable
private fun YearRecapDialog(
    state: RitualsUiState,
    onSelectYear: (Int) -> Unit,
    onClose: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val currentYear = remember { java.util.Calendar.getInstance().get(java.util.Calendar.YEAR) }
    val yr = state.yearRecap

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(c.scrim)
            .clickable(onClick = onClose)
            .padding(horizontal = 24.dp, vertical = 28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .softCard(RoundedCornerShape(Union.radius.sheet), c.paper, dark, elevation = 8.dp)
                .clickable(enabled = false) {}
                .padding(UnionSpacing.x22)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
        ) {
            // 顶栏：标题 + 年份切换 + 关闭
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${state.selectedYear} 年度回顾",
                    fontSize = UnionType.titleXL,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    color = c.ink,
                    modifier = Modifier.weight(1f),
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
                ) {
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(enabled = state.selectedYear > 2024 && !state.yearRecapLoading) {
                                onSelectYear(state.selectedYear - 1)
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "‹",
                            fontSize = UnionType.title1,
                            color = if (state.selectedYear > 2024) c.ink else c.line,
                        )
                    }
                    Text(
                        "${state.selectedYear}",
                        fontSize = UnionType.bodyXL,
                        fontWeight = FontWeight.SemiBold,
                        color = c.ink,
                    )
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(enabled = state.selectedYear < currentYear && !state.yearRecapLoading) {
                                onSelectYear(state.selectedYear + 1)
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "›",
                            fontSize = UnionType.title1,
                            color = if (state.selectedYear < currentYear) c.ink else c.line,
                        )
                    }
                    Spacer(Modifier.width(4.dp))
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .background(c.sunken)
                            .clickable(role = Role.Button, onClick = onClose),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("✕", fontSize = UnionType.bodyXL, color = c.ink)
                    }
                }
            }

            if (state.yearRecapLoading && yr == null) {
                Text("正在整理这一年的记录…", fontSize = UnionType.body, color = c.ink2)
            } else if (yr == null) {
                Text(
                    state.error ?: "这一年还没有可以汇总的记录。",
                    fontSize = UnionType.body,
                    color = c.ink2,
                )
            } else {
                // 1. 数字卡（2 行 × 3 列）
                val metrics = buildList {
                    if (yr.bound) add("${yr.togetherDays}" to "在一起天数")
                    add("${yr.entryCount}" to "共同记录")
                    add("${yr.photoCount}" to "照片")
                    add("${yr.questionDays}" to "一起答题")
                    add("${yr.wishesDone}" to "完成小事")
                    add("${yr.events.size}" to "纪念日")
                }
                Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                    metrics.chunked(3).forEach { rowItems ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                        ) {
                            rowItems.forEach { (value, label) ->
                                Column(
                                    modifier = Modifier
                                        .weight(1f)
                                        .clip(RoundedCornerShape(Union.radius.inner))
                                        .background(c.card)
                                        .border(1.dp, c.line.copy(alpha = 0.6f), RoundedCornerShape(Union.radius.inner))
                                        .padding(vertical = 12.dp, horizontal = 8.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x2),
                                ) {
                                    Text(
                                        value,
                                        fontSize = UnionType.head,
                                        fontFamily = FontFamily.Serif,
                                        fontWeight = FontWeight.Bold,
                                        color = c.ink,
                                    )
                                    Text(label, fontSize = UnionType.label, color = c.ink2)
                                }
                            }
                            repeat(3 - rowItems.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }

                // 2. 12 月柱状图
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Union.radius.card))
                        .background(c.card)
                        .padding(UnionSpacing.x16),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                ) {
                    Text(
                        "12 个月节奏",
                        fontSize = UnionType.bodyXL,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.SemiBold,
                        color = c.ink,
                    )
                    val byMonth = (1..12).map { m ->
                        m to (yr.months.firstOrNull { it.month == m }?.count ?: 0)
                    }
                    val maxCount = byMonth.maxOfOrNull { it.second }?.coerceAtLeast(1) ?: 1
                    val peakMonth = byMonth.maxByOrNull { it.second }?.takeIf { it.second > 0 }?.first
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(148.dp),
                        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x5),
                        verticalAlignment = Alignment.Bottom,
                    ) {
                        byMonth.forEach { (month, count) ->
                            val frac = count.toFloat() / maxCount.toFloat()
                            val barHeight = if (count == 0) 4.dp else (82f * frac).dp.coerceAtLeast(10.dp)
                            val barColor = when {
                                count == 0 -> c.sunken
                                month == peakMonth -> c.aInk
                                else -> c.a.copy(alpha = 0.55f)
                            }
                            Column(
                                modifier = Modifier.weight(1f),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Bottom,
                            ) {
                                if (count > 0) {
                                    Text("$count", fontSize = UnionType.label, color = c.ink2)
                                    Spacer(Modifier.height(2.dp))
                                }
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(barHeight)
                                        .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp))
                                        .background(barColor),
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    "${month}月",
                                    fontSize = UnionType.label,
                                    color = if (month == peakMonth) c.aInk else c.ink2,
                                    maxLines = 1,
                                )
                            }
                        }
                    }
                }

                // 3. 照片墙 3×3（最多 9 张）
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Union.radius.card))
                        .background(c.card)
                        .padding(UnionSpacing.x16),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "这一年里的照片",
                            fontSize = UnionType.bodyXL,
                            fontFamily = FontFamily.Serif,
                            fontWeight = FontWeight.SemiBold,
                            color = c.ink,
                            modifier = Modifier.weight(1f),
                        )
                        Text("${yr.photoCount} 张", fontSize = UnionType.label, color = c.ink2)
                    }
                    val wall = yr.photos.take(9)
                    if (wall.isEmpty()) {
                        Text("这一年还没有放进相册的照片。", fontSize = UnionType.note, color = c.ink2)
                    } else {
                        val context = LocalContext.current
                        val loader = remember(context) { SingletonImageLoader.get(context) }
                        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6)) {
                            wall.chunked(3).forEach { rowUids ->
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                                ) {
                                    rowUids.forEach { uid ->
                                        val url = mediaUrl("/api/v1/attachments/$uid")
                                        var retry by remember(uid) { mutableIntStateOf(0) }
                                        val req = remember(url, retry) {
                                            ImageRequest.Builder(context)
                                                .data(url)
                                                .crossfade(true)
                                                .build()
                                        }
                                        Box(
                                            modifier = Modifier
                                                .weight(1f)
                                                .aspectRatio(1f)
                                                .clip(RoundedCornerShape(Union.radius.inner))
                                                .background(c.sunken),
                                        ) {
                                            SubcomposeAsyncImage(
                                                model = req,
                                                imageLoader = loader,
                                                contentDescription = "回顾照片",
                                                contentScale = ContentScale.Crop,
                                                loading = {
                                                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                                        CircularProgressIndicator(
                                                            modifier = Modifier.size(18.dp),
                                                            color = c.ink2,
                                                            strokeWidth = 1.5.dp,
                                                        )
                                                    }
                                                },
                                                error = {
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxSize()
                                                            .clickable(role = Role.Button) { retry++ },
                                                        contentAlignment = Alignment.Center,
                                                    ) {
                                                        Text(
                                                            "重试",
                                                            fontSize = UnionType.label,
                                                            color = c.ink2,
                                                        )
                                                    }
                                                },
                                                success = {
                                                    SubcomposeAsyncImageContent(
                                                        contentScale = ContentScale.Crop,
                                                        modifier = Modifier.fillMaxSize(),
                                                    )
                                                },
                                                modifier = Modifier.fillMaxSize(),
                                            )
                                        }
                                    }
                                    repeat(3 - rowUids.size) { Spacer(Modifier.weight(1f)) }
                                }
                            }
                        }
                    }
                }

                // 4. 两人各一句
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Union.radius.card))
                        .background(c.card)
                        .padding(UnionSpacing.x16),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                ) {
                    Text(
                        "两人各一句",
                        fontSize = UnionType.bodyXL,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.SemiBold,
                        color = c.ink,
                    )
                    val quotes = listOfNotNull(yr.quoteA, yr.quoteB)
                    if (quotes.isEmpty()) {
                        Text("这一年还没有写下值得摘录的一句话。", fontSize = UnionType.note, color = c.ink2)
                    } else {
                        quotes.forEach { q ->
                            val slot = com.union.core.designsystem.MemberRoles.slotFor(q.uid, null, q.name)
                            val bg = if (slot == com.union.core.designsystem.MemberSlot.B) c.bSoft else c.aSoft
                            val accent = if (slot == com.union.core.designsystem.MemberSlot.B) c.b else c.aInk
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(Union.radius.inner))
                                    .background(bg)
                                    .padding(UnionSpacing.x14),
                                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                            ) {
                                Text(
                                    q.name.ifBlank { if (slot == com.union.core.designsystem.MemberSlot.A) "成员 A" else "成员 B" },
                                    fontSize = UnionType.note,
                                    fontWeight = FontWeight.SemiBold,
                                    color = accent,
                                )
                                Text(
                                    "「${cleanQuoteText(q.text)}」",
                                    fontSize = UnionType.bodyXL,
                                    fontFamily = FontFamily.Serif,
                                    lineHeight = UnionType.line24,
                                    color = c.ink,
                                )
                            }
                        }
                    }
                }

                // 高频标签（若有）
                if (yr.tags.isNotEmpty()) {
                    Text(
                        "这一年的关键词：" + yr.tags.take(6).joinToString("  ") { "#${it.tag}(${it.count})" },
                        fontSize = UnionType.note,
                        color = c.ink2,
                    )
                }
            }
        }
    }
}

@Composable
private fun ActionPill(
    text: String,
    primary: Boolean,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val c = Union.colors
    val bg = when {
        !enabled -> c.sunken
        primary -> c.aInk
        else -> c.card2
    }
    val fg = when {
        !enabled -> c.ink2
        primary -> c.onPrimary
        else -> c.ink
    }
    Box(
        modifier = modifier
            .height(48.dp)
            .clip(RoundedCornerShape(Union.radius.pill))
            .background(bg)
            .let { if (!primary && enabled) it.border(1.dp, c.line, RoundedCornerShape(Union.radius.pill)) else it }
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            fontSize = UnionType.body,
            fontWeight = if (primary) FontWeight.SemiBold else FontWeight.Medium,
            color = fg,
            maxLines = 1,
        )
    }
}

private object LunarPickerHelper {
    val MONTHS = listOf("正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月")

    fun dayLabel(day: Int): String {
        val n = day.coerceIn(1, 30)
        val digits = listOf("一", "二", "三", "四", "五", "六", "七", "八", "九", "十")
        return when {
            n <= 10 -> "初${digits[n - 1]}"
            n <= 19 -> "十${digits[n - 11]}"
            n == 20 -> "二十"
            n == 29 -> "廿${digits[n - 21]}"
            else -> "三十"
        }
    }

    fun solarToLunar(date: String): Triple<Int, Int, Int>? {
        val m = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$").find(date.trim()) ?: return null
        val (y, mo, d) = m.destructured
        return runCatching {
            val cal = ChineseCalendar(android.icu.util.TimeZone.getTimeZone("Asia/Shanghai"), Locale.CHINA)
            cal.set(Calendar.YEAR, y.toInt())
            cal.set(Calendar.MONTH, mo.toInt() - 1)
            cal.set(Calendar.DAY_OF_MONTH, d.toInt())
            val lunarYear = cal.get(ChineseCalendar.ERA) * 60 + cal.get(ChineseCalendar.YEAR) - 2697
            val lunarMonth = cal.get(ChineseCalendar.MONTH) + 1
            val lunarDay = cal.get(ChineseCalendar.DAY_OF_MONTH)
            Triple(lunarYear, lunarMonth.coerceIn(1, 12), lunarDay.coerceIn(1, 30))
        }.getOrNull()
    }

    fun maxDayOf(lunarYear: Int, lunarMonth: Int): Int {
        val ly = lunarYear.coerceIn(2000, 2040)
        val lm = lunarMonth.coerceIn(1, 12)
        return runCatching {
            val cal = ChineseCalendar(android.icu.util.TimeZone.getTimeZone("Asia/Shanghai"), Locale.CHINA)
            cal.clear()
            cal.set(ChineseCalendar.ERA, Math.floorDiv(ly - 1984, 60) + 78)
            cal.set(ChineseCalendar.YEAR, Math.floorMod(ly - 1984, 60) + 1)
            cal.set(ChineseCalendar.MONTH, lm - 1)
            cal.set(ChineseCalendar.IS_LEAP_MONTH, 0)
            cal.set(ChineseCalendar.DAY_OF_MONTH, 1)
            cal.getActualMaximum(ChineseCalendar.DAY_OF_MONTH).coerceIn(29, 30)
        }.getOrDefault(30)
    }

    fun lunarToSolar(lunarYear: Int, lunarMonth: Int, lunarDay: Int): String {
        val ly = lunarYear.coerceIn(2000, 2040)
        val lm = lunarMonth.coerceIn(1, 12)
        val maxDay = maxDayOf(ly, lm)
        val ld = lunarDay.coerceIn(1, maxDay)
        val cal = ChineseCalendar(android.icu.util.TimeZone.getTimeZone("Asia/Shanghai"), Locale.CHINA)
        cal.clear()
        cal.set(ChineseCalendar.ERA, Math.floorDiv(ly - 1984, 60) + 78)
        cal.set(ChineseCalendar.YEAR, Math.floorMod(ly - 1984, 60) + 1)
        cal.set(ChineseCalendar.MONTH, lm - 1)
        cal.set(ChineseCalendar.IS_LEAP_MONTH, 0)
        cal.set(ChineseCalendar.DAY_OF_MONTH, ld)
        val g = Calendar.getInstance(java.util.TimeZone.getTimeZone("Asia/Shanghai"), Locale.CHINA).apply {
            timeInMillis = cal.timeInMillis
        }
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            g.get(Calendar.YEAR),
            g.get(Calendar.MONTH) + 1,
            g.get(Calendar.DAY_OF_MONTH),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EventEditorDialog(
    existing: EventItem? = null,
    onDismiss: () -> Unit,
    onSave: (title: String, date: String, repeat: Boolean, lunar: Boolean, remind7: Boolean, remind1: Boolean) -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val initLunar = remember(existing?.uid) { existing?.calendar == "lunar" }
    val initDate = remember(existing?.uid) { existing?.date.orEmpty() }
    val initLunarParts = remember(existing?.uid) {
        LunarPickerHelper.solarToLunar(initDate) ?: Triple(2025, 8, 15)
    }

    var title by remember(existing?.uid) { mutableStateOf(existing?.title.orEmpty()) }
    var date by remember(existing?.uid) { mutableStateOf(initDate) }
    var repeat by remember(existing?.uid) { mutableStateOf(existing?.repeat ?: true) }
    var lunar by remember(existing?.uid) { mutableStateOf(initLunar) }
    var remind7 by remember(existing?.uid) { mutableStateOf(existing?.remind7 ?: true) }
    var remind1 by remember(existing?.uid) { mutableStateOf(existing?.remind1 ?: true) }

    var lunarYear by remember(existing?.uid) { mutableIntStateOf(initLunarParts.first) }
    var lunarMonth by remember(existing?.uid) { mutableIntStateOf(initLunarParts.second) }
    var lunarDay by remember(existing?.uid) { mutableIntStateOf(initLunarParts.third) }

    fun syncLunarDate(y: Int, m: Int, d: Int) {
        val maxD = LunarPickerHelper.maxDayOf(y, m)
        val clamped = d.coerceIn(1, maxD)
        lunarYear = y
        lunarMonth = m
        lunarDay = clamped
        date = LunarPickerHelper.lunarToSolar(y, m, clamped)
    }

    Dialog(onDismissRequest = onDismiss) {
        Box(
            modifier = Modifier.fillMaxWidth().imePadding().padding(horizontal = 20.dp),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 480.dp)
                    .softCard(RoundedCornerShape(Union.radius.sheet), c.card, dark, elevation = 12.dp)
                    .padding(UnionSpacing.x22),
            ) {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14),
                ) {
                    Text(
                        if (existing == null) "添加纪念日" else "编辑纪念日",
                        fontSize = UnionType.title1,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.Bold,
                        color = c.ink,
                    )

                    DialogField(value = title, onValue = { title = it }, hint = "名称（如：在一起纪念日、生日）")

                    if (lunar) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(Union.radius.inner))
                                .background(c.card2)
                                .border(1.dp, c.line, RoundedCornerShape(Union.radius.inner))
                                .padding(UnionSpacing.x12),
                            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                        ) {
                            Text(
                                "选择农历日期",
                                fontSize = UnionType.note,
                                fontWeight = FontWeight.SemiBold,
                                color = c.ink,
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text("农历年份", fontSize = UnionType.note, color = c.ink2)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(
                                        modifier = Modifier
                                            .size(44.dp)
                                            .clip(CircleShape)
                                            .clickable(enabled = lunarYear > 2000) {
                                                syncLunarDate(lunarYear - 1, lunarMonth, lunarDay)
                                            },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text("‹", fontSize = UnionType.title1, color = if (lunarYear > 2000) c.ink else c.line)
                                    }
                                    Text(
                                        "${lunarYear} 年",
                                        fontSize = UnionType.bodyXL,
                                        fontWeight = FontWeight.SemiBold,
                                        color = c.ink,
                                    )
                                    Box(
                                        modifier = Modifier
                                            .size(44.dp)
                                            .clip(CircleShape)
                                            .clickable(enabled = lunarYear < 2040) {
                                                syncLunarDate(lunarYear + 1, lunarMonth, lunarDay)
                                            },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text("›", fontSize = UnionType.title1, color = if (lunarYear < 2040) c.ink else c.line)
                                    }
                                }
                            }

                            Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6)) {
                                LunarPickerHelper.MONTHS.chunked(6).forEachIndexed { rowIdx, rowMonths ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                                    ) {
                                        rowMonths.forEachIndexed { colIdx, label ->
                                            val mNum = rowIdx * 6 + colIdx + 1
                                            val selected = mNum == lunarMonth
                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .height(40.dp)
                                                    .clip(RoundedCornerShape(Union.radius.pill))
                                                    .background(if (selected) c.aSoft else c.card)
                                                    .border(
                                                        1.dp,
                                                        if (selected) c.aInk else c.line,
                                                        RoundedCornerShape(Union.radius.pill),
                                                    )
                                                    .clickable { syncLunarDate(lunarYear, mNum, lunarDay) },
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                Text(
                                                    label,
                                                    fontSize = UnionType.label,
                                                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                                    color = if (selected) c.aInk else c.ink2,
                                                    maxLines = 1,
                                                )
                                            }
                                        }
                                    }
                                }
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text("农历日期", fontSize = UnionType.note, color = c.ink2)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    val minD = LunarPickerHelper.maxDayOf(lunarYear, lunarMonth)
                                    Box(
                                        modifier = Modifier
                                            .size(44.dp)
                                            .clip(CircleShape)
                                            .clickable(enabled = lunarDay > 1) {
                                                syncLunarDate(lunarYear, lunarMonth, lunarDay - 1)
                                            },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text("‹", fontSize = UnionType.title1, color = if (lunarDay > 1) c.ink else c.line)
                                    }
                                    Text(
                                        LunarPickerHelper.dayLabel(lunarDay),
                                        fontSize = UnionType.bodyXL,
                                        fontWeight = FontWeight.SemiBold,
                                        color = c.ink,
                                    )
                                    Box(
                                        modifier = Modifier
                                            .size(44.dp)
                                            .clip(CircleShape)
                                            .clickable(enabled = lunarDay < minD) {
                                                syncLunarDate(lunarYear, lunarMonth, lunarDay + 1)
                                            },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text("›", fontSize = UnionType.title1, color = if (lunarDay < minD) c.ink else c.line)
                                    }
                                }
                            }

                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                            ) {
                                listOf(1 to "初一", 7 to "初七", 15 to "十五", 20 to "二十", 25 to "廿五").forEach { (dNum, dLabel) ->
                                    val selected = dNum == lunarDay
                                    Box(
                                        modifier = Modifier
                                            .height(36.dp)
                                            .clip(RoundedCornerShape(Union.radius.pill))
                                            .background(if (selected) c.aSoft else c.card)
                                            .border(
                                                1.dp,
                                                if (selected) c.aInk else c.line,
                                                RoundedCornerShape(Union.radius.pill),
                                            )
                                            .clickable { syncLunarDate(lunarYear, lunarMonth, dNum) }
                                            .padding(horizontal = 10.dp),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text(
                                            dLabel,
                                            fontSize = UnionType.label,
                                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                            color = if (selected) c.aInk else c.ink2,
                                        )
                                    }
                                }
                            }

                            Text(
                                "对应公历 $date",
                                fontSize = UnionType.label,
                                color = c.ink2,
                            )
                        }
                    } else {
                        DialogField(value = date, onValue = { date = it }, hint = "日期（YYYY-MM-DD，如 2025-12-20）")
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                            TogglePill("每年重复", repeat) { repeat = !repeat }
                            TogglePill("按农历每年过", lunar) {
                                val next = !lunar
                                if (next) {
                                    val parsed = LunarPickerHelper.solarToLunar(date)
                                        ?: Triple(lunarYear, lunarMonth, lunarDay)
                                    syncLunarDate(parsed.first, parsed.second, parsed.third)
                                }
                                lunar = next
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                            TogglePill("7 天前提醒", remind7) { remind7 = !remind7 }
                            TogglePill("1 天前提醒", remind1) { remind1 = !remind1 }
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            modifier = Modifier
                                .height(48.dp)
                                .clickable(onClick = onDismiss)
                                .padding(horizontal = 16.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("取消", fontSize = UnionType.body, color = c.ink2)
                        }
                        Spacer(Modifier.width(8.dp))
                        val canSave = title.isNotBlank() && date.trim().matches(Regex("\\d{4}-\\d{2}-\\d{2}"))
                        Box(
                            modifier = Modifier
                                .height(48.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(if (canSave) c.aInk else c.sunken)
                                .clickable(enabled = canSave) {
                                    onSave(title, date, repeat, lunar, remind7, remind1)
                                }
                                .padding(horizontal = 22.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                "保存",
                                fontSize = UnionType.body,
                                fontWeight = FontWeight.SemiBold,
                                color = if (canSave) c.onPrimary else c.ink2,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DeleteEventConfirmDialog(
    event: EventItem,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    Dialog(onDismissRequest = onDismiss) {
        Box(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 420.dp)
                    .softCard(RoundedCornerShape(Union.radius.sheet), c.card, dark, elevation = 12.dp)
                    .padding(UnionSpacing.x22),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14),
            ) {
                Text(
                    "删除纪念日？",
                    fontSize = UnionType.title1,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    color = c.ink,
                )
                Text(
                    "确定删除「${event.title}」吗？删除后不再出现在日历与提醒中。",
                    fontSize = UnionType.body,
                    lineHeight = UnionType.line22,
                    color = c.ink2,
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .height(48.dp)
                            .clickable(onClick = onDismiss)
                            .padding(horizontal = 16.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("取消", fontSize = UnionType.body, color = c.ink2)
                    }
                    Spacer(Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .height(48.dp)
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .background(c.danger)
                            .clickable(role = Role.Button, onClick = onConfirm)
                            .padding(horizontal = 20.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("确认删除", fontSize = UnionType.body, fontWeight = FontWeight.SemiBold, color = c.onPrimary)
                    }
                }
            }
        }
    }
}

@Composable
private fun DialogField(
    value: String,
    onValue: (String) -> Unit,
    hint: String,
) {
    com.union.core.designsystem.UnionTextField(
        value = value,
        onValueChange = onValue,
        placeholder = hint,
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun TogglePill(
    label: String,
    checked: Boolean,
    onToggle: () -> Unit,
) {
    val c = Union.colors
    Box(
        modifier = Modifier
            .height(44.dp)
            .clip(RoundedCornerShape(Union.radius.pill))
            .background(if (checked) c.aSoft else c.card2)
            .border(1.dp, if (checked) c.aInk.copy(alpha = 0.35f) else c.line, RoundedCornerShape(Union.radius.pill))
            .clickable(role = Role.Switch, onClick = onToggle)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = UnionType.note,
            fontWeight = if (checked) FontWeight.SemiBold else FontWeight.Normal,
            color = if (checked) c.aInk else c.ink2,
        )
    }
}


/** 引文不带「问：」「我：」「答：」之类的前缀。 */
internal fun cleanQuoteText(raw: String): String =
    raw.trim().replace(Regex("^(问|答|我|你|ta|TA)\\s*[:：]\\s*"), "").trim()
