package com.union.feature.play

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.union.core.designsystem.AccountAvatarButton
import com.union.core.designsystem.CardSkeleton
import com.union.core.designsystem.ErrorBlock
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionPageHeader
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.layout
import com.union.core.designsystem.softCard
import com.union.core.network.dto.Miniapp

@Composable
fun PlayScreen(
    onOpenAccount: () -> Unit = {},
    vm: PlayViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    UnionTheme {
        val layout = Union.layout
        val hPad = layout.horizontalPadding
        val maxW = layout.wideMaxWidth
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Union.colors.paper),
            contentAlignment = Alignment.TopCenter,
        ) {
            LazyColumn(
                modifier = Modifier
                    .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                    .fillMaxSize(),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                contentPadding = PaddingValues(start = hPad, end = hPad, top = 4.dp, bottom = 24.dp),
            ) {
                item(key = "header") {
                    UnionPageHeader(title = "工具箱", subtitle = "两个人一起用的小工具") {
                        AccountAvatarButton(
                            name = state.myName,
                            slot = MemberRoles.slotFor(state.myUid, state.myUsername),
                            avatarUid = state.myAvatarUid,
                            onClick = onOpenAccount,
                        )
                    }
                }
                if (state.loading && state.apps.isEmpty()) {
                    item(key = "sk-1") { CardSkeleton() }
                    item(key = "sk-2") { CardSkeleton() }
                } else {
                    if (state.error != null && state.apps.isEmpty()) {
                        item(key = "error") {
                            ErrorBlock(
                                message = "没能加载，再试一次",
                                onRetry = vm::load,
                            )
                        }
                    }
                    if (!state.loading && state.error == null && state.apps.isEmpty()) {
                        item(key = "empty") {
                            MutedText("这里还没有小工具。管理员可以在管理后台添加，添加好就会出现在这里。")
                        }
                    }
                    if (layout.isTablet) {
                        val rows = state.apps.chunked(2)
                        items(rows, key = { pair -> pair.joinToString("-") { it.slug } }) { pair ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                            ) {
                                pair.forEach { app ->
                                    Box(Modifier.weight(1f)) {
                                        MiniappRow(app, state.assetBase) { vm.open(app) }
                                    }
                                }
                                if (pair.size == 1) Spacer(Modifier.weight(1f))
                            }
                        }
                    } else {
                        items(state.apps, key = { it.slug }) { app ->
                            MiniappRow(app, state.assetBase) { vm.open(app) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MiniappRow(app: Miniapp, assetBase: String, onOpen: () -> Unit) {
    val c = Union.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .softCard(RoundedCornerShape(Union.radius.card), c.card, isSystemInDarkTheme())
            .clickable(onClickLabel = "打开 ${app.name}", onClick = onOpen)
            .padding(UnionSpacing.x14),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        MiniappIcon(app, assetBase)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(app.name, style = MaterialTheme.typography.titleMedium, color = c.ink)
            MutedText(modeLabel(app.mode))
        }
        Box(Modifier.heightIn(min = 44.dp).padding(start = 8.dp), contentAlignment = Alignment.Center) {
            Text("打开", color = c.b, style = MaterialTheme.typography.labelLarge)
        }
    }
}

/** 图标：包里是图片路径就加载它；是 emoji 就直接画；都没有就用名字首字做色块。 */
@Composable
private fun MiniappIcon(app: Miniapp, assetBase: String) {
    val c = Union.colors
    val iconKind = miniappIconKind(app.icon)
    val pair = if (kotlin.math.abs(app.slug.hashCode()) % 2 == 0) c.aSoft to c.aInk else c.bSoft to c.b
    var imageFailed by remember(app.slug, app.icon) { mutableStateOf(false) }
    Box(
        Modifier.size(56.dp).clip(RoundedCornerShape(Union.radius.inner)).background(pair.first),
        contentAlignment = Alignment.Center,
    ) {
        when {
            iconKind == MiniappIconKind.Image && assetBase.isNotBlank() && !imageFailed -> AsyncImage(
                model = "$assetBase/miniapps/${app.slug}/${app.icon.trimStart('/')}",
                contentDescription = null,
                contentScale = ContentScale.Crop,
                onError = { imageFailed = true },
                modifier = Modifier.fillMaxSize(),
            )
            iconKind == MiniappIconKind.Emoji -> Text(app.icon, fontSize = UnionType.n28)
            else -> Text(
                app.name.trim().firstOrNull()?.toString().orEmpty(),
                fontSize = UnionType.head,
                fontFamily = UnionSerif,
                color = pair.second,
            )
        }
    }
}

internal enum class MiniappIconKind { None, Image, Emoji }

internal fun miniappIconKind(icon: String): MiniappIconKind {
    val t = icon.trim()
    if (t.isEmpty() || t == "data") return MiniappIconKind.None
    val lower = t.lowercase()
    if (listOf(".png", ".jpg", ".jpeg", ".webp", ".gif").any { lower.endsWith(it) }) return MiniappIconKind.Image
    return if (t.length <= 8 && !t.contains('/') && !t.contains('.')) MiniappIconKind.Emoji else MiniappIconKind.None
}

private fun modeLabel(mode: String): String = when (mode) {
    "realtime" -> "一起玩"
    "async" -> "轮流玩"
    "same-screen" -> "同一台手机"
    else -> "一个人玩"
}
