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
 * 头像走公开路由 /api/v1/avatars/:uid（无需令牌、可缓存），别用 /api/v1/attachments/:uid（仅上传者本人可读）。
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
    // 用公开头像路由 /api/v1/avatars/:uid：附件路由只对上传者本人开放，别人（对象、评论者、广场作者）的头像会 404
    val url = mediaUrl(avatarUid?.takeIf { it.isNotBlank() }?.let { "/api/v1/avatars/$it" })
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
                firstGlyph(name),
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

/**
 * 自己换了头像之后，旧条目、旧评论里缓存的作者快照还是旧头像 uid。
 * AuthRepository 每次拿到新资料就写进来，画头像时按作者 uid 优先用这里的最新值。
 */
object AvatarOverrides {
    private val latest = androidx.compose.runtime.mutableStateMapOf<String, String?>()

    fun put(userUid: String, avatarUid: String?) {
        if (userUid.isBlank()) return
        if (!latest.containsKey(userUid) || latest[userUid] != avatarUid) latest[userUid] = avatarUid
    }

    fun clear() = latest.clear()

    /** 有覆盖就用覆盖（可能是 null：删了头像），否则用条目里带的。 */
    fun resolve(userUid: String?, fallback: String?): String? =
        if (userUid != null && latest.containsKey(userUid)) latest[userUid] else fallback
}

/** 取第一个完整字符（emoji、生僻字是两个 char，直接 take(1) 会切出半个方块）。 */
internal fun firstGlyph(name: String): String {
    val t = name.trim()
    if (t.isEmpty()) return "·"
    val end = t.offsetByCodePoints(0, 1)
    return t.substring(0, end)
}
