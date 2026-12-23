package com.union.core.designsystem

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** 各个一级页顶栏主行的统一高度：切换底部 Tab / 侧边栏时主标题基线和右上角头像停在完全相同的位置。 */
val UnionPageHeaderHeight = 56.dp

/**
 * 一级页（今天 / 日历 / 工具箱 / 我们 / 我）共用的顶栏：
 * - 顶行固定 56dp，仅放单行衬线主标题 + 右侧操作 + 「我」头像，确保所有页面切换时标题高度零跳动；
 * - 若有 subtitle（如工具箱说明、我的 @username），放在 56dp 主行正下方，不挤压主标题的垂直位置。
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
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth().height(UnionPageHeaderHeight),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                title,
                fontFamily = UnionSerif,
                fontSize = UnionType.head,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            actions()
            Spacer(Modifier.width(4.dp))
            avatar()
        }
        if (!subtitle.isNullOrBlank()) {
            Text(
                subtitle,
                fontSize = UnionType.note,
                color = c.ink2,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(bottom = 2.dp),
            )
        }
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

/** 一级页内容列的统一边距（顶栏之上 4dp，左右按屏幕宽度自适应）。 */
object UnionPagePadding {
    val horizontal = 16.dp
    val top = 4.dp
    val bottom = 24.dp
}

/**
 * 二级页（绑定引导、绑定与屏蔽、我、这一页）的顶栏：
 * 左侧返回箭头 + 单行衬线标题，主行固定 56dp，右侧操作/头像与一级页右边距完全对齐。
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
    val c = Union.colors
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth().height(UnionPageHeaderHeight),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack, modifier = Modifier.offset(x = (-12).dp)) {
                Icon(
                    Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "返回",
                    tint = c.ink,
                )
            }
            Text(
                title,
                fontFamily = UnionSerif,
                fontSize = UnionType.head,
                fontWeight = FontWeight.SemiBold,
                color = c.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).offset(x = (-8).dp),
            )
            actions()
            Spacer(Modifier.width(4.dp))
            avatar()
        }
        if (!subtitle.isNullOrBlank()) {
            Text(
                subtitle,
                fontSize = UnionType.note,
                color = c.ink2,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 40.dp, bottom = 2.dp),
            )
        }
    }
}
