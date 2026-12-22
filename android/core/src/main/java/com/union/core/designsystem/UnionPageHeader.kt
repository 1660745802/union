package com.union.core.designsystem

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** 各个一级页顶栏的统一高度：切换底部 Tab 时标题基线和右上角头像停在同一个位置。 */
val UnionPageHeaderHeight = 56.dp

/**
 * 一级页（今天 / 日历 / 工具箱 / 我们 / 我）共用的顶栏：
 * 左侧衬线标题（可带一行小字），右侧可选操作 + 「我」头像，固定 56dp 高。
 * 调用方放在内容列的第一项，列本身统一用 16dp 左右边距、4dp 顶边距。
 */
@Composable
fun UnionPageHeader(
    title: AnnotatedString,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
    avatar: @Composable () -> Unit = {},
) {
    val c = Union.colors
    Row(
        modifier = modifier.fillMaxWidth().height(UnionPageHeaderHeight),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                title,
                fontFamily = UnionSerif,
                fontSize = UnionType.head,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (subtitle != null) {
                Text(
                    subtitle,
                    fontSize = UnionType.note,
                    color = c.ink2,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        actions()
        Spacer(Modifier.width(4.dp))
        avatar()
    }
}

@Composable
fun UnionPageHeader(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
    avatar: @Composable () -> Unit = {},
) = UnionPageHeader(AnnotatedString(title), modifier, subtitle, actions, avatar)

/** 一级页内容列的统一边距（顶栏之上 4dp，左右 16dp）。 */
object UnionPagePadding {
    val horizontal = 16.dp
    val top = 4.dp
    val bottom = 24.dp
}

/**
 * 二级页（绑定引导、绑定与屏蔽、我）的顶栏：左侧返回箭头 + 衬线标题，高度与一级页相同，
 * 标题基线和一级页对齐，进出二级页时标题不跳。
 */
@Composable
fun UnionBackHeader(
    title: String,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
    avatar: @Composable () -> Unit = {},
) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        androidx.compose.material3.IconButton(onClick = onBack, modifier = Modifier.offset(x = (-12).dp)) {
            androidx.compose.material3.Icon(
                Icons.AutoMirrored.Filled.ArrowBack,
                contentDescription = "返回",
                tint = Union.colors.ink,
            )
        }
        UnionPageHeader(
            title = title,
            subtitle = subtitle,
            actions = actions,
            avatar = avatar,
            modifier = Modifier.weight(1f).offset(x = (-12).dp),
        )
    }
}
