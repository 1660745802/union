package com.union.core.designsystem

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** 系统「移除动画」打开时返回 false（ACCESSIBILITY §减少动效）。 */
@Composable
fun unionMotionEnabled(): Boolean {
    val ctx = LocalContext.current
    return androidx.compose.runtime.remember(ctx) {
        android.provider.Settings.Global.getFloat(ctx.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
    }
}

/**
 * 全站唯一的分段标签：凹槽底 + 选中段浮起的纸卡（滑动过去），每段等宽、命中高度 ≥44dp。
 * 时间轴的「并集 / 我的 / 广场」、仪式页的四个子页都用它。
 */
@Composable
fun <T> UnionSegmentedTabs(
    items: List<T>,
    selected: T,
    label: (T) -> String,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Union.colors
    val track = RoundedCornerShape(Union.radius.pill)
    val index = items.indexOf(selected).coerceAtLeast(0)
    val motion = unionMotionEnabled()
    Box(
        modifier
            .fillMaxWidth()
            .clip(track)
            .background(c.sunken)
            .padding(UnionSpacing.x3),
    ) {
        BoxWithConstraints(Modifier.fillMaxWidth().heightIn(min = Union.minTouch)) {
            val w = maxWidth / items.size.coerceAtLeast(1)
            val x by animateDpAsState(
                targetValue = w * index,
                animationSpec = tween(if (motion) 260 else 0, easing = FastOutSlowInEasing),
                label = "segIndicator",
            )
            // 选中段的纸卡：只这一块会动，告诉人「切过去了」
            Box(
                Modifier
                    .matchParentSize()
                    .wrapContentWidth(Alignment.Start, unbounded = false)
                    .offset(x = x)
                    .width(w)
                    .clip(track)
                    .background(c.card)
                    .border(1.dp, c.line, track),
            )
            Row(Modifier.fillMaxWidth()) {
                items.forEach { item ->
                    val on = item == selected
                    Box(
                        Modifier
                            .weight(1f)
                            .heightIn(min = Union.minTouch)
                            .clip(track)
                            .selectable(selected = on, role = Role.Tab, onClick = { onSelect(item) }),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            label(item),
                            fontSize = UnionType.body,
                            fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (on) c.ink else c.ink2,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

/** 胶囊选项的配色：普通 / 金色（胶囊、纪念日）/ 墨色（选中实心）。 */
enum class UnionChipTone { Plain, Gold, Ink }

/**
 * 全站唯一的胶囊选项（标签、快捷日期、心情外的文字选项）：44dp 命中高度、圆角 pill、选中态由 tone 决定。
 */
@Composable
fun UnionChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tone: UnionChipTone = UnionChipTone.Plain,
    role: Role = Role.Button,
) {
    val c = Union.colors
    val shape = RoundedCornerShape(Union.radius.pill)
    val (bg, border, fg) = when {
        !selected -> Triple(c.card2, c.line, c.ink)
        tone == UnionChipTone.Gold -> Triple(c.goldSoft, c.gold, c.goldInk)
        tone == UnionChipTone.Ink -> Triple(c.ink, c.ink, c.paper)
        else -> Triple(c.aSoft, c.a, c.aInk)
    }
    Box(
        modifier
            .heightIn(min = Union.minTouch)
            .clip(shape)
            .background(bg)
            .border(1.dp, border, shape)
            .selectable(selected = selected, role = role, onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = UnionType.body,
            color = fg,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            maxLines = 1,
        )
    }
}

/** 一组可换行的胶囊：选项多了自动折到下一行，不横向滚动藏起来。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UnionChipRow(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    FlowRow(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
    ) { content() }
}
