package com.union.feature.social

import androidx.compose.foundation.layout.width
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionCard
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.layout
import com.union.core.designsystem.timeAgo
import com.union.core.network.dto.UserBrief

@Composable
fun ConnectionsScreen(onBack: (() -> Unit)? = null, vm: ConnectionsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()

    val header: @Composable () -> Unit = {
        if (onBack != null) com.union.core.designsystem.UnionBackHeader(title = "绑定与屏蔽", onBack = onBack)
        else com.union.core.designsystem.UnionPageHeader(title = "绑定与屏蔽")
    }
    UnionTheme {
        val layout = Union.layout
        val hPad = layout.horizontalPadding
        val maxW = layout.readingMaxWidth
        Box(
            Modifier.fillMaxSize().background(Union.colors.paper),
            contentAlignment = Alignment.TopCenter,
        ) {
            val colMod = Modifier
                .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                .fillMaxSize()
            when {
                // 加载/出错时也保留顶栏和返回，不让整页只剩一块骨架
                state.loading && state.couple == null -> Column(
                    colMod.padding(start = hPad, end = hPad, top = 4.dp),
                ) {
                    header()
                    com.union.core.designsystem.CardSkeleton()
                }
                state.couple == null && state.error != null -> Column(
                    colMod.padding(start = hPad, end = hPad, top = 4.dp),
                ) {
                    header()
                    com.union.core.designsystem.ErrorBlock(message = "没加载出来，再试一次", onRetry = vm::load)
                }
                else -> LazyColumn(
                    contentPadding = PaddingValues(start = hPad, end = hPad, top = 4.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                    modifier = colMod,
                ) {
                item { header() }

                item { CoupleSection(state, vm) }

                item {
                    com.union.core.designsystem.UnionTextField(
                        value = state.query,
                        onValueChange = vm::setQuery,
                        placeholder = "搜名字或账号",
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                items(state.results, key = { it.uid }) { u ->
                    UnionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            com.union.core.designsystem.UnionAvatar(
                                name = u.nickname.ifBlank { u.username },
                                slot = com.union.core.designsystem.MemberSlot.B,
                                avatarUid = u.avatarUid,
                                size = 36.dp,
                            )
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Text(u.nickname.ifBlank { u.username }, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                                Text("@${u.username}", color = com.union.core.designsystem.Union.colors.ink2, fontSize = UnionType.note, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                            }
                            if (state.couple?.status != "active") {
                                TextButton(onClick = { vm.requestCouple(u.username) }) { Text("绑定") }
                            }
                            TextButton(onClick = { vm.block(u.uid) }) { Text("屏蔽") }
                        }
                    }
                }

                item {
                    Text(
                        "已屏蔽的人",
                        fontFamily = com.union.core.designsystem.UnionSerif,
                        fontSize = UnionType.title3,
                        fontWeight = FontWeight.SemiBold,
                        color = com.union.core.designsystem.Union.colors.ink,
                    )
                }

                if (state.blocked.isEmpty()) {
                    item {
                        MutedText("还没有屏蔽任何人。被你屏蔽的人看不到你写的任何一页。")
                    }
                } else {
                    items(state.blocked, key = { "blocked-${it.user.uid}" }) { item ->
                        val u = item.user
                        UnionCard {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                com.union.core.designsystem.UnionAvatar(
                                    name = u.nickname.ifBlank { u.username },
                                    slot = com.union.core.designsystem.MemberSlot.B,
                                    avatarUid = u.avatarUid,
                                    size = 36.dp,
                                )
                                Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(u.nickname.ifBlank { u.username }, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                                    Text("@${u.username}", color = com.union.core.designsystem.Union.colors.ink2, fontSize = UnionType.note, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                                }
                                TextButton(onClick = { vm.unblock(u.uid) }) { Text("取消屏蔽") }
                            }
                        }
                    }
                }

                state.message?.let { msg ->
                    item { Text(msg, color = com.union.core.designsystem.Union.colors.aInk) }
                }
                state.error?.let { err ->
                    item { Text(err, color = com.union.core.designsystem.Union.colors.danger) }
                }

                item { Spacer(Modifier.height(20.dp)) }
            }
            }
        }
    }
}

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun CoupleSection(state: ConnectionsUiState, vm: ConnectionsViewModel) {
    UnionCard {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
            Text("情侣", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold)
            val c = state.couple
            when {
                c?.status == "active" && c.couple != null -> {
                    val couple = c.couple!!
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        com.union.core.designsystem.UnionAvatar(
                            name = couple.partner?.nickname ?: "ta",
                            slot = com.union.core.designsystem.MemberRoles.slotFor(couple.partner?.uid, couple.partner?.username, couple.partner?.nickname),
                            avatarUid = couple.partner?.avatarUid,
                            size = 40.dp,
                        )
                        Spacer(Modifier.width(10.dp))
                        Text("${couple.partner?.nickname ?: "ta"} · 已绑定", fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    }
                    couple.startDate?.let { MutedText("从 ${com.union.core.designsystem.formatCoupleStart(it)} 起") }
                    if (couple.unbindRequestedAt != null) {
                        MutedText(if (couple.unbindRequestedByMe) "你已请求解绑，等待对方确认" else "对方请求了解绑")
                    }
                    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                        if (couple.unbindRequestedAt != null && !couple.unbindRequestedByMe) {
                            com.union.core.designsystem.UnionButton("确认解绑", onClick = { vm.confirmUnbind(couple.uid) }, style = com.union.core.designsystem.UnionButtonStyle.Danger)
                        } else if (couple.unbindRequestedAt != null) {
                            TextButton(onClick = { vm.withdrawUnbind(couple.uid) }) { Text("撤回解绑请求") }
                        } else {
                            TextButton(onClick = { vm.requestUnbind(couple.uid) }) { Text("解除绑定") }
                        }
                    }
                }

                c?.status == "pending" && c.couple != null -> {
                    val couple = c.couple!!
                    Text("等待 ${couple.partner?.nickname ?: "对方"} 确认", fontWeight = FontWeight.SemiBold)
                    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                        if (!couple.requestedByMe) {
                            com.union.core.designsystem.UnionButton("接受绑定", onClick = { vm.acceptCouple(couple.uid) }, style = com.union.core.designsystem.UnionButtonStyle.Primary)
                        }
                        TextButton(onClick = { if (couple.requestedByMe) vm.withdrawCouple(couple.uid) else vm.declineCouple(couple.uid) }) { Text(if (couple.requestedByMe) "撤回请求" else "拒绝") }
                    }
                }

                else -> MutedText("搜 ta 的名字，发出请求，ta 接受后你们就是情侣了。")
            }
        }
    }
}
