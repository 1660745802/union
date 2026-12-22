package com.union.core.designsystem

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.union.core.R

/**
 * 柔和卡面（VISUAL-UPGRADE §3 `--sh-card`）：浅色用低透明度阴影，深色用 1dp 细线代替阴影。
 * 不用描边 + 阴影的双层效果。
 */
fun Modifier.softCard(
    shape: Shape,
    color: androidx.compose.ui.graphics.Color,
    dark: Boolean,
    elevation: Dp = 8.dp,
    borderColor: androidx.compose.ui.graphics.Color? = null,
): Modifier {
    val base = if (dark) this else this.shadow(
        elevation = elevation,
        shape = shape,
        ambientColor = androidx.compose.ui.graphics.Color(0x1A26231F),
        spotColor = androidx.compose.ui.graphics.Color(0x1426231F),
    )
    val card = base.clip(shape).background(color)
    // 深色没有阴影，靠 1dp 细线描边把卡片从底色里「抬」出来；浅色同样给一线，避免卡片浮着没有边
    return if (borderColor != null) card.border(1.dp, borderColor, shape) else card
}

/** 纸纹叠层：不透明度不超过 0.04，只作质感，不能影响文字对比度。 */
@Composable
fun PaperGrain(modifier: Modifier = Modifier, alpha: Float = 0.04f) {
    Image(
        painter = painterResource(R.drawable.paper_grain),
        contentDescription = null,
        contentScale = ContentScale.Crop,
        alpha = alpha,
        modifier = modifier,
    )
}

/**
 * 统一空态（ANDROID.md §3.10）：插画 + 衬线标题 + 一句说明 + 主按钮 + 可选文字按钮。
 * 深色下插画放在纸色小底板上，避免深线条在深底上看不见。
 */
@Composable
fun UnionEmpty(
    art: Int,
    title: String,
    body: String,
    modifier: Modifier = Modifier,
    primary: Pair<String, () -> Unit>? = null,
    secondary: Pair<String, () -> Unit>? = null,
) {
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    Column(
        modifier.fillMaxWidth().padding(vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
    ) {
        Box(
            Modifier
                .size(168.dp)
                .let { if (dark) it.background(LightUnionColors.paper, RoundedCornerShape(Union.radius.card)) else it },
            contentAlignment = Alignment.Center,
        ) {
            Image(
                painter = painterResource(art),
                contentDescription = null,
                modifier = Modifier.size(150.dp),
                contentScale = ContentScale.Fit,
            )
        }
        Text(title, style = androidx.compose.material3.MaterialTheme.typography.titleLarge, color = Union.colors.ink)
        Text(
            body,
            fontSize = UnionType.bodyXL,
            lineHeight = UnionType.line24,
            color = Union.colors.ink2,
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(max = 320.dp),
        )
        primary?.let { (label, onClick) ->
            Button(
                onClick = onClick,
                modifier = Modifier.padding(top = 8.dp).heightIn(min = 48.dp),
                shape = RoundedCornerShape(Union.radius.pill),
                colors = ButtonDefaults.buttonColors(containerColor = Union.colors.aInk, contentColor = Union.colors.onPrimary),
            ) { Text(label, fontSize = UnionType.bodyXL) }
        }
        secondary?.let { (label, onClick) ->
            TextButton(onClick = onClick, modifier = Modifier.heightIn(min = 44.dp)) {
                Text(label, color = Union.colors.ink2)
            }
        }
    }
}
