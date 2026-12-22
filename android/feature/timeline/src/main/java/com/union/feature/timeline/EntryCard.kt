package com.union.feature.timeline

import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.Offset
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.Image
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.monthDay
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.isHelperAuthor
import com.union.core.designsystem.MemberSlot
import com.union.core.designsystem.PaperGrain
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.VisibilityIcon
import com.union.core.designsystem.VisibilityLevel
import com.union.core.designsystem.mediaUrl
import com.union.core.designsystem.softCard
import com.union.core.designsystem.timeAgo
import com.union.core.network.dto.Attachment
import com.union.core.network.dto.Entry
import com.union.core.network.dto.UserBrief

/** 唯一的印章：红心。点一下盖章/取消，轻震一下。 */
const val STAMP_HEART = "❤️"

/** 时间轴卡片（ANDROID.md §3.3）：头部（头像·名字·时间·可见性）→ 正文/照片/问题卡 → 底部红心 + 评论数。删除只在详情页菜单里。 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun EntryCard(
    entry: Entry,
    onOpen: () -> Unit = {},
    onStamp: (String) -> Unit = {},
    onOpenComments: () -> Unit = onOpen,
    selected: Boolean? = null,
    onLongClick: (() -> Unit)? = null,
) {
    val dark = isSystemInDarkTheme()
    val c = Union.colors
    val shape = RoundedCornerShape(Union.radius.card)
    val vis = VisibilityLevel.fromKey(entry.visibility)
    val haptics = LocalHapticFeedback.current

    val photos = if (entry.locked) emptyList() else entry.attachments.filter { it.mimeType.startsWith("image/") }
    val purePhoto = photos.isNotEmpty() && entry.content.orEmpty().isBlank() && entry.title.isNullOrBlank()
    val isSelected = selected == true
    // 按压反馈：轻微下沉到 98%，系统关闭动画时不缩放
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val motion = com.union.core.designsystem.unionMotionEnabled()
    val pressScale by animateFloatAsState(if (pressed && motion) 0.98f else 1f, tween(120), label = "cardPress")

    Column(
        Modifier
            .fillMaxWidth()
            .graphicsLayer { scaleX = pressScale; scaleY = pressScale }
            .softCard(shape, c.card, dark, borderColor = c.line.copy(alpha = if (dark) 0.9f else 0.7f))
            .then(if (isSelected) Modifier.border(1.5.dp, c.aInk, shape) else Modifier)
            .clip(shape)
            .combinedClickable(
                interactionSource = interaction,
                indication = androidx.compose.material3.ripple(),
                onClickLabel = if (selected != null) "切换选择" else "打开这一页",
                onLongClickLabel = if (onLongClick != null) "多选写草稿" else null,
                onClick = onOpen,
                onLongClick = onLongClick?.let { cb ->
                    {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        cb()
                    }
                },
            ),
    ) {
        // 纸片卡：自己橘系 / 对方蓝系的胶带（VISUAL-UPGRADE §5），只给纯文字页
        val isPlainText = !entry.locked && photos.isEmpty() && entry.kind !in setOf("question", "milestone")
        if (isPlainText) {
            Box(Modifier.fillMaxWidth().height(10.dp)) {
                Box(
                    Modifier
                        .align(Alignment.Center)
                        .size(width = 96.dp, height = 18.dp)
                        .graphicsLayer { rotationZ = -4f }
                        .background(
                            (if (isHelperAuthor(entry.author)) c.card2 else memberColorFor(entry.author))
                                .copy(alpha = 0.16f),
                        ),
                )
            }
        }
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
            Row(Modifier.heightIn(min = 36.dp), verticalAlignment = Alignment.CenterVertically) {
                if (selected != null) {
                    Box(
                        Modifier
                            .padding(end = 10.dp)
                            .size(22.dp)
                            .clip(CircleShape)
                            .background(if (isSelected) c.aInk else Color.Transparent)
                            .border(1.5.dp, if (isSelected) c.aInk else c.lineCtl, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (isSelected) {
                            Icon(
                                Icons.Rounded.CheckCircle,
                                contentDescription = null,
                                tint = c.onPrimary,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                }
                AvatarDot(entry.author, if (entry.pinned) c.gold else null)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            entry.author.nickname.ifBlank { entry.author.username },
                            fontSize = UnionType.body,
                            fontWeight = FontWeight.SemiBold,
                            color = c.ink,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        if (isHelperAuthor(entry.author)) {
                            Spacer(Modifier.width(6.dp))
                            HelperTag()
                        }
                        Spacer(Modifier.width(8.dp))
                        Text(timeAgo(entry.occurredAt), fontSize = UnionType.label, color = c.ink2, maxLines = 1)
                    }
                }
                if (!isHelperAuthor(entry.author)) {
                    Spacer(Modifier.width(8.dp))
                    VisibilityBadge(vis)
                }
            }
            if (purePhoto) {
                PhotoGrid(photos = photos, onOpen = onOpen)
            }
            when {
                entry.locked -> LockedEnvelope(entry)
                entry.kind == "question" -> QuestionBlock(entry)
                entry.kind == "milestone" -> AnniversaryBlock(entry)
                else -> Body(entry)
            }
        }

        // 有字又带图：正文在前，图在后，统一按张数网格排版
        if (!entry.locked && photos.isNotEmpty() && !purePhoto) {
            Spacer(Modifier.height(12.dp))
            PhotoGrid(
                photos = photos,
                onOpen = onOpen,
                modifier = Modifier.padding(horizontal = 16.dp),
            )
        }

        Row(
            Modifier.fillMaxWidth().padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val mine = entry.reactions.any { it.mine }
            val count = entry.reactions.sumOf { it.count }
            Row(
                Modifier
                    .heightIn(min = 44.dp)
                    .widthIn(min = 44.dp)
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .clickable(onClickLabel = if (mine) "取消盖章" else "盖个章") {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        onStamp(entry.reactions.firstOrNull { it.mine }?.stamp ?: STAMP_HEART)
                    }
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    if (mine) Icons.Rounded.Favorite else Icons.Outlined.FavoriteBorder,
                    contentDescription = if (mine) "取消盖章" else "盖个章",
                    tint = if (mine) c.aInk else c.ink2,
                    modifier = Modifier.size(20.dp),
                )
                if (count > 0) {
                    Spacer(Modifier.width(6.dp))
                    Text("$count", fontSize = UnionType.note, color = if (mine) c.aInk else c.ink2)
                }
            }
            if (entry.kind != "question" && !isHelperAuthor(entry.author)) {
                Spacer(Modifier.width(8.dp))
                Row(
                    Modifier
                        .heightIn(min = 44.dp)
                        .widthIn(min = 44.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .clickable(onClickLabel = "评论") { onOpenComments() }
                        .padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Rounded.ChatBubbleOutline, contentDescription = "评论", tint = c.ink2, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(if (entry.commentCount > 0) "${entry.commentCount}" else "评论", fontSize = UnionType.note, color = c.ink2)
                }
            }
        }
        Spacer(Modifier.height(6.dp))
    }
}

private val PhotoGap = 6.dp

/**
 * 多图帖排版：
 * - 1 张：4:3 通栏
 * - 2 张：并排各半宽、间距 6dp、方形裁切
 * - 3 张：一大两小（左 2/3 大图 + 右 1/3 两张方形小图，间距 6dp）
 * - ≥4 张：2×2 宫格，最后一格叠 +N
 * - 图片区高度不超过屏高 45%，点击进入详情
 */
