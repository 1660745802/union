package com.union.core.designsystem

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.border
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

/**
 * 各页顶栏右上角统一的「我」入口头像（44dp 点击区，36dp 圆像）。
 * 无图时按成员归属取色（A 橘 #C95B34 / B 蓝 #3D5C86 的 15% 底 + 同色首字），不受主题 primaryContainer 影响。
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
    val memberColor = if (slot == MemberSlot.B) c.b else c.a
    val bgColor = memberColor.copy(alpha = 0.15f)
    val bitmap by produceState<android.graphics.Bitmap?>(initialValue = null, key1 = avatarUid) {
        value = if (avatarUid.isNullOrBlank()) {
            null
        } else {
            withContext(Dispatchers.IO) {
                runCatching {
                    val url = MediaBase.absolute("/api/v1/attachments/$avatarUid") ?: return@runCatching null
                    val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 4000
                        readTimeout = 4000
                        instanceFollowRedirects = true
                    }
                    conn.inputStream.use { BitmapFactory.decodeStream(it) }
                }.getOrNull()
            }
        }
    }
    val initial = name.trim().take(1).ifBlank { if (slot == MemberSlot.B) "哲" else "鱼" }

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
        Box(
            modifier = Modifier
                .size(36.dp)
                .then(if (selected) Modifier.border(2.dp, c.b, CircleShape).padding(UnionSpacing.x2) else Modifier)
                .clip(CircleShape)
                .background(bgColor),
            contentAlignment = Alignment.Center,
        ) {
            val bmp = bitmap
            if (bmp != null) {
                Image(
                    bitmap = bmp.asImageBitmap(),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(36.dp).clip(CircleShape),
                )
            } else {
                Text(
                    text = initial,
                    fontSize = UnionType.bodyXL,
                    fontWeight = FontWeight.SemiBold,
                    color = memberColor,
                )
            }
        }
    }
}
