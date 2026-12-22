package com.union.feature.social

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.UnionCard
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.timeAgo
import com.union.core.network.dto.UserBrief

@Composable
fun ConnectionsScreen(vm: ConnectionsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()

    UnionTheme {
        when {
            state.loading && state.couple == null -> com.union.core.designsystem.CardSkeleton(Modifier.padding(UnionSpacing.x16))
            state.couple == null && state.error != null -> com.union.core.designsystem.ErrorBlock(
                message = "没能加载，再试一次",
                onRetry = vm::load,
            )
            else -> LazyColumn(
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                modifier = Modifier.fillMaxSize(),
            ) {
                item { Text("绑定与屏蔽", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.titleXL, fontWeight = FontWeight.SemiBold) }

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
                            Column(Modifier.weight(1f)) {
                                Text(u.nickname, fontWeight = FontWeight.SemiBold)
                                MutedText("@${u.username}")
                            }
                            if (state.couple?.status != "active") {
                                TextButton(onClick = { vm.requestCouple(u.username) }) { Text("绑定") }
                            }
                            TextButton(onClick = { vm.block(u.uid) }) { Text("屏蔽") }
                        }
                    }
                }

                item {
                    MutedText("不想让谁看到你，去 ta 的主页点「屏蔽」。被你屏蔽的人看不到你写的任何一页。")
                }

                state.message?.let { msg ->
                    item { Text(msg, color = MaterialTheme.colorScheme.primary) }
                }
                state.error?.let { err ->
                    item { Text(err, color = MaterialTheme.colorScheme.error) }
                }

                item { Spacer(Modifier.height(20.dp)) }
            }
        }
    }
}

@Composable
private fun CoupleSection(state: ConnectionsUiState, vm: ConnectionsViewModel) {
    UnionCard {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
            Text("情侣", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold)
            val c = state.couple
            when {
                c?.status == "active" && c.couple != null -> {
                    val couple = c.couple!!
                    Text("${couple.partner?.nickname ?: "对方"} · 已绑定", fontWeight = FontWeight.SemiBold)
                    couple.startDate?.let { MutedText("从 ${com.union.core.designsystem.formatCoupleStart(it)} 起") }
                    if (couple.unbindRequestedAt != null) {
                        MutedText(if (couple.unbindRequestedByMe) "你已请求解绑，等待对方确认" else "对方请求了解绑")
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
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
                    Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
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
