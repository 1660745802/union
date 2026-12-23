package com.union.feature.timeline

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateIntAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.HourglassEmpty
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.union.core.R
import com.union.core.data.togetherDayNumber
import com.union.core.data.togetherHeroBadge
import com.union.core.designsystem.MemberSlot
import com.union.core.designsystem.PaperGrain
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.layout
import com.union.core.designsystem.mediaUrl
import com.union.core.designsystem.softCard
import com.union.core.network.dto.TodaySummary
import androidx.compose.foundation.layout.BoxWithConstraints
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/**
 * 「今天」页顶部（ANDROID.md §3.2）：英雄区 → 横向卡组 → 入口条。
 * 色彩：强调色只用 A 橘（aInk），金色只出现在纪念日 chip；其余是纸/墨中性色。
 */
@Composable
fun TodayHeader(
    today: TodaySummary?,
    myName: String = "我",
    myAvatarUid: String? = null,
    mySlot: MemberSlot = MemberSlot.A,
    streak: Int = 0,
    soloMode: Boolean = false,
    pendingPartnerName: String? = null,
    onOpenEntry: (String) -> Unit,
    onOpenRituals: () -> Unit,
    onOpenBind: () -> Unit,
    onEnterSolo: () -> Unit = {},
    greetingBusy: Boolean = false,
    onSendGreeting: () -> Unit = {},
    todayFailed: Boolean = false,
    onRetryToday: () -> Unit = {},
    onCompose: (ComposeMode) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16)) {
        TodayHero(
            todayFailed = todayFailed,
            onRetryToday = onRetryToday,
            today = today,
            myName = myName,
            myAvatarUid = myAvatarUid,
            mySlot = mySlot,
            streak = streak,
            soloMode = soloMode,
            pendingPartnerName = pendingPartnerName,
            onOpenRituals = onOpenRituals,
            onOpenBind = onOpenBind,
            onEnterSolo = onEnterSolo,
            greetingBusy = greetingBusy,
            onSendGreeting = onSendGreeting,
            onWrite = { onCompose(ComposeMode.Text) },
        )
        if (today != null) QuickCards(today, onOpenEntry = onOpenEntry, onOpenRituals = onOpenRituals)
        EntryBar(onCompose)
    }
}

enum class ComposeMode { Text, Photo, Capsule }

private fun todayLabel(): String {
    val d = LocalDate.now()
    val w = d.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.CHINA)
    return "${d.monthValue} 月 ${d.dayOfMonth} 日 · $w"
}

