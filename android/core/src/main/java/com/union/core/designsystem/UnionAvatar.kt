package com.union.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage

/**
 * 全站唯一的头像：有图走 Coil（UnionApp 里的单例加载器会带 Bearer、有内存与磁盘缓存，冷启动直接出图），
 * 没图或加载失败时退回成员色底 + 首字（A 橘 / B 蓝 15% 底）。
 * 不要再用 HttpURLConnection 自己拉附件：不带令牌会 401，结果只剩文字头像。
 */
@Composable
fun UnionAvatar(
    name: String,
    slot: MemberSlot,
    avatarUid: String?,
    size: Dp,
    modifier: Modifier = Modifier,
    ring: Color? = null,
) {
    val c = Union.colors
    val memberColor = if (slot == MemberSlot.B) c.b else c.a
    val url = mediaUrl(avatarUid?.takeIf { it.isNotBlank() }?.let { "/api/v1/attachments/$it" })
    var failed by remember(url) { mutableStateOf(false) }
    val base = modifier.size(size).clip(CircleShape)
    Box(
        (if (ring != null) base.border(2.dp, ring, CircleShape) else base).background(memberColor.copy(alpha = 0.15f)),
        contentAlignment = Alignment.Center,
    ) {
        if (url == null || failed) {
            // 首字不随系统字号放大，否则小头像里会被裁掉
            val fs = with(LocalDensity.current) { (size.toPx() * 0.42f / density / fontScale).sp }
            Text(
                name.trim().ifBlank { "·" }.take(1),
                fontSize = fs,
                color = memberColor,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
            )
        } else {
            AsyncImage(
                model = url,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                onError = { failed = true },
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}