@Composable
private fun PhotoGrid(
    photos: List<Attachment>,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (photos.isEmpty()) return
    val maxGridHeight = LocalConfiguration.current.screenHeightDp.dp * 0.45f
    val cellShape = RoundedCornerShape(Union.radius.inner)

    BoxWithConstraints(modifier.fillMaxWidth()) {
        val w = maxWidth
        when (photos.size) {
            1 -> {
                val h = (w * 3f / 4f).coerceAtMost(maxGridHeight)
                PhotoCell(
                    attachment = photos[0],
                    shape = cellShape,
                    onClick = onOpen,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(h),
                )
            }
            2 -> {
                val cellW = (w - PhotoGap) / 2
                val cellH = cellW.coerceAtMost(maxGridHeight)
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(PhotoGap),
                ) {
                    PhotoCell(
                        attachment = photos[0],
                        shape = cellShape,
                        onClick = onOpen,
                        modifier = Modifier
                            .weight(1f)
                            .height(cellH),
                    )
                    PhotoCell(
                        attachment = photos[1],
                        shape = cellShape,
                        onClick = onOpen,
                        modifier = Modifier
                            .weight(1f)
                            .height(cellH),
                    )
                }
            }
            3 -> {
                val smallW = (w - PhotoGap) / 3
                val gridH = (smallW * 2 + PhotoGap).coerceAtMost(maxGridHeight)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(gridH),
                    horizontalArrangement = Arrangement.spacedBy(PhotoGap),
                ) {
                    PhotoCell(
                        attachment = photos[0],
                        shape = cellShape,
                        onClick = onOpen,
                        modifier = Modifier
                            .weight(2f)
                            .fillMaxSize(),
                    )
                    Column(
                        Modifier
                            .weight(1f)
                            .fillMaxSize(),
                        verticalArrangement = Arrangement.spacedBy(PhotoGap),
                    ) {
                        PhotoCell(
                            attachment = photos[1],
                            shape = cellShape,
                            onClick = onOpen,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxWidth(),
                        )
                        PhotoCell(
                            attachment = photos[2],
                            shape = cellShape,
                            onClick = onOpen,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxWidth(),
                        )
                    }
                }
            }
            else -> {
                val cellW = (w - PhotoGap) / 2
                val gridH = (cellW * 2 + PhotoGap).coerceAtMost(maxGridHeight)
                val hiddenCount = photos.size - 4
                Column(
                    Modifier
                        .fillMaxWidth()
                        .height(gridH),
                    verticalArrangement = Arrangement.spacedBy(PhotoGap),
                ) {
                    Row(
                        Modifier
                            .weight(1f)
                            .fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(PhotoGap),
                    ) {
                        PhotoCell(
                            attachment = photos[0],
                            shape = cellShape,
                            onClick = onOpen,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxSize(),
                        )
                        PhotoCell(
                            attachment = photos[1],
                            shape = cellShape,
                            onClick = onOpen,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxSize(),
                        )
                    }
                    Row(
                        Modifier
                            .weight(1f)
                            .fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(PhotoGap),
                    ) {
                        PhotoCell(
                            attachment = photos[2],
                            shape = cellShape,
                            onClick = onOpen,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxSize(),
                        )
                        PhotoCell(
                            attachment = photos[3],
                            shape = cellShape,
                            onClick = onOpen,
                            overlayText = if (hiddenCount > 0) "+$hiddenCount" else null,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxSize(),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PhotoCell(
    attachment: Attachment,
    shape: Shape,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    overlayText: String? = null,
) {
    val c = Union.colors
    val label = attachment.filename.ifBlank { "照片" }
    Box(
        modifier
            .clip(shape)
            .background(c.sunken)
            .clickable(
                role = Role.Button,
                onClickLabel = if (overlayText != null) "查看全部照片" else "查看照片详情",
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        AsyncImage(
            model = mediaUrl(attachment.url),
            contentDescription = label,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        if (overlayText != null) {
            Box(
                Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.45f)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    overlayText,
                    color = Color.White,
                    fontSize = UnionType.titleXL,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

@Composable
internal fun memberColorFor(user: UserBrief): Color {
    val c = Union.colors
    return when (MemberRoles.slotFor(user.uid, user.username, user.nickname)) {
        MemberSlot.A -> c.a
        MemberSlot.B -> c.b
    }
}

/** 可见性徽标：色点 + 文字（右上）。 */
@Composable
private fun VisibilityBadge(level: VisibilityLevel) {
    val c = Union.colors
    Row(
        Modifier
            .clip(RoundedCornerShape(Union.radius.pill))
            .background(c.card2)
            .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
            .padding(horizontal = 9.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        VisibilityIcon(level, tint = c.ink2, iconSize = 16.dp)
        Spacer(Modifier.width(4.dp))
        Text(level.label, fontSize = UnionType.label, color = c.ink2, maxLines = 1)
    }
}

@Composable
private fun Body(entry: Entry) {
    val c = Union.colors
    if (entry.kind == "wish_done") {
        WishDoneBlock(entry)
    } else {
        if (entry.isPlan || entry.kind == "plan") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.CalendarMonth, null, tint = c.aInk, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("安排", fontSize = UnionType.label, color = c.aInk)
            }
            Spacer(Modifier.height(2.dp))
        }
        entry.title?.takeIf { it.isNotBlank() }?.let {
            Text(it, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold, color = c.ink)
            Spacer(Modifier.height(4.dp))
        }
        val text = entry.content.orEmpty().trim()
        if (text.isNotEmpty()) {
            Text(text, fontSize = UnionType.bodyXL, lineHeight = UnionType.line27, color = c.ink, maxLines = 8, overflow = TextOverflow.Ellipsis)
        }
    }
}

/**
 * 99 件小事完成卡片：左侧金色小印章 + 只写事项标题 + 灰字「作者 · M月d日 完成」；
 * 仅当有真实正文感言时才展示正文（过滤 seed 占位「完成」与系统默认「✅ 一起完成：…」）。
 */
@Composable
internal fun WishDoneBlock(entry: Entry) {
    val c = Union.colors
    val rawTitle = wishTitle(entry).orEmpty().trim()
    val cleanTitle = rawTitle
        .removePrefix("一起完成了")
        .removePrefix("一起完成：")
        .removePrefix("一起完成:")
        .trim()
        .ifBlank { "一起完成了一件小事" }
    val authorName = entry.author.nickname.trim().ifBlank { entry.author.username.trim() }
    val tz = java.time.ZoneId.systemDefault()
    val date = java.time.Instant.ofEpochSecond(entry.occurredAt).atZone(tz).toLocalDate()
    val monthDay = "${date.monthValue}月${date.dayOfMonth}日"
    val rawNote = entry.content.orEmpty().trim()
    val note = rawNote.takeIf {
        it.isNotEmpty() &&
            it != "完成" &&
            it != "已完成" &&
            !it.startsWith("✅") &&
            it != "一起完成：$cleanTitle" &&
            it != "一起完成了 $cleanTitle" &&
            it != "一起完成了$cleanTitle"
    }.orEmpty()

    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Union.radius.inner))
            .background(c.card2)
            .padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            Modifier
                .size(38.dp)
                .clip(CircleShape)
                .background(c.goldSoft)
                .border(1.dp, c.gold.copy(alpha = 0.45f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Rounded.CheckCircle,
                contentDescription = "已完成",
                tint = c.goldInk,
                modifier = Modifier.size(21.dp),
            )
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x3)) {
            Text(
                cleanTitle,
                fontSize = UnionType.bodyXL,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
                lineHeight = UnionType.line22,
            )
            Text(
                "$authorName · $monthDay 完成",
                fontSize = UnionType.note,
                color = c.ink2,
            )
            if (note.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                Text(
                    note,
                    fontSize = UnionType.bodyXL,
                    lineHeight = UnionType.line22,
                    color = c.ink,
                )
            }
        }
    }
}

/** 今日一问揭晓条目：问题一行 + 两列答案（各自头像与名字）。不裸露「我：/ta：」原文。 */
@Composable
internal fun QuestionBlock(entry: Entry) {
    val c = Union.colors
    val card = entry.question ?: parseLegacyQuestion(entry.content.orEmpty())
    if (card == null) {
        Text("今日一问已揭晓", fontSize = UnionType.bodyXL, color = c.ink)
        return
    }
    Text(card.text, fontFamily = UnionSerif, fontSize = UnionType.title1, lineHeight = UnionType.line27, color = c.ink)
    Spacer(Modifier.height(12.dp))
    if (card.answers.isEmpty()) {
        // 旧条目原文没有按人分列：只展示题面，提醒去「我们」看回放
        Text("答案在「我们 · 今日一问」里回放", fontSize = UnionType.note, color = c.ink2)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
        card.answers.take(2).forEach { a ->
            // 颜色归属人：A 永远橘、B 永远蓝（与仪式页、Web 一致），左右只决定顺序
            val slot = MemberRoles.slotFor(a.author.uid, a.author.username, a.author.nickname)
            Column(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(Union.radius.inner))
                    .background(if (slot == MemberSlot.B) c.bSoft else c.aSoft)
                    .padding(UnionSpacing.x12),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    AvatarDot(a.author, null, size = 26.dp)
                    Spacer(Modifier.width(6.dp))
                    Text(
                        a.author.nickname.ifBlank { a.author.username },
                        fontSize = UnionType.label,
                        color = if (slot == MemberSlot.B) c.b else c.aInk,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Spacer(Modifier.height(6.dp))
                Text(a.answer, fontFamily = UnionSerif, fontSize = UnionType.bodyXL, lineHeight = UnionType.line24, color = c.ink)
            }
        }
    }
}

/**
 * 兼容旧数据：揭晓条目曾把题面与「我：/ta：」原文写进正文（以最后作答者视角）。
 * 题面取首行；没有作答者信息时不编造归属，只给题面。
 */
internal fun parseLegacyQuestion(content: String): com.union.core.network.dto.QuestionCard? {
    val first = content.lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: return null
    val text = first.removePrefix("#每日一问").removePrefix("#每日一问 ").trim()
    if (text.isEmpty()) return null
    return com.union.core.network.dto.QuestionCard(text = text, answers = emptyList())
}

/**
 * 纪念日 / 里程碑条目（VISUAL-UPGRADE §5 纪念日卡）：150° 金渐变 + 虚线圆环 + 64px 金色大数字 + 名称。
 * 没有「N 周年」标题时（如 milestone kind）回退成「完成了一件小事」的轻量卡。
 */
@Composable
private fun AnniversaryBlock(entry: Entry) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val years = Regex("(\\d+)\\s*周年").find(entry.title.orEmpty())?.groupValues?.get(1)?.toIntOrNull()
    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Union.radius.inner))
            .background(Brush.linearGradient(
                listOf(c.goldSoft, c.card, c.aSoft),
                start = androidx.compose.ui.geometry.Offset(0f, 0f),
                end = androidx.compose.ui.geometry.Offset(Float.POSITIVE_INFINITY, Float.POSITIVE_INFINITY),
            )),
    ) {
        PaperGrain(Modifier.matchParentSize(), alpha = if (dark) 0.02f else 0.05f)
        // 右上虚线圆环
        Canvas(Modifier.matchParentSize()) {
            val ring = size.minDimension * 0.46f
            drawCircle(
                color = c.gold.copy(alpha = 0.40f),
                radius = ring,
                center = Offset(size.width - ring * 0.55f, -ring * 0.35f),
                style = Stroke(width = 1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(9f, 7f))),
            )
        }
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 22.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (years != null) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(
                        "$years",
                        fontFamily = UnionSerif,
                        fontWeight = FontWeight.Bold,
                        fontSize = UnionType.n64,
                        lineHeight = UnionType.n64,
                        color = c.goldInk,
                    )
                    Text("周年", fontSize = UnionType.title1, color = c.goldInk, modifier = Modifier.padding(start = 6.dp, bottom = 6.dp))
                }
                Spacer(Modifier.height(6.dp))
            }
            Text(
                entry.title?.takeIf { it.isNotBlank() } ?: "纪念日",
                fontFamily = UnionSerif,
                fontSize = UnionType.titleXL,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
                textAlign = TextAlign.Center,
            )
            entry.content?.takeIf { it.isNotBlank() }?.let {
                Spacer(Modifier.height(4.dp))
                Text(it, fontSize = UnionType.note, lineHeight = UnionType.line20, color = c.ink2, textAlign = TextAlign.Center)
            }
            Spacer(Modifier.height(8.dp))
            Text(
                monthDay(entry.occurredAt),
                fontSize = UnionType.label,
                color = c.goldInk,
                letterSpacing = 0.5.sp,
            )
        }
    }
}

