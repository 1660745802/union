package com.union.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** 统一的加载失败块：一句「没能加载，再试一次」+ 44dp 重试按钮。 */
@Composable
fun ErrorBlock(
    message: String = "没能加载，再试一次",
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(vertical = 24.dp, horizontal = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
    ) {
        Text(message, fontSize = UnionType.bodyXL, color = Union.colors.ink2)
        UnionButton("再试一次", onClick = onRetry, style = UnionButtonStyle.Outline)
    }
}

/**
 * 与真实卡片同宽的骨架屏，不转圈。
 * 减弱动效开启时保持静态纸块，不播放呼吸动画。
 */
@Composable
fun CardSkeleton(modifier: Modifier = Modifier) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val shape = RoundedCornerShape(Union.radius.card)
    val barShape = RoundedCornerShape(Union.radius.xs)
    val barColor = if (dark) c.sunken else c.card2
    Box(
        modifier = modifier
            .fillMaxWidth()
            .softCard(shape, c.card, dark)
            .padding(UnionSpacing.x16),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(36.dp).clip(CircleShape).background(barColor))
                Spacer(Modifier.width(10.dp))
                Box(Modifier.width(92.dp).height(14.dp).clip(barShape).background(barColor))
            }
            Box(Modifier.fillMaxWidth(0.92f).height(14.dp).clip(barShape).background(barColor))
            Box(Modifier.fillMaxWidth(0.68f).height(14.dp).clip(barShape).background(barColor))
        }
    }
}

/** 英雄区同尺寸骨架（200dp 高、纸色卡），今天页顶部数据未到时代替「0 天」占位。 */
@Composable
fun HeroSkeleton(modifier: Modifier = Modifier) {
    val c = Union.colors
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    Box(
        modifier
            .softCard(RoundedCornerShape(Union.radius.sheet), c.heroMid, dark)
            .background(Brush.linearGradient(listOf(c.heroA, c.heroMid, c.heroB)), RoundedCornerShape(Union.radius.sheet))
            .padding(horizontal = 22.dp, vertical = 20.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14)) {
            Box(Modifier.width(120.dp).height(14.dp).clip(RoundedCornerShape(Union.radius.xs)).background(c.sunken.copy(alpha = 0.7f)))
            Box(Modifier.width(160.dp).height(56.dp).clip(RoundedCornerShape(Union.radius.sm)).background(c.sunken.copy(alpha = 0.7f)))
            Box(Modifier.width(180.dp).height(28.dp).clip(RoundedCornerShape(Union.radius.pill)).background(c.sunken.copy(alpha = 0.7f)))
            Box(Modifier.width(200.dp).height(44.dp).clip(RoundedCornerShape(Union.radius.pill)).background(c.sunken.copy(alpha = 0.7f)))
        }
    }
}
