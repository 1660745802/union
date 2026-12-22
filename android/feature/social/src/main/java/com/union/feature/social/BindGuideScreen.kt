package com.union.feature.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.material3.Icon
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.Icons
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.softCard
import com.union.core.network.dto.UserBrief
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

/**
 * P-C10 三步绑定引导（SCREENS.md §10）：
 *  ① 找到 ta（搜索账号 / 发出绑定请求，可随时「先自己用」进入单人模式）
 *  ② 等 ta 确认（可撤回 / 可接受）
 *  ③ 写第一页（绑定成功，去写第一页或回到今天）
 * 步骤由真实情侣状态推出，不另存进度；宽屏 ≥600dp 内容 720dp 居中。
 */
@Composable
fun BindGuideScreen(
    onBack: () -> Unit,
    onSoloDone: () -> Unit,
    onWriteFirstPage: () -> Unit,
    onOpenToday: () -> Unit,
    onOpenRituals: () -> Unit = {},
    vm: ConnectionsViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val couple = state.couple
    val pending = couple?.couple
    val partnerBrief = pending?.partner
    val partnerName = partnerBrief?.let { it.nickname.ifBlank { it.username } } ?: "ta"
    val pendingUid = pending?.uid.orEmpty()
    val step = when {
        couple?.status == "active" -> 3
        couple?.status == "pending" -> 2
        else -> 1
    }
    var startDate by remember { mutableStateOf("") }

    LaunchedEffect(Unit) { vm.load() }
    // 进入 Step 3 时清掉 Step 2 留下的「绑定请求已发出」提示，避免已绑定成功仍显示旧提示。
    LaunchedEffect(step) {
        if (step == 3) vm.clearMessage()
    }
    // Step 2 自动轮询：每 10 秒静默查询一次绑定状态，对方接受后自动跳到 Step 3。
    LaunchedEffect(step, pendingUid) {
        if (step == 2 && pendingUid.isNotBlank()) {
            while (isActive) {
                delay(10_000)
                vm.pollCouple()
            }
        }
    }

    UnionTheme {
        Box(Modifier.fillMaxSize().background(c.paper), contentAlignment = Alignment.TopCenter) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val wide = minOf(maxWidth, maxHeight) >= 600.dp
                val contentW = if (wide) 560.dp else maxWidth
                Column(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .width(contentW)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 20.dp, vertical = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
                ) {
                    // 顶栏：返回 + 标题
                    Row(
                        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "‹ 返回",
                            fontSize = UnionType.bodyXL,
                            color = c.ink,
                            modifier = Modifier
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .clickable(role = Role.Button, onClick = onBack)
                                .heightIn(min = 44.dp)
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(
                            "绑定引导",
                            fontFamily = UnionSerif,
                            fontSize = UnionType.titleXL,
                            fontWeight = FontWeight.SemiBold,
                            color = c.ink,
                        )
                    }

                    // 引导标题与说明
                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6)) {
                        Text(
                            "和 ta 一起用，只需要 3 步",
                            fontFamily = UnionSerif,
                            fontSize = UnionType.n28,
                            lineHeight = UnionType.line31,
                            fontWeight = FontWeight.SemiBold,
                            color = c.ink,
                        )
                        Text(
                            "你们的页只有你们两个人能看到 · 不绑定也能用，之后随时可以绑定",
                            fontSize = UnionType.note,
                            lineHeight = UnionType.line20,
                            color = c.ink2,
                        )
                    }

                    // 顶部步进指示（3 步）
                    StepDots(currentStep = step)

                    // 步骤主卡（带一步一张的水彩小插画，和 Web 端一致）
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .softCard(RoundedCornerShape(Union.radius.card), c.card, dark, elevation = 6.dp)
                            .padding(UnionSpacing.x20),
                        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14),
                    ) {
                        androidx.compose.foundation.Image(
                            painter = androidx.compose.ui.res.painterResource(
                                when (step) {
                                    1 -> com.union.core.R.drawable.bind_step1
                                    2 -> com.union.core.R.drawable.bind_step2
                                    else -> com.union.core.R.drawable.bind_step3
                                },
                            ),
                            contentDescription = null,
                            modifier = Modifier.fillMaxWidth().height(110.dp),
                            contentScale = androidx.compose.ui.layout.ContentScale.Fit,
                        )
                        when (step) {
                            1 -> Step1Content(
                                query = state.query,
                                results = state.results,
                                busy = state.busy,
                                onQuery = vm::setQuery,
                                onBind = { username -> vm.requestCouple(username) },
                                onSolo = { vm.enterSolo(onSoloDone) },
                            )

                            2 -> Step2Content(
                                partnerName = partnerName,
                                requestedByMe = pending?.requestedByMe == true,
                                uid = pendingUid,
                                startDate = startDate,
                                onStartDate = { startDate = it },
                                busy = state.busy,
                                onAccept = { vm.acceptCouple(pendingUid, startDate) },
                                onWithdraw = { vm.withdrawCouple(pendingUid) },
                                onRefresh = { vm.load() },
                                onSolo = { vm.enterSolo(onSoloDone) },
                            )

                            else -> Step3Content(
                                partnerName = partnerName,
                                onWriteFirstPage = onWriteFirstPage,
                                onOpenToday = onOpenToday,
                                onOpenRituals = onOpenRituals,
                            )
                        }
                    }

                    state.error?.let { err ->
                        Text(
                            err,
                            fontSize = UnionType.body,
                            color = c.danger,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(Union.radius.inner))
                                .background(c.aSoft.copy(alpha = 0.45f))
                                .padding(horizontal = 14.dp, vertical = 10.dp),
                        )
                    }
                    if (step != 3) {
                        state.message?.let { msg ->
                            Text(
                                msg,
                                fontSize = UnionType.body,
                                color = c.ok,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(Union.radius.inner))
                                    .background(c.card2)
                                    .padding(horizontal = 14.dp, vertical = 10.dp),
                            )
                        }
                    }

                    Spacer(Modifier.height(20.dp))
                }
            }
        }
    }
}

