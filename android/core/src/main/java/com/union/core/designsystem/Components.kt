package com.union.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

enum class VisibilityLevel(val key: String, val label: String, val hint: String) {
    Public("public", "公开", "站里的朋友都能看到"),
    Couple("couple", "情侣", "只有我们俩"),
    Private("private", "私密", "只有自己"),
    ;

    /** 三档各一个色相（DESIGN-SYSTEM §1.2），随深浅色切换。 */
    val color: Color
        @Composable @ReadOnlyComposable get() = when (this) {
            Public -> Union.colors.visPublic
            Couple -> Union.colors.visCouple
            Private -> Union.colors.visPrivate
        }


    companion object {
        /** 旧值 registered/friends（旧版服务端或旧缓存）一律当作公开；未知值回落情侣。 */
        fun fromKey(key: String?): VisibilityLevel = when (key) {
            "registered", "friends" -> Public
            else -> entries.firstOrNull { it.key == key } ?: Couple
        }
    }
}

@Composable
fun UnionCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(Union.radius.card),
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        shadowElevation = 0.dp,
    ) {
        Box(Modifier.padding(UnionSpacing.x16)) { content() }
    }
}

@Composable
fun MutedText(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier = modifier, color = Union.colors.ink2, fontSize = UnionType.note)
}

fun timeAgo(ts: Long, now: Long = System.currentTimeMillis() / 1000): String {
    val diff = now - ts
    return when {
        diff < 60 -> "刚刚"
        diff < 3600 -> "${diff / 60} 分钟前"
        diff < 86400 -> "${diff / 3600} 小时前"
        diff < 86400 * 7 -> "${diff / 86400} 天前"
        else -> {
            val zone = java.time.ZoneId.systemDefault()
            val date = java.time.Instant.ofEpochSecond(ts).atZone(zone).toLocalDate()
            val today = java.time.Instant.ofEpochSecond(now).atZone(zone).toLocalDate()
            if (date.year == today.year) "${date.monthValue}月${date.dayOfMonth}日"
            else "${date.year}年${date.monthValue}月${date.dayOfMonth}日"
        }
    }
}

fun monthDay(ts: Long): String =
    java.text.SimpleDateFormat("M月d日", java.util.Locale.getDefault()).format(java.util.Date(ts * 1000))


/** 当前服务器地址的发布者（由 UnionApp 在启动时设置），供 UI 把相对媒体路径拼成完整地址。 */
object MediaBase {
    @Volatile var origin: String = ""
    fun absolute(path: String?): String? {
        if (path.isNullOrBlank()) return null
        if (path.startsWith("http://") || path.startsWith("https://")) return path
        val base = origin.ifBlank { return path }
        return if (path.startsWith("/")) base + path else "$base/$path"
    }
}

/** Coil 用的完整媒体地址（相对路径 → 服务器绝对地址）。 */
@androidx.compose.runtime.Composable
fun mediaUrl(path: String?): String? = androidx.compose.runtime.remember(path) { MediaBase.absolute(path) }

/** 成员 A/B 角色解析（DESIGN-SYSTEM §1.2）：成员 A 橘 #C95B34，成员 B 蓝 #3D5C86，不被主题 primaryContainer 覆盖。 */
enum class MemberSlot { A, B }

object MemberRoles {
    private val lock = Any()
    @Volatile private var memberAUid: String? = null
    @Volatile private var memberBUid: String? = null

    fun bindCouple(firstUid: String?, secondUid: String?, requesterUid: String? = null) {
        if (firstUid.isNullOrBlank() || secondUid.isNullOrBlank() || firstUid == secondUid) return
        val (a, b) = when (requesterUid) {
            firstUid -> firstUid to secondUid
            secondUid -> secondUid to firstUid
            else -> if (firstUid < secondUid) firstUid to secondUid else secondUid to firstUid
        }
        synchronized(lock) {
            memberAUid = a
            memberBUid = b
        }
    }

    /** 解绑或退出时清掉配对缓存，避免残留上一个账号的 A/B 分配。 */
    fun clear() {
        synchronized(lock) {
            memberAUid = null
            memberBUid = null
        }
    }

    fun slotFor(uid: String?, username: String? = null, nickname: String? = null): MemberSlot {
        if (uid != null && uid == memberBUid) return MemberSlot.B
        if (uid != null && uid == memberAUid) return MemberSlot.A
        val key = username?.trim()?.lowercase()?.takeIf { it.isNotBlank() }
            ?: nickname?.trim()?.takeIf { it.isNotBlank() }
            ?: uid.orEmpty()
        return if (key.hashCode() and 1 == 0) MemberSlot.A else MemberSlot.B
    }
}
