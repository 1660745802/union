package com.union.core.designsystem

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** 可见性三档图标：公开=地球，情侣=双环，私密=锁。装饰用，文字另行朗读。 */
@Composable
fun VisibilityIcon(level: VisibilityLevel, tint: Color, iconSize: Dp = 16.dp, modifier: Modifier = Modifier) {
    when (level) {
        VisibilityLevel.Public -> Icon(Icons.Outlined.Public, null, tint = tint, modifier = modifier.size(iconSize))
        VisibilityLevel.Private -> Icon(Icons.Outlined.Lock, null, tint = tint, modifier = modifier.size(iconSize))
        VisibilityLevel.Couple -> Canvas(modifier.size(iconSize)) {
            val d = size.minDimension
            val r = d * 0.30f
            val stroke = Stroke(width = d * 0.09f)
            drawCircle(tint, r, Offset(size.width * 0.36f, size.height / 2), style = stroke)
            drawCircle(tint, r, Offset(size.width * 0.64f, size.height / 2), style = stroke)
        }
    }
}