/** 尊重系统「移除动画」：动画时长缩放为 0 时直接落到终值。 */
@Composable
private fun motionEnabled(): Boolean {
    val ctx = LocalContext.current
    return remember {
        android.provider.Settings.Global.getFloat(ctx.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
    }
}

@Composable
private fun TodayHero(
    today: TodaySummary?,
    myName: String,
    myAvatarUid: String?,
    mySlot: MemberSlot,
    streak: Int,
    soloMode: Boolean = false,
    pendingPartnerName: String? = null,
    onOpenRituals: () -> Unit,
    onOpenBind: () -> Unit,
    onEnterSolo: () -> Unit = {},
    greetingBusy: Boolean = false,
    onSendGreeting: () -> Unit = {},
    onWrite: () -> Unit = {},
    todayFailed: Boolean = false,
    onRetryToday: () -> Unit = {},
) {
    val dark = isSystemInDarkTheme()
    val shape = RoundedCornerShape(Union.radius.sheet)
    val c = Union.colors
    // 今天的聚合还没到：画同高骨架；失败：同高错误卡 + 重试。都不显示「已经记录 0 天 / 还没有绑定」
    val heroState = heroView(today, soloMode, pendingPartnerName, failed = todayFailed)
    if (heroState == HeroView.Waiting) {
        com.union.core.designsystem.HeroSkeleton(Modifier.fillMaxWidth().height(200.dp))
        return
    }
    if (heroState == HeroView.Failed) {
        Column(
            Modifier
                .fillMaxWidth()
                .height(200.dp)
                .softCard(shape, c.card, dark),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Text("今天的信息没拉到", fontSize = UnionType.body, color = c.ink2)
            Spacer(Modifier.height(12.dp))
            Box(
                Modifier
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .border(1.dp, c.lineCtl, RoundedCornerShape(Union.radius.pill))
                    .clickable(role = Role.Button, onClick = onRetryToday)
                    .padding(horizontal = 22.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("重试", fontSize = UnionType.body, color = c.ink)
            }
        }
        return
    }
    val bound = today?.bound == true
    val target = when (heroState) {
        is HeroView.Bound -> heroState.days
        is HeroView.Solo -> heroState.days
        HeroView.Waiting, HeroView.Failed -> 0
    }
    val motion = motionEnabled()
    var shown by remember { mutableIntStateOf(if (motion) 0 else target) }
    LaunchedEffect(target) { shown = target }
    val number by animateIntAsState(
        targetValue = shown,
        animationSpec = tween(if (motion) 900 else 0, easing = FastOutSlowInEasing),
        label = "hero-days",
    )
    // 第 1 天不把「1 天」当主角：当天只写「今天开始记录」，从第 2 天起才滚动天数。
    val firstDay = bound && target <= 1
    // 单人模式英雄区：左半边水彩书页，右半边留给数字
    val soloArt = !bound && soloMode
    val soloFirstDay = !bound && soloMode && target <= 0
    val desc = when {
        firstDay -> "今天 ${todayLabel()}，在一起第一天，今天开始记录"
        bound -> "今天 ${todayLabel()}，在一起第 $target 天"
        soloFirstDay -> "今天 ${todayLabel()}，一个人，也很好，今天开始记录私密日记"
        soloMode -> "今天 ${todayLabel()}，一个人，也很好，已记录 $target 天私密日记"
        else -> "今天 ${todayLabel()}，已记录 $target 天"
    }

    Box(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 200.dp)
            .softCard(shape, c.heroMid, dark, borderColor = c.line.copy(alpha = if (dark) 0.7f else 0.5f))
            .background(Brush.linearGradient(listOf(c.heroA, c.heroMid, c.heroB)))
            .semantics { contentDescription = desc },
    ) {
        // 水彩晕染底 + 极轻纸纹
        Image(
            painter = painterResource(if (soloArt) R.drawable.hero_solo_mode else R.drawable.hero_wash),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            alpha = if (dark) 0.10f else 0.55f,
            modifier = if (soloArt) Modifier.matchParentSize().graphicsLayer(scaleX = -1f) else Modifier.matchParentSize(),
        )
        PaperGrain(Modifier.matchParentSize())
        // 右上金色径向光（VISUAL-UPGRADE §1）：让英雄区有「光」而不是一块平色
        Box(
            Modifier
                .size(220.dp)
                .align(Alignment.TopEnd)
                .offset(x = 48.dp, y = (-56).dp)
                .background(
                    Brush.radialGradient(
                        colors = listOf(c.gold.copy(alpha = if (dark) 0.22f else 0.30f), c.gold.copy(alpha = 0f)),
                    ),
                ),
        )

        Column(Modifier.padding(start = 22.dp, end = 22.dp, top = 20.dp, bottom = 20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    todayLabel(),
                    fontSize = UnionType.note,
                    color = c.ink2,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(c.card.copy(alpha = if (dark) 0.72f else 0.78f))
                        .padding(horizontal = 12.dp, vertical = 5.dp),
                )
                togetherHeroBadge(today)?.let { badgeText ->
                    Text(
                        badgeText,
                        fontSize = UnionType.note,
                        color = c.goldInk,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .background(c.goldSoft)
                            .clickable(onClickLabel = "查看纪念日", onClick = onOpenRituals)
                            .minimumInteractiveComponentSize()
                            .heightIn(min = 32.dp)
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
            if (firstDay) {
                Text("今天开始记录", fontFamily = UnionSerif, fontSize = UnionType.n40, lineHeight = UnionType.line44, color = c.ink)
                Text("从今天起，一起写下去", fontSize = UnionType.body, color = c.ink2, modifier = Modifier.padding(top = 4.dp))
            } else if (!bound && soloMode) {
                // P-C10 单人模式首页：一个人，也很好
                Text("一个人，也很好", fontFamily = UnionSerif, fontSize = UnionType.n32, lineHeight = UnionType.line44, color = c.ink)
                Spacer(Modifier.height(4.dp))
                if (soloFirstDay) {
                    Text("今天开始记录", fontFamily = UnionSerif, fontSize = UnionType.n40, lineHeight = UnionType.line44, color = c.ink)
                } else {
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text("已记录 ", fontSize = UnionType.body, color = c.ink2, modifier = Modifier.padding(bottom = 14.dp))
                        Text(
                            "$number",
                            fontFamily = UnionSerif,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = UnionType.n64,
                            lineHeight = UnionType.line68,
                            color = c.ink,
                        )
                        Text("天", fontSize = UnionType.bodyXL, color = c.ink2, modifier = Modifier.padding(start = 6.dp, bottom = 12.dp))
                    }
                }
            } else {
                Text(if (bound) "在一起" else "已经记录", fontSize = UnionType.body, color = c.ink2)
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(
                        "$number",
                        fontFamily = UnionSerif,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = UnionType.n84,
                        lineHeight = UnionType.n84,
                        letterSpacing = (-2).sp,
                        color = c.aInk,
                    )
                    Text("天", fontSize = UnionType.titleXL, fontWeight = FontWeight.SemiBold, color = c.ink, modifier = Modifier.padding(start = 6.dp, bottom = 14.dp))
                }
            }
            if (bound && streak > 0) {
                Spacer(Modifier.height(12.dp))
                Text(
                    "连续 $streak 天一起答题",
                    fontSize = UnionType.note,
                    fontWeight = FontWeight.Medium,
                    color = c.goldInk,
                    modifier = Modifier
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(c.goldSoft)
                        .padding(horizontal = 10.dp, vertical = 3.dp),
                )
            }
            Spacer(Modifier.height(14.dp))
            if (bound) {
                HeroPair(
                    myName = myName,
                    myAvatarUid = myAvatarUid,
                    mySlot = mySlot,
                    partnerName = today?.partner?.nickname?.ifBlank { null } ?: today?.partner?.username,
                    partnerAvatarUid = today?.partner?.avatarUid,
                    partnerSlot = if (mySlot == MemberSlot.A) MemberSlot.B else MemberSlot.A,
                )
            } else {
                PairLine(
                    bound = false,
                    myName = myName,
                    myAvatarUid = myAvatarUid,
                    mySlot = mySlot,
                    partnerName = null,
                    partnerAvatarUid = null,
                    partnerSlot = if (mySlot == MemberSlot.A) MemberSlot.B else MemberSlot.A,
                    onOpenBind = onOpenBind,
                )
            }
            if (bound) {
                val hour = remember { java.time.LocalTime.now().hour }
                val partnerNick = today?.partner?.nickname?.ifBlank { null } ?: today?.partner?.username ?: "ta"
                val greet = com.union.core.data.greetingUi(today?.greetings, hour, partnerNick)
                Spacer(Modifier.height(12.dp))
                Row(
                    Modifier
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(if (greet.done) c.goldSoft else c.card.copy(alpha = if (dark) 0.72f else 0.78f))
                        .border(1.dp, c.gold.copy(alpha = 0.40f), RoundedCornerShape(Union.radius.pill))
                        .clickable(
                            enabled = !greet.done && !greetingBusy,
                            role = Role.Button,
                            onClickLabel = if (greet.done) "今天已经说过${greet.label}" else "说一句${greet.label}",
                            onClick = onSendGreeting,
                        )
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(greet.icon, fontSize = UnionType.bodyXL, color = if (greet.done) c.goldInk else c.aInk)
                    Spacer(Modifier.width(8.dp))
                    Text(greet.text, fontSize = UnionType.note, color = c.ink)
                    if (!greet.done) {
                        Spacer(Modifier.width(10.dp))
                        Text("说一句", fontSize = UnionType.note, fontWeight = FontWeight.Medium, color = c.aInk)
                    }
                }
            }
            if (!bound && today != null) {
                Spacer(Modifier.height(6.dp))
                Text(
                    when {
                        soloMode -> "私密日记，只有你能看到"
                        pendingPartnerName != null -> "已邀请 $pendingPartnerName，等 ta 确认。在 ta 接受前，写下的内容只有你能看到。"
                        else -> "现在是单人模式：写下的内容默认只有你能看到。"
                    },
                    fontSize = UnionType.body,
                    lineHeight = UnionType.line22,
                    color = c.ink2,
                )
                Spacer(Modifier.height(12.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                ) {
                    if (soloMode) {
                        Box(
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(c.aInk)
                                .clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = onWrite)
                                .padding(horizontal = 20.dp, vertical = 12.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("写一页", fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium, color = c.onPrimary)
                        }
                        Box(
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(c.card)
                                .border(1.dp, c.lineCtl, RoundedCornerShape(Union.radius.pill))
                                .clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = onOpenBind)
                                .padding(horizontal = 18.dp, vertical = 12.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("和 ta 一起用", fontSize = UnionType.bodyXL, color = c.ink)
                        }
                    } else {
                        Box(
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(c.aInk)
                                .clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = onOpenBind)
                                .padding(horizontal = 20.dp, vertical = 12.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("把 ta 请进来", fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium, color = c.onPrimary)
                        }
                        Box(
                            modifier = Modifier
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(c.card)
                                .border(1.dp, c.lineCtl, RoundedCornerShape(Union.radius.pill))
                                .clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = onEnterSolo)
                                .padding(horizontal = 18.dp, vertical = 12.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("先自己用", fontSize = UnionType.bodyXL, color = c.ink)
                        }
                    }
                }
            }
        }
    }
}

/** 你和 ta 的一对头像（VISUAL-UPGRADE §1 签名）：44dp 圆像、成员色 2dp 环、后一枚叠 10dp。 */
@Composable
private fun HeroPair(
    myName: String,
    myAvatarUid: String?,
    mySlot: MemberSlot,
    partnerName: String?,
    partnerAvatarUid: String?,
    partnerSlot: MemberSlot,
    modifier: Modifier = Modifier,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .background(c.card)
                .border(2.dp, if (mySlot == MemberSlot.B) c.b else c.a, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            com.union.core.designsystem.UnionAvatar(name = myName, slot = mySlot, avatarUid = myAvatarUid, size = 40.dp)
        }
        Spacer(Modifier.width((-10).dp))
        Box(
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .background(c.card)
                .border(2.dp, if (partnerSlot == MemberSlot.B) c.b else c.a, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            com.union.core.designsystem.UnionAvatar(name = partnerName ?: "ta", slot = partnerSlot, avatarUid = partnerAvatarUid, size = 40.dp)
        }
    }
}

/** 你和 ta 的一行：完整头像 + 名字；未绑定时 ta 是可点击的虚线圆 +「+」+「还没有绑定」（点击进绑定引导）。 */
@Composable
private fun PairLine(
    bound: Boolean,
    myName: String,
    myAvatarUid: String?,
    mySlot: MemberSlot,
    partnerName: String?,
    partnerAvatarUid: String?,
    partnerSlot: MemberSlot,
    onOpenBind: (() -> Unit)? = null,
) {
    val c = Union.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        PersonChip(name = myName, avatarUid = myAvatarUid, slot = mySlot, bg = c.card)
        if (bound) {
            Spacer(Modifier.width(8.dp))
            Text("·", fontSize = UnionType.body, color = c.ink2)
            Spacer(Modifier.width(8.dp))
            PersonChip(name = partnerName ?: "ta", avatarUid = partnerAvatarUid, slot = partnerSlot, bg = c.card)
        } else {
            Spacer(Modifier.width(8.dp))
            val stroke = c.lineCtl
            val dash = remember(stroke) { PathEffect.dashPathEffect(floatArrayOf(8f, 8f), 0f) }
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .clickable(
                        enabled = onOpenBind != null,
                        role = Role.Button,
                        onClickLabel = "去绑定 ta",
                    ) { onOpenBind?.invoke() }
                    .heightIn(min = 44.dp)
                    .padding(horizontal = 6.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .drawBehind {
                            val inset = 1.5.dp.toPx()
                            drawCircle(
                                color = stroke,
                                radius = (size.minDimension - inset * 2f) / 2f,
                                style = Stroke(width = 1.5.dp.toPx(), pathEffect = dash),
                            )
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Text("+", fontSize = UnionType.bodyXL, lineHeight = UnionType.line16, fontWeight = FontWeight.Medium, color = c.ink2)
                }
                Spacer(Modifier.width(6.dp))
                Text("还没有绑定", fontSize = UnionType.note, color = c.ink2)
            }
        }
    }
}

@Composable
private fun PersonChip(name: String, avatarUid: String?, slot: MemberSlot, bg: Color) {
    val c = Union.colors
    Row(
        Modifier
            .clip(RoundedCornerShape(Union.radius.pill))
            .background(bg)
            .padding(start = 4.dp, end = 10.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        com.union.core.designsystem.UnionAvatar(name = name, slot = slot, avatarUid = avatarUid, size = 24.dp)
        Spacer(Modifier.width(6.dp))
        Text(name, fontSize = UnionType.note, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** 横向卡组：今日一问 · ta 的最新 · 那年今日（有内容才出现）。 */
@Composable
private fun QuickCards(today: TodaySummary, onOpenEntry: (String) -> Unit, onOpenRituals: () -> Unit) {
    val who = today.partnerName?.ifBlank { null } ?: today.partner?.nickname?.ifBlank { null } ?: "ta"
    // 平板（Medium / Expanded）：用权重等分铺满当前内容列（不受侧边栏占宽影响），手机保持横向滑动
    val wide = Union.layout.isTablet
    val q = today.question
    val latest = today.partnerLatest
    val img = latest?.attachments?.firstOrNull { it.mimeType.startsWith("image/") }
    val cards = buildList<@Composable (Modifier) -> Unit> {
        if (today.bound) {
            add { mod ->
                MiniCard(
                    modifier = mod,
                    label = "今日一问",
                    title = when {
                        q == null -> "今天的题还没准备好"
                        q.revealed -> "已揭晓，去看${who}的回答"
                        q.answered -> "你答了，等${who}"
                        q.partnerAnswered -> "$who 答了，轮到你"
                        else -> q.text
                    },
                    accent = q != null && !q.answered,
                    onClick = onOpenRituals,
                )
            }
            add { mod ->
                MiniCard(
                    modifier = mod,
                    label = "ta 的最新",
                    title = when {
                        latest == null -> "$who 还没写给你的内容"
                        latest.locked -> "一封封存中的时空胶囊"
                        else -> entrySummary(latest).ifBlank { if (img != null) "一张照片" else "新的一页" }
                    },
                    imageUrl = if (latest?.locked == false) img?.url else null,
                    onClick = latest?.let { { onOpenEntry(it.uid) } },
                )
            }
        }
        if (today.onThisDay > 0) {
            add { mod ->
                MiniCard(
                    modifier = mod,
                    label = "那年今日",
                    title = "往年今天有 ${today.onThisDay} 页",
                    onClick = onOpenRituals,
                )
            }
        }
    }
    if (cards.isEmpty()) return
    if (wide) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
        ) {
            cards.forEach { render -> render(Modifier.weight(1f)) }
        }
    } else {
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
            contentPadding = PaddingValues(end = 4.dp),
        ) {
            cards.forEachIndexed { idx, render ->
                item(key = "quick-$idx") { render(Modifier.width(176.dp)) }
            }
        }
    }
}

@Composable
private fun MiniCard(
    label: String,
    title: String,
    modifier: Modifier = Modifier.width(176.dp),
    accent: Boolean = false,
    imageUrl: String? = null,
    onClick: (() -> Unit)?,
) {
    val dark = isSystemInDarkTheme()
    val shape = RoundedCornerShape(Union.radius.card)
    val c = Union.colors
    Box(
        modifier
            .heightIn(min = 116.dp)
            .softCard(shape, c.card, dark, elevation = 6.dp)
            .let { if (onClick != null) it.clickable(onClick = onClick) else it },
    ) {
        val url = mediaUrl(imageUrl)
        if (url != null) {
            AsyncImage(model = url, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            // 照片上的文字压底：渐变蒙层，不用纯色块
            Box(
                Modifier.fillMaxSize().background(
                    Brush.verticalGradient(0.35f to Color.Transparent, 1f to Color(0xB3000000)),
                ),
            )
        }
        Column(Modifier.fillMaxSize().padding(UnionSpacing.x14), verticalArrangement = Arrangement.SpaceBetween) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (accent) Box(Modifier.size(7.dp).clip(CircleShape).background(c.a))
                if (accent) Spacer(Modifier.width(6.dp))
                Text(label, fontSize = UnionType.label, color = if (url != null) Color.White.copy(alpha = 0.85f) else c.ink2)
            }
            Text(
                title,
                fontSize = UnionType.bodyXL,
                lineHeight = UnionType.line22,
                color = if (url != null) Color.White else c.ink,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** 入口条：点任意处写文字；右侧两个图标直达「带图」与「时空胶囊」。 */
@Composable
private fun EntryBar(onCompose: (ComposeMode) -> Unit) {
    val dark = isSystemInDarkTheme()
    val shape = RoundedCornerShape(Union.radius.card)
    val c = Union.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 64.dp)
            .softCard(shape, c.card2, dark, elevation = 6.dp)
            .clickable(onClickLabel = "写一页") { onCompose(ComposeMode.Text) }
            .padding(start = 18.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "今天想记点什么？",
            fontFamily = UnionSerif,
            fontSize = UnionType.title1,
            color = c.ink2,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(20.dp))
        IconButton(onClick = { onCompose(ComposeMode.Photo) }, modifier = Modifier.size(48.dp)) {
            Icon(Icons.Outlined.Image, contentDescription = "选照片写一页", tint = c.ink2)
        }
        IconButton(onClick = { onCompose(ComposeMode.Capsule) }, modifier = Modifier.size(48.dp)) {
            Icon(Icons.Outlined.HourglassEmpty, contentDescription = "写给未来（时空胶囊）", tint = c.ink2)
        }
    }
}

/** 时间轴为空时的空态（插画 + 一句话 + 主按钮）。 */
@Composable
fun TimelineEmpty(onCompose: () -> Unit, onOpenRituals: () -> Unit) {
    com.union.core.designsystem.UnionEmpty(
        art = R.drawable.empty_timeline,
        title = "这里还空着",
        body = "写下今天的一件小事，就从第一页开始。",
        primary = "写一页" to onCompose,
        secondary = "去挑一件小事" to onOpenRituals,
    )
}

@Suppress("unused")
@Composable
private fun TextLink(text: String, onClick: () -> Unit) {
    TextButton(onClick = onClick) { Text(text, color = Union.colors.ink2) }
}

/** 页面内容最大宽度：平板居中 720dp（与 ANDROID.md §7 宽屏策略一致）。 */
@Composable
internal fun maxWidthDp(): Int = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp.coerceAtMost(720)