@Composable
internal fun LockedEnvelope(entry: Entry) {
    val c = Union.colors
    Box(
        Modifier
            .fillMaxWidth()
            .height(120.dp)
            .clip(RoundedCornerShape(Union.radius.inner))
            .background(c.aSoft),
    ) {
        PaperGrain(Modifier.matchParentSize())
        Row(
            Modifier.fillMaxSize().padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // 信封插画（生成资源；深色下放在浅纸底板上保持可读）
            val art = androidx.compose.ui.res.painterResource(com.union.core.R.drawable.capsule_envelope)
            if (isSystemInDarkTheme()) {
                Box(
                    Modifier.size(72.dp).clip(RoundedCornerShape(Union.radius.md)).background(com.union.core.designsystem.LightUnionColors.paper),
                    contentAlignment = Alignment.Center,
                ) { Image(painter = art, contentDescription = null, modifier = Modifier.size(56.dp)) }
            } else {
                Image(painter = art, contentDescription = null, modifier = Modifier.size(72.dp))
            }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text("时空胶囊 · 封存中", fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium, color = c.ink)
                Spacer(Modifier.height(3.dp))
                Text(
                    entry.lockedUntil?.let { "${dayText(it)} 开启" } ?: "到时间才能打开",
                    fontFamily = UnionSerif,
                    fontSize = UnionType.title1,
                    color = c.goldInk,
                )
            }
            // 金色火漆印：比插画小，压右下角，给「封着」一个实物感
            Box(
                Modifier
                    .align(Alignment.Bottom)
                    .size(34.dp)
                    .clip(CircleShape)
                    .background(c.gold.copy(alpha = 0.85f))
                    .border(1.dp, c.goldInk.copy(alpha = 0.5f), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text("封", fontFamily = UnionSerif, fontSize = UnionType.note, color = c.paper)
            }
        }
    }
}

