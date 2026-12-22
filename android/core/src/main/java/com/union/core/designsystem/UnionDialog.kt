package com.union.core.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * 全站统一的确认/输入弹层：纸色卡面、按主题的遮罩、内容超高时可滚动，按钮用 UnionButton。
 * 不再直接用 Material3 AlertDialog：它的字体、按钮和配色都是 Material 默认值，会和纸面风格打架。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UnionAlertDialog(
    title: String,
    onDismissRequest: () -> Unit,
    confirmLabel: String,
    onConfirm: () -> Unit,
    modifier: Modifier = Modifier,
    dismissLabel: String? = "取消",
    onDismiss: () -> Unit = onDismissRequest,
    confirmEnabled: Boolean = true,
    danger: Boolean = false,
    content: @Composable () -> Unit = {},
) {
    val c = Union.colors
    BasicAlertDialog(onDismissRequest = onDismissRequest, modifier = modifier) {
        Column(
            Modifier
                .widthIn(min = 280.dp, max = 400.dp)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .softCard(RoundedCornerShape(Union.radius.card), c.card, androidx.compose.foundation.isSystemInDarkTheme())
                .padding(UnionSpacing.x20),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
        ) {
            Text(title, fontSize = UnionType.bodyXL, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, color = c.ink)
            content()
            Row(
                Modifier.fillMaxWidth().padding(top = UnionSpacing.x2),
                horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8, Alignment.End),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (dismissLabel != null) {
                    UnionButton(dismissLabel, onDismiss, style = UnionButtonStyle.Outline, compact = true)
                }
                UnionButton(
                    confirmLabel,
                    onConfirm,
                    style = if (danger) UnionButtonStyle.Danger else UnionButtonStyle.Primary,
                    enabled = confirmEnabled,
                    compact = true,
                )
            }
        }
    }
}
