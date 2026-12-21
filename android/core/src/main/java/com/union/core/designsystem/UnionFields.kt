package com.union.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** 统一输入框：14dp 圆角、1dp line 描边、聚焦 2dp 蓝环、最小高 48dp。 */
@Composable
fun UnionTextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    placeholder: String = "",
    singleLine: Boolean = true,
    minLines: Int = 1,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardType: KeyboardType = KeyboardType.Text,
) {
    val c = Union.colors
    val shape = RoundedCornerShape(Union.radius.md)
    var focused by remember { mutableStateOf(false) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6)) {
        if (label != null) Text(label, fontSize = UnionType.note, fontWeight = FontWeight.Medium, color = c.ink2)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(shape)
                .background(c.card2)
                .border(if (focused) 2.dp else 1.dp, if (focused) c.b else c.line, shape)
                .padding(horizontal = 14.dp, vertical = 12.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (value.isEmpty() && placeholder.isNotEmpty()) Text(placeholder, fontSize = UnionType.bodyXL, color = c.ink2)
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = singleLine,
                minLines = minLines,
                textStyle = TextStyle(fontSize = UnionType.bodyXL, color = c.ink),
                visualTransformation = visualTransformation,
                keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
                cursorBrush = SolidColor(c.b),
                modifier = Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused },
            )
        }
    }
}

enum class UnionButtonStyle { Primary, Outline, Danger }

/** 统一按钮：实心主按钮每屏只放一个；其余用描边；退出等危险操作用描边 + danger 字。 */
@Composable
fun UnionButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    style: UnionButtonStyle = UnionButtonStyle.Outline,
    enabled: Boolean = true,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val shape = RoundedCornerShape(Union.radius.pill)
    val dangerInk = if (dark) c.danger else Color(0xFFB3402A)
    val bg = when {
        style == UnionButtonStyle.Primary && enabled -> c.aInk
        style == UnionButtonStyle.Primary -> if (dark) c.sunken else Color(0xFFE5DED0)
        else -> Color.Transparent
    }
    val fg = when {
        !enabled -> c.ink2
        style == UnionButtonStyle.Primary -> c.onPrimary
        style == UnionButtonStyle.Danger -> dangerInk
        else -> c.ink
    }
    val borderColor = when (style) {
        UnionButtonStyle.Primary -> Color.Transparent
        UnionButtonStyle.Danger -> dangerInk
        UnionButtonStyle.Outline -> c.lineCtl
    }
    Box(
        modifier
            .heightIn(min = 48.dp)
            .clip(shape)
            .background(bg)
            .border(1.dp, borderColor, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = UnionType.bodyXL, fontWeight = FontWeight.SemiBold, color = fg)
    }
}