/** 名字后的「小助手」小标签：中性底，不占强调色。 */
@Composable
internal fun HelperTag() {
    val c = Union.colors
    Text(
        "小助手",
        fontSize = UnionType.label,
        color = c.ink2,
        maxLines = 1,
        modifier = Modifier
            .clip(RoundedCornerShape(Union.radius.pill))
            .background(c.card2)
            .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
            .padding(horizontal = 8.dp, vertical = 1.dp),
    )
}

@Composable
internal fun AvatarDot(user: UserBrief, ring: Color?, size: Dp = 36.dp) {
    val shape = CircleShape
    val base = Modifier.size(size).clip(shape)
    Box(
        if (ring != null) base.border(2.dp, ring, shape) else base,
        contentAlignment = Alignment.Center,
    ) {
        if (isHelperAuthor(user)) {
            Image(
                painter = painterResource(com.union.core.R.drawable.logo_mark),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(size).clip(shape).background(Union.colors.card2),
            )
            return@Box
        }
        com.union.core.designsystem.UnionAvatar(
            name = user.nickname.ifBlank { user.username },
            slot = MemberRoles.slotFor(user.uid, user.username, user.nickname),
            avatarUid = com.union.core.designsystem.AvatarOverrides.resolve(user.uid, user.avatarUid),
            size = size,
        )
    }
}