@Composable
private fun StepDots(currentStep: Int) {
    val c = Union.colors
    val labels = listOf("找到 ta", "等 ta 确认", "写第一页")
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
    ) {
        labels.forEachIndexed { index, label ->
            val number = index + 1
            val done = number < currentStep
            val active = number == currentStep
            Column(
                modifier = Modifier
                    .weight(1f)
                    .semantics(mergeDescendants = true) {
                        contentDescription = "第 $number 步 $label，" + when {
                            done -> "已完成"
                            active -> "当前"
                            else -> "未开始"
                        }
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
            ) {
                // 三态：完成=绿实心对勾，当前=A 色粗描边，未到=灰线框
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(if (done) c.ok else Color.Transparent)
                        .border(
                            width = if (active) 3.dp else 1.dp,
                            color = when {
                                done -> c.ok
                                active -> c.a
                                else -> c.line
                            },
                            shape = CircleShape,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    if (done) {
                        Icon(Icons.Filled.Check, contentDescription = null, tint = c.onPrimary, modifier = Modifier.size(18.dp))
                    } else {
                        Text(
                            "$number",
                            fontSize = UnionType.body,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (active) c.aInk else c.ink2,
                        )
                    }
                }
                Text(
                    label,
                    fontSize = UnionType.note,
                    fontWeight = if (active || done) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (active) c.aInk else c.ink2,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun Step1Content(
    query: String,
    results: List<UserBrief>,
    busy: Boolean,
    onQuery: (String) -> Unit,
    onBind: (String) -> Unit,
    onSolo: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    Text("找到 ta", fontFamily = UnionSerif, fontSize = UnionType.titleXL, fontWeight = FontWeight.SemiBold, color = c.ink)
    Text(
        "在下面搜索 ta 的账号，发出请求就行。不着急，先自己用也可以。",
        fontSize = UnionType.body,
        lineHeight = UnionType.line22,
        color = c.ink2,
    )

    // 搜索框
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .softCard(RoundedCornerShape(Union.radius.inner), c.paper, dark)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        if (query.isEmpty()) {
            Text("搜名字或账号", fontSize = UnionType.bodyXL, color = c.ink2)
        }
        BasicTextField(
            value = query,
            onValueChange = onQuery,
            singleLine = true,
            textStyle = TextStyle(fontSize = UnionType.bodyXL, color = c.ink),
            cursorBrush = SolidColor(c.aInk),
            modifier = Modifier.fillMaxWidth().heightIn(min = 22.dp),
        )
    }

    if (query.isNotBlank() && results.isEmpty()) {
        Text("没搜到这个账号，检查一下拼写吧。", fontSize = UnionType.note, color = c.ink2)
    }

    results.forEach { u ->
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Union.radius.inner))
                .background(c.card2)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
        ) {
            com.union.core.designsystem.UnionAvatar(
                name = u.nickname.ifBlank { u.username },
                slot = com.union.core.designsystem.MemberSlot.B,
                avatarUid = u.avatarUid,
                size = 34.dp,
            )
            Column(Modifier.weight(1f)) {
                Text(u.nickname.ifBlank { u.username }, fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium, color = c.ink)
                Text("@${u.username}", fontSize = UnionType.label, color = c.ink2)
            }
            Box(
                modifier = Modifier
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .background(c.aInk)
                    .clickable(enabled = !busy, role = Role.Button) { onBind(u.username) }
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("绑定", fontSize = UnionType.body, fontWeight = FontWeight.Medium, color = c.onPrimary)
            }
        }
    }

    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
        horizontalArrangement = Arrangement.Start,
    ) {
        Box(
            modifier = Modifier
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Union.radius.pill))
                .border(1.dp, c.lineCtl, RoundedCornerShape(Union.radius.pill))
                .clickable(role = Role.Button, onClick = onSolo)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text("先自己用", fontSize = UnionType.body, color = c.ink)
        }
    }
}

