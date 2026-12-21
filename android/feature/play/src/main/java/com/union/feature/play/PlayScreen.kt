package com.union.feature.play

import com.union.core.designsystem.Union
import androidx.compose.foundation.clickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.softCard
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.union.core.designsystem.AccountAvatarButton
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.UnionCard
import com.union.core.designsystem.UnionTheme
import com.union.core.network.dto.Miniapp

@Composable
fun PlayScreen(
    onOpenAccount: () -> Unit = {},
    vm: PlayViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    UnionTheme {
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
            contentPadding = PaddingValues(bottom = 24.dp),
        ) {
            item {
                Spacer(Modifier.height(2.dp))
                Row(
                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("工具箱", style = MaterialTheme.typography.headlineSmall, color = Union.colors.aInk)
                        MutedText("两个人一起用的小工具")
                    }
                    AccountAvatarButton(
                        name = state.myName,
                        slot = MemberRoles.slotFor(state.myUid, state.myUsername),
                        avatarUid = state.myAvatarUid,
                        onClick = onOpenAccount,
                    )
                }
                Spacer(Modifier.height(12.dp))
            }
            if (state.loading && state.apps.isEmpty()) {
                item { com.union.core.designsystem.CardSkeleton() }
                item { com.union.core.designsystem.CardSkeleton() }
            } else {
                if (state.error != null && state.apps.isEmpty()) {
                    item {
                        com.union.core.designsystem.ErrorBlock(
                            message = "没能加载，再试一次",
                            onRetry = vm::load,
                        )
                    }
                }
                if (!state.loading && state.error == null && state.apps.isEmpty()) {
                    item {
                        MutedText("这里还没有小工具。管理员可以在管理后台添加，添加好就会出现在这里。")
                    }
                }
                items(state.apps, key = { it.slug }) { app ->
                    MiniappRow(app, state.assetBase) { vm.open(app) }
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
            .softCard(RoundedCornerShape(Union.radius.card), c.card, androidx.compose.foundation.isSystemInDarkTheme())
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
                fontFamily = com.union.core.designsystem.UnionSerif,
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