/** 一行摘要：给「ta 的最新」等小卡用。今日一问只取题面，去掉「#每日一问」标签与「我：/ta：」原文。 */
internal fun entrySummary(entry: Entry): String {
    if (entry.kind == "question") return (entry.question ?: parseLegacyQuestion(entry.content.orEmpty()))?.text ?: "今日一问已揭晓"
    if (entry.kind == "wish_done") return entry.title?.takeIf { it.isNotBlank() }?.let { "一起完成：$it" } ?: "一起完成了一件小事"
    return entry.content.orEmpty().lineSequence().firstOrNull { it.isNotBlank() }?.trim().orEmpty()
}

/** 完成小事的标题：服务端完成时把标题写进 title，历史数据里也可能在 refs.wish_title。 */
internal fun wishTitle(entry: Entry): String? {
    entry.title?.takeIf { it.isNotBlank() }?.let { return it }
    return entry.refs?.get("wish_title")?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }?.takeIf { it.isNotBlank() }
}


/** 解锁日期的展示：今天/明天/M月d日。 */
internal fun dayText(epochSec: Long): String {
    val tz = java.time.ZoneId.systemDefault()
    val date = java.time.Instant.ofEpochSecond(epochSec).atZone(tz).toLocalDate()
    val today = java.time.LocalDate.now(tz)
    return when (java.time.temporal.ChronoUnit.DAYS.between(today, date)) {
        0L -> "今天"
        1L -> "明天"
        else -> "${date.monthValue} 月 ${date.dayOfMonth} 日"
    }
}