@Composable
private fun Step2Content(
    partnerName: String,
    requestedByMe: Boolean,
    uid: String,
    startDate: String,
    onStartDate: (String) -> Unit,
    busy: Boolean,
    onAccept: () -> Unit,
    onWithdraw: () -> Unit,
    onRefresh: () -> Unit,
    onSolo: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    Text(
        if (requestedByMe) "已经邀请${partnerName}了" else "${partnerName}想和你绑定",
        fontFamily = UnionSerif,
        fontSize = UnionType.titleXL,
        fontWeight = FontWeight.SemiBold,
        color = c.ink,
    )
    Text(
        if (requestedByMe) {
            "请求已发给${partnerName}。ta 接受前，你可以先正常记录，都只有你能看到。"
        } else {
            "ta 想和你绑定。你可以现在接受，也可以先看看。"
        },
        fontSize = UnionType.body,
        lineHeight = UnionType.line22,
        color = c.ink2,
    )

    if (!requestedByMe) {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x4)) {
            Text("在一起的第一天（可不填，格式 2026-12-20）", fontSize = UnionType.label, color = c.ink2)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .softCard(RoundedCornerShape(Union.radius.inner), c.paper, dark)
                    .padding(horizontal = 14.dp, vertical = 12.dp),
            ) {
                if (startDate.isEmpty()) {
                    Text("例如 2025-12-20", fontSize = UnionType.bodyXL, color = c.ink2)
                }
                BasicTextField(
                    value = startDate,
                    onValueChange = onStartDate,
                    singleLine = true,
                    textStyle = TextStyle(fontSize = UnionType.bodyXL, color = c.ink),
                    cursorBrush = SolidColor(c.aInk),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 22.dp),
                )
            }
        }
    }

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!requestedByMe && uid.isNotBlank()) {
            Box(
                modifier = Modifier
                    .heightIn(min = 46.dp)
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .background(c.aInk)
                    .clickable(enabled = !busy, role = Role.Button, onClick = onAccept)
                    .padding(horizontal = 20.dp, vertical = 11.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("接受绑定", fontSize = UnionType.body, fontWeight = FontWeight.Medium, color = c.onPrimary)
            }
        }
        Box(
            modifier = Modifier
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Union.radius.pill))
                .border(1.dp, c.lineCtl, RoundedCornerShape(Union.radius.pill))
                .clickable(role = Role.Button, onClick = onSolo)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text("先自己用", fontSize = UnionType.body, color = c.ink)
        }
    }

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
    ) {
        if (requestedByMe && uid.isNotBlank()) {
            Box(
                modifier = Modifier
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Union.radius.pill))
                    .border(1.dp, c.lineCtl, RoundedCornerShape(Union.radius.pill))
                    .clickable(enabled = !busy, role = Role.Button, onClick = onWithdraw)
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("撤回请求", fontSize = UnionType.body, color = c.ink)
            }
        }
        Box(
            modifier = Modifier
                .heightIn(min = 46.dp)
                .clip(RoundedCornerShape(Union.radius.pill))
                .border(1.dp, c.lineCtl, RoundedCornerShape(Union.radius.pill))
                .clickable(enabled = !busy, role = Role.Button, onClick = onRefresh)
                .padding(horizontal = 18.dp, vertical = 11.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text("刷新状态", fontSize = UnionType.body, fontWeight = FontWeight.Medium, color = c.ink)
        }
    }
    Text("对方接受后会自动进入下一步，无需反复手点", fontSize = UnionType.label, color = c.ink2)
}

@Composable
private fun Step3Content(
    partnerName: String,
    onWriteFirstPage: () -> Unit,
    onOpenToday: () -> Unit,
    onOpenRituals: () -> Unit,
) {
    val c = Union.colors
    Text(
        "绑定好了，和${partnerName}在一起的日子开始了",
        fontFamily = UnionSerif,
        fontSize = UnionType.titleXL,
        fontWeight = FontWeight.SemiBold,
        color = c.ink,
    )
    Text(
        "「今天」页会开始数你们在一起的日子。现在写下第一页吧，默认「情侣」可见，只有你们两个人能看到。",
        fontSize = UnionType.body,
        lineHeight = UnionType.line22,
        color = c.ink2,
    )
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(Union.radius.pill))
                .background(c.aInk)
                .clickable(role = Role.Button, onClick = onWriteFirstPage)
                .padding(horizontal = 22.dp, vertical = 12.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text("写第一页", fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium, color = c.onPrimary)
        }
        Box(
            modifier = Modifier
                .heightIn(min = 46.dp)
                .clip(RoundedCornerShape(Union.radius.pill))
                .border(1.dp, c.lineCtl, RoundedCornerShape(Union.radius.pill))
                .clickable(role = Role.Button, onClick = onOpenToday)
                .padding(horizontal = 18.dp, vertical = 11.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text("回到今天", fontSize = UnionType.body, color = c.ink)
        }
    }
    Box(
        modifier = Modifier
            .heightIn(min = 44.dp)
            .clickable(role = Role.Button, onClick = onOpenRituals)
            .padding(vertical = 10.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text("去「我们」加一个纪念日 ›", fontSize = UnionType.body, color = c.aInk)
    }
}
