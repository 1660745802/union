package com.union.core.designsystem

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

/**
 * 各页顶栏右上角统一的「我」入口头像（44dp 点击区，36dp 圆像）。
 * 图像与无图占位都交给 UnionAvatar。
 */
@Composable
fun AccountAvatarButton(
    name: String,
    slot: MemberSlot,
    avatarUid: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    /** 已在「我」页时为 true：头像外加 2dp 蓝环，且不再可点。 */
    selected: Boolean = false,
) {
    val c = Union.colors
    Box(
        modifier = modifier
            .size(44.dp)
            .clip(CircleShape)
            .then(
                if (selected) Modifier.semantics { contentDescription = "我（当前页）" }
                else Modifier.clickable(role = Role.Button, onClickLabel = "我", onClick = onClick),
            ),
        contentAlignment = Alignment.Center,
    ) {
        UnionAvatar(
            name = name.trim().ifBlank { if (slot == MemberSlot.B) "哲" else "鱼" },
            slot = slot,
            avatarUid = avatarUid,
            // 选中与否同尺寸，切页时头像不跳动；选中只多一圈蓝环
            size = 36.dp,
            ring = if (selected) c.b else null,
        )
    }
}
