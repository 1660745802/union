package com.union.feature.me

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.union.core.data.DefaultVisibilityPolicy
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.formatCoupleStart
import com.union.core.designsystem.softCard
import com.union.core.designsystem.Union
import com.union.core.data.UpdateState
import com.union.core.designsystem.UnionButtonStyle
import com.union.core.designsystem.UnionButton
import com.union.core.designsystem.UnionTextField
import com.union.core.designsystem.UnionCard
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.layout
import com.union.core.designsystem.timeAgo
import com.union.core.network.ExportCooldown
import com.union.core.network.ExportState
import com.union.core.network.dto.InviteCode
import kotlinx.coroutines.delay
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Date
import java.util.Locale

@Composable
fun MeScreen(
    onSignedOut: () -> Unit,
    onOpenConnections: () -> Unit = {},
    onBack: (() -> Unit)? = null,
    vm: MeViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val update by vm.update.collectAsStateWithLifecycle()
    LaunchedEffect(state.signedOut) { if (state.signedOut) onSignedOut() }
    val ctx = LocalContext.current
    val avatarLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia(),
    ) { uri -> if (uri != null) vm.pickAvatar(uri) }
    val exportLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("application/zip"),
    ) { uri ->
        if (uri != null) {
            val name = vm.resolveDisplayName(ctx.contentResolver, uri)
            vm.exportData(
                uriString = uri.toString(),
                displayName = name,
                openOutput = { ctx.contentResolver.openOutputStream(uri, "wt") ?: ctx.contentResolver.openOutputStream(uri) },
            )
        }
    }

    val clipboard = LocalClipboardManager.current
    LaunchedEffect(state.invitePendingCopy) {
        val code = state.invitePendingCopy ?: return@LaunchedEffect
        val ok = runCatching { clipboard.setText(AnnotatedString(code)) }.isSuccess
        vm.showInviteNotice(if (ok) "新的邀请已生成，已复制，发给朋友吧" else "长按邀请码复制就好")
        vm.consumeInviteCopy()
    }
    LaunchedEffect(state.inviteNotice) {
        if (state.inviteNotice != null) {
            delay(2400)
            vm.clearInviteNotice()
        }
    }

    UnionTheme {
        val layout = Union.layout
        val hPad = layout.horizontalPadding
        val maxW = layout.readingMaxWidth
        Box(
            Modifier.fillMaxSize().background(Union.colors.paper),
            contentAlignment = Alignment.TopCenter,
        ) {
        LazyColumn(
            contentPadding = PaddingValues(start = hPad, end = hPad, top = 4.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
            modifier = Modifier
                .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                .fillMaxSize(),
        ) {
            item {
                val avatar: @Composable () -> Unit = {
                    state.me?.let { me ->
                        com.union.core.designsystem.AccountAvatarButton(
                            name = me.nickname.ifBlank { me.username },
                            slot = com.union.core.designsystem.MemberRoles.slotFor(me.uid, me.username),
                            avatarUid = me.avatarUid,
                            onClick = {
                                avatarLauncher.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                                )
                            },
                            selected = true,
                        )
                    }
                }
                val sub = state.me?.let { "@${it.username}" }
                if (onBack != null) {
                    com.union.core.designsystem.UnionBackHeader(title = "我", subtitle = sub, onBack = onBack, avatar = avatar)
                } else {
                    com.union.core.designsystem.UnionPageHeader(title = "我", subtitle = sub, avatar = avatar)
                }
            }
            if (update !is UpdateState.None) {
                item { UpdateCard(update, onUpdate = vm::startUpdate, onInstall = vm::installUpdate) }
            }
            item {
                UnionCard {
                    androidx.compose.foundation.layout.Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 44.dp)
                            .clickable(onClick = onOpenConnections),
                        verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("绑定与屏蔽", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold, color = Union.colors.ink, maxLines = 1)
                        Spacer(Modifier.width(12.dp))
                        // 大字号下说明文字收成一行省略，不把标题挤成竖排
                        Text(
                            "绑定情侣、查看屏蔽的人 ›",
                            color = Union.colors.ink2,
                            fontSize = UnionType.note,
                            maxLines = 1,
                            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                            textAlign = androidx.compose.ui.text.style.TextAlign.End,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }

            item {
                UnionCard {
                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                        Text("资料", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold, color = Union.colors.ink)
                        UnionTextField(
                            value = state.nickname, onValueChange = vm::setNickname,
                            label = "昵称", modifier = Modifier.fillMaxWidth(),
                        )
                        UnionTextField(
                            value = state.bio, onValueChange = vm::setBio,
                            label = "一句话简介", singleLine = false, minLines = 2, modifier = Modifier.fillMaxWidth(),
                        )
                        UnionButton(
                            if (state.avatarBusy) "上传中…" else "换头像",
                            onClick = {
                                avatarLauncher.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                                )
                            },
                            style = UnionButtonStyle.Outline,
                            enabled = !state.avatarBusy,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        UnionButton(
                            "保存", onClick = vm::saveProfile,
                            style = if (update is UpdateState.None) UnionButtonStyle.Primary else UnionButtonStyle.Outline,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }

            item {
                DefaultVisibilityCard(
                    storedVisibility = state.defaultVisibility,
                    bound = state.bound,
                    onSelect = vm::setDefaultVisibility,
                )
            }

            if (state.invitesVisible) {
                item {
                    InviteCard(
                        items = state.invites,
                        limit = state.invitesLimit,
                        openCount = state.invitesOpenCount,
                        loading = state.invitesLoading,
                        error = state.invitesError,
                        days = state.inviteDays,
                        busy = state.inviteBusy,
                        onDays = vm::setInviteDays,
                        onCreate = vm::createInvite,
                        onCopy = { code ->
                            val ok = runCatching { clipboard.setText(AnnotatedString(code)) }.isSuccess
                            vm.showInviteNotice(if (ok) "已复制，发给朋友吧" else "长按邀请码复制就好")
                        },
                        onDelete = vm::deleteInvite,
                        onRetry = vm::refreshInvites,
                    )
                }
            }

            state.notify?.let { n ->
                item { NotifyCard(n, vm) }
            }

            item {
                ExportDataCard(
                    exportState = state.exportState,
                    lastExportAtMs = state.lastExportAtMs,
                    canRetryTarget = state.pendingExportUri != null,
                    onStartExport = {
                        val stamp = SimpleDateFormat("yyyyMMdd", Locale.US).format(Date())
                        exportLauncher.launch("union-export-$stamp.zip")
                    },
                    onRetry = {
                        val saved = state.pendingExportUri
                        if (saved != null) {
                            val uri = android.net.Uri.parse(saved)
                            val name = state.pendingExportName.ifBlank { "union-export.zip" }
                            vm.exportData(
                                uriString = saved,
                                displayName = name,
                                openOutput = { ctx.contentResolver.openOutputStream(uri, "wt") ?: ctx.contentResolver.openOutputStream(uri) },
                            )
                        } else {
                            val stamp = SimpleDateFormat("yyyyMMdd", Locale.US).format(Date())
                            exportLauncher.launch("union-export-$stamp.zip")
                        }
                    },
                    onDismissStatus = vm::clearExportState,
                )
            }

            item {
                UnionCard {
                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                        Text("改密码", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold, color = Union.colors.ink)
                        UnionTextField(
                            value = state.currentPassword, onValueChange = vm::setCurrentPassword,
                            label = "当前密码",
                            visualTransformation = PasswordVisualTransformation(),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        UnionTextField(
                            value = state.newPassword, onValueChange = vm::setNewPassword,
                            label = "新密码（至少 8 位）",
                            visualTransformation = PasswordVisualTransformation(),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        UnionButton("修改密码", onClick = vm::changePassword, modifier = Modifier.fillMaxWidth())
                    }
                }
            }

            item {
                Text("回收站", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold, color = Union.colors.ink)
            }

            if (state.trash.isEmpty()) {
                item { MutedText("回收站是空的。删除的条目会先放到这里，可恢复。") }
            }

            items(state.trash, key = { it.uid }) { e ->
                var confirmPurge by remember(e.uid) { mutableStateOf(false) }
                UnionCard {
                    Row {
                        Column(Modifier.weight(1f)) {
                            Text(e.title ?: e.content?.take(40).orEmpty(), fontWeight = FontWeight.SemiBold)
                            MutedText(timeAgo(e.occurredAt))
                        }
                        TextButton(onClick = { vm.restore(e.uid) }) { Text("恢复") }
                        TextButton(onClick = { confirmPurge = true }) { Text("彻底删除") }
                    }
                }
                if (confirmPurge) {
                    com.union.core.designsystem.UnionAlertDialog(
                        title = "彻底删除这一页？",
                        onDismissRequest = { confirmPurge = false },
                        confirmLabel = "彻底删除",
                        onConfirm = {
                            confirmPurge = false
                            vm.purge(e.uid)
                        },
                        danger = true,
                    ) {
                        MutedText("删除后无法恢复，关联照片也会一并移除。")
                    }
                }
            }

            item {
                var advancedOpen by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
                UnionCard {
                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 44.dp)
                                .clickable(role = androidx.compose.ui.semantics.Role.Button) { advancedOpen = !advancedOpen },
                            verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text("高级", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold, color = Union.colors.ink)
                            MutedText(if (advancedOpen) "收起 ▴" else "服务器地址 ▾")
                        }
                        if (advancedOpen) {
                            var url by remember(state.serverUrl) { mutableStateOf(state.serverUrl) }
                            UnionTextField(
                                value = url, onValueChange = { url = it },
                                label = "服务器地址（含 /api/v1）", modifier = Modifier.fillMaxWidth(),
                            )
                            UnionButton("保存地址", onClick = { vm.setServerUrl(url) }, modifier = Modifier.fillMaxWidth())
                        }
                    }
                }
            }

            item {
                UnionCard {
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 44.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x2)) {
                            Text("版本", fontFamily = com.union.core.designsystem.UnionSerif, fontSize = UnionType.title3, fontWeight = FontWeight.SemiBold, color = Union.colors.ink)
                            MutedText("当前版本 ${vm.appVersionName.ifBlank { "未知" }}")
                        }
                        UnionButton(
                            if (state.checkingUpdate) "检查中…" else "检查更新",
                            onClick = vm::checkUpdate,
                            enabled = !state.checkingUpdate,
                            style = UnionButtonStyle.Outline,
                            compact = true,
                        )
                    }
                }
            }

            state.message?.let { item { Text(it, color = MaterialTheme.colorScheme.primary) } }
            state.error?.let { item { Text(it, color = MaterialTheme.colorScheme.error) } }

            item { Spacer(Modifier.height(12.dp)) }
            item {
                var confirmLogout by remember { mutableStateOf(false) }
                UnionButton("退出登录", onClick = { confirmLogout = true }, style = UnionButtonStyle.Danger, modifier = Modifier.fillMaxWidth())
                if (confirmLogout) {
                    com.union.core.designsystem.UnionAlertDialog(
                        title = "退出登录？",
                        onDismissRequest = { confirmLogout = false },
                        confirmLabel = "退出",
                        onConfirm = {
                            confirmLogout = false
                            vm.logout()
                        },
                        danger = true,
                    ) {
                        MutedText("退出后会清掉本机缓存，下次需要重新登录。")
                    }
                }
            }
            item { Spacer(Modifier.height(20.dp)) }
        }
            state.inviteNotice?.let { notice ->
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = 36.dp, start = 24.dp, end = 24.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(Union.colors.ink)
                        .padding(horizontal = 18.dp, vertical = 12.dp),
                ) {
                    Text(notice, fontSize = UnionType.body, color = Union.colors.paper)
                }
            }
        }
    }
}


/** M2 数据导出卡片：系统 SAF 选位置保存 zip、自绘进度条、失败重试与 10 分钟冷却置灰。 */
@Composable
private fun ExportDataCard(
    exportState: ExportState,
    lastExportAtMs: Long,
    canRetryTarget: Boolean,
    onStartExport: () -> Unit,
    onRetry: () -> Unit,
    onDismissStatus: () -> Unit,
) {
    val c = Union.colors
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }

    LaunchedEffect(lastExportAtMs) {
        nowMs = System.currentTimeMillis()
        while (ExportCooldown.isInCooldown(lastExportAtMs, nowMs)) {
            delay(15_000L)
            nowMs = System.currentTimeMillis()
        }
    }

    val cooldownLabel = ExportCooldown.formatCooldownLabel(lastExportAtMs, nowMs)
    val inCooldown = cooldownLabel != null

    UnionCard {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12)) {
            Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x3)) {
                Text(
                    "导出我的数据",
                    fontFamily = UnionSerif,
                    fontSize = UnionType.title1,
                    fontWeight = FontWeight.SemiBold,
                    color = c.ink,
                )
                Text(
                    "打包保存你写过的全部一页、评论与附件为 zip，不含他人内容。每 10 分钟可导出一次。",
                    fontSize = UnionType.note,
                    lineHeight = UnionType.line18,
                    color = c.ink2,
                )
            }

            when (exportState) {
                ExportState.Idle -> {
                    if (inCooldown) {
                        ExportPillButton(
                            label = cooldownLabel,
                            emphasized = false,
                            enabled = false,
                            onClick = {},
                        )
                    } else {
                        ExportPillButton(
                            label = "导出为 zip",
                            emphasized = false,
                            enabled = true,
                            onClick = onStartExport,
                        )
                    }
                }

                is ExportState.Running -> {
                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("正在打包导出…", fontSize = UnionType.body, color = Union.colors.ink)
                            Text(
                                formatExportProgress(exportState.bytesWritten, exportState.totalBytes),
                                fontSize = UnionType.label,
                                color = c.ink2,
                            )
                        }
                        ExportProgressTrack(exportState.fraction)
                    }
                }

                is ExportState.Success -> {
                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Check,
                                contentDescription = null,
                                tint = c.ink2,
                                modifier = Modifier.size(16.dp),
                            )
                            Text(
                                "已保存 ${exportState.filename}（${formatByteSize(exportState.bytesWritten)}）",
                                fontSize = UnionType.body,
                                color = c.ink2,
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                            ExportPillButton(
                                label = cooldownLabel ?: "再次导出",
                                emphasized = false,
                                enabled = !inCooldown,
                                onClick = onStartExport,
                            )
                            ExportPillButton(
                                label = "知道了",
                                emphasized = false,
                                enabled = true,
                                onClick = onDismissStatus,
                            )
                        }
                    }
                }

                is ExportState.Failed -> {
                    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
                        Text(
                            exportState.reason,
                            fontSize = UnionType.note,
                            lineHeight = UnionType.line18,
                            color = c.danger,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                            if (inCooldown) {
                                ExportPillButton(
                                    label = cooldownLabel,
                                    emphasized = false,
                                    enabled = false,
                                    onClick = {},
                                )
                            } else if (!exportState.isRateLimited) {
                                ExportPillButton(
                                    label = if (canRetryTarget) "重试" else "重新导出",
                                    emphasized = true,
                                    enabled = true,
                                    onClick = onRetry,
                                )
                            } else {
                                ExportPillButton(
                                    label = "重新导出",
                                    emphasized = true,
                                    enabled = true,
                                    onClick = onStartExport,
                                )
                            }
                            ExportPillButton(
                                label = "关闭提示",
                                emphasized = false,
                                enabled = true,
                                onClick = onDismissStatus,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ExportProgressTrack(fraction: Float?) {
    val c = Union.colors
    val shape = RoundedCornerShape(Union.radius.pill)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(8.dp)
            .clip(shape)
            .background(c.sunken),
    ) {
        val widthFraction = (fraction ?: 0.35f).coerceIn(0.08f, 1f)
        Box(
            modifier = Modifier
                .fillMaxWidth(widthFraction)
                .height(8.dp)
                .clip(shape)
                .background(c.a),
        )
    }
}

@Composable
private fun ExportPillButton(
    label: String,
    emphasized: Boolean,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val c = Union.colors
    val shape = RoundedCornerShape(Union.radius.pill)
    val active = emphasized && enabled
    Box(
        modifier = Modifier
            .graphicsLayer { alpha = if (enabled) 1f else 0.45f }
            .heightIn(min = 44.dp)
            .clip(shape)
            .then(
                if (active) {
                    Modifier.background(c.aInk)
                } else {
                    Modifier.border(1.dp, c.lineCtl, shape)
                },
            )
            .then(if (enabled) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = 18.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = UnionType.body,
            fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
            color = if (active) c.card else if (enabled) c.ink else c.ink2,
        )
    }
}

private fun formatByteSize(bytes: Long): String = when {
    bytes >= 1024L * 1024L -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    bytes >= 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
    else -> "$bytes B"
}

private fun formatExportProgress(written: Long, total: Long): String =
    if (total > 0L) "${formatByteSize(written)} / ${formatByteSize(total)}"
    else "已导出 ${formatByteSize(written)}"

/** P-C6 通知：只有三类，全部可关；推送内容不含正文。 */
@Composable
private fun NotifyCard(n: com.union.core.network.dto.NotifySettings, vm: MeViewModel) {
    val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
    val c = Union.colors
    UnionCard {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
            Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x2)) {
                Text(
                    "通知",
                    fontFamily = UnionSerif,
                    fontSize = UnionType.title1,
                    fontWeight = FontWeight.SemiBold,
                    color = c.ink,
                )
                Text(
                    "只推这三类，全部可关，推送内容不含正文。",
                    fontSize = UnionType.note,
                    color = c.ink2,
                )
            }
            if (!n.available) {
                MutedText("推送还没开通，开通后开关会自动生效")
            }
            NotifyRow("ta 发来新内容", "情侣可见的新条目、安排的新增和修改", n.partner) { vm.setNotify("partner", it) }
            NotifyRow("纪念日临近", "提前 7 天、1 天和当天，早上 9 点后", n.event) { vm.setNotify("event", it) }
            NotifyRow("胶囊到期", "到了约定的日子", n.capsule) { vm.setNotify("capsule", it) }
            MutedText("想在夜里安静一点，可以在 ntfy App 里设免打扰。")
            Text(
                "不会有营销推送，不会提醒你「多久没理 ta」",
                fontSize = UnionType.note,
                color = c.ink2,
            )
            if (n.available) {
                val sub = "${n.ntfyUrl}/${n.topic}"
                Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6)) {
                    Text(
                        "用 ntfy App 订阅这个地址即可收到推送（地址就是凭据，别发给别人）：",
                        fontSize = UnionType.label,
                        color = c.ink2,
                    )
                    Text(sub, fontSize = UnionType.label, color = Union.colors.ink)
                    androidx.compose.foundation.layout.Row(
                        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                    ) {
                        NotifyActionPill("复制地址") {
                            clipboard.setText(androidx.compose.ui.text.AnnotatedString(sub))
                        }
                        NotifyActionPill("发一条测试", onClick = vm::testNotify)
                        NotifyActionPill("换一个地址", onClick = vm::rotateTopic)
                    }
                }
            }
        }
    }
}

@Composable
private fun NotifyActionPill(label: String, onClick: () -> Unit) {
    val c = Union.colors
    Box(
        modifier = Modifier
            .heightIn(min = 44.dp)
            .clip(androidx.compose.foundation.shape.RoundedCornerShape(Union.radius.pill))
            .border(
                1.dp,
                c.lineCtl,
                androidx.compose.foundation.shape.RoundedCornerShape(Union.radius.pill),
            )
            .clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        contentAlignment = androidx.compose.ui.Alignment.Center,
    ) {
        Text(label, fontSize = UnionType.note, color = Union.colors.ink)
    }
}

/** 默认可见性：自绘胶囊单选，未绑定时有效值回落仅自己可见。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DefaultVisibilityCard(
    storedVisibility: String,
    bound: Boolean,
    onSelect: (String) -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val effective = DefaultVisibilityPolicy.effective(storedVisibility, bound)
    val unboundNote = DefaultVisibilityPolicy.unboundNote(storedVisibility, bound)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .softCard(RoundedCornerShape(Union.radius.card), c.card, dark)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x3)) {
            Text("默认谁能看到", fontSize = UnionType.bodyXL, fontWeight = FontWeight.SemiBold, color = Union.colors.ink)
            Text(
                if (bound) "新写一页时，默认谁能看到。" else "新写一页时，默认谁能看到。绑定后才能选「情侣」。",
                fontSize = UnionType.label,
                color = c.ink2,
            )
        }
        val options = if (bound) {
            listOf(
                "couple" to "情侣",
                "private" to "私密",
                "public" to "公开",
            )
        } else {
            // 未绑定时不出现「情侣」
            listOf(
                "private" to "只有自己",
                "public" to "公开",
            )
        }
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
        ) {
            options.forEach { (key, label) ->
                val selected = effective == key
                Box(
                    modifier = Modifier
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(if (selected) c.aSoft else c.card2)
                        .border(
                            width = 1.dp,
                            color = if (selected) c.a else c.line,
                            shape = RoundedCornerShape(Union.radius.pill),
                        )
                        .clickable(role = Role.RadioButton) { onSelect(key) }
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        label,
                        fontSize = UnionType.note,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (selected) c.aInk else c.ink2,
                    )
                }
            }
        }
        if (unboundNote != null) {
            Text(
                unboundNote,
                fontSize = UnionType.label,
                color = c.ink2,
            )
        }
    }
}

@Composable
private fun NotifyRow(title: String, hint: String, on: Boolean, onChange: (Boolean) -> Unit) {
    val c = Union.colors
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val motion = remember {
        android.provider.Settings.Global.getFloat(ctx.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
    }
    val thumbOffset by androidx.compose.animation.core.animateDpAsState(
        targetValue = if (on) 22.dp else 3.dp,
        animationSpec = androidx.compose.animation.core.tween(if (motion) 160 else 0),
        label = "notify-thumb",
    )
    androidx.compose.foundation.layout.Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clip(androidx.compose.foundation.shape.RoundedCornerShape(Union.radius.inner))
            .toggleable(value = on, role = androidx.compose.ui.semantics.Role.Switch, onValueChange = { onChange(it) })
            .padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium, color = Union.colors.ink)
            Text(hint, fontSize = UnionType.label, color = c.ink2)
        }
        // 自绘开关：48x28 轨道 + 22dp 圆钮，纸/墨/印章橘配色
        Box(
            modifier = Modifier
                .size(48.dp, 28.dp)
                .clip(androidx.compose.foundation.shape.RoundedCornerShape(Union.radius.pill))
                .background(if (on) c.aInk else c.sunken)
                .border(
                    1.dp,
                    if (on) c.aInk else c.lineCtl,
                    androidx.compose.foundation.shape.RoundedCornerShape(Union.radius.pill),
                ),
        ) {
            Box(
                modifier = Modifier
                    .offset(x = thumbOffset, y = 3.dp)
                    .size(22.dp)
                    .clip(androidx.compose.foundation.shape.CircleShape)
                    .background(if (dark) c.ink else c.card),
            )
        }
    }
}


/** 有新版本时出现在「我」页顶部；今天页不弹窗，也从不强制。 */
@Composable
private fun UpdateCard(state: UpdateState, onUpdate: () -> Unit, onInstall: () -> Unit) {
    val c = Union.colors
    UnionCard {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
            when (state) {
                is UpdateState.None -> Unit
                is UpdateState.Available -> {
                    Text("有新版本 ${state.release.versionName}", style = MaterialTheme.typography.titleMedium, color = Union.colors.ink)
                    state.release.notes?.trim()?.takeIf { it.isNotEmpty() }?.let {
                        Text(it, fontSize = UnionType.body, lineHeight = UnionType.line20, color = c.ink2, maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    }
                    UnionButton("更新", onClick = onUpdate, style = UnionButtonStyle.Primary, modifier = Modifier.fillMaxWidth())
                }
                is UpdateState.Downloading -> {
                    Text("正在下载 ${state.release.versionName}", style = MaterialTheme.typography.titleMedium, color = Union.colors.ink)
                    val total = state.total.takeIf { it > 0 } ?: state.release.size
                    val frac = if (total > 0) (state.downloaded.toFloat() / total).coerceIn(0f, 1f) else 0f
                    Box(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(Union.radius.pill)).background(c.sunken)) {
                        Box(Modifier.fillMaxWidth(frac).height(8.dp).clip(RoundedCornerShape(Union.radius.pill)).background(c.aInk))
                    }
                    Text(
                        if (total > 0) "${mb(state.downloaded)} / ${mb(total)} MB" else "${mb(state.downloaded)} MB",
                        fontSize = UnionType.note, color = c.ink2,
                    )
                    state.notice?.let { Text(it, fontSize = UnionType.note, color = c.ink2) }
                }
                is UpdateState.Ready -> {
                    Text("新版本 ${state.release.versionName} 已下载好", style = MaterialTheme.typography.titleMedium, color = Union.colors.ink)
                    UnionButton("安装", onClick = onInstall, style = UnionButtonStyle.Primary, modifier = Modifier.fillMaxWidth())
                }
                is UpdateState.NeedInstallPermission -> {
                    Text("需要允许并集安装更新", style = MaterialTheme.typography.titleMedium, color = Union.colors.ink)
                    Text("在系统设置里打开「允许来自此来源」，回来后会自动继续。", fontSize = UnionType.body, lineHeight = UnionType.line20, color = c.ink2)
                    UnionButton("去允许", onClick = onInstall, style = UnionButtonStyle.Primary, modifier = Modifier.fillMaxWidth())
                }
                is UpdateState.Failed -> {
                    Text(state.message, style = MaterialTheme.typography.titleMedium, color = Union.colors.ink)
                    UnionButton("再试一次", onClick = onUpdate, style = UnionButtonStyle.Primary, modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
}

private fun mb(bytes: Long): String = String.format(java.util.Locale.US, "%.1f", bytes / 1048576.0)

/** 邀请朋友（对齐 Web InviteCard）：只显示邀请本身与状态，不显示谁用了。 */
@Composable
private fun InviteCard(
    items: List<InviteCode>,
    limit: Int,
    openCount: Int,
    loading: Boolean,
    error: String?,
    days: Int,
    busy: Boolean,
    onDays: (Int) -> Unit,
    onCreate: () -> Unit,
    onCopy: (String) -> Unit,
    onDelete: (Long) -> Unit,
    onRetry: () -> Unit,
) {
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val full = openCount >= limit
    val options = listOf(1 to "1 天", 7 to "7 天", 30 to "30 天")
    val shown = items.take(10)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .softCard(RoundedCornerShape(Union.radius.card), c.card, dark)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x3)) {
            Text("邀请朋友", fontSize = UnionType.bodyXL, fontWeight = FontWeight.SemiBold, color = Union.colors.ink)
            Text(
                "想让谁一起来，生成一个邀请，把邀请码发给 ta。每个邀请只能用一次。",
                fontSize = UnionType.label,
                lineHeight = UnionType.line18,
                color = c.ink2,
            )
        }
        if (error != null) {
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
            ) {
                Text(error, fontSize = UnionType.note, color = c.ink2, modifier = Modifier.weight(1f))
                Box(
                    modifier = Modifier
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .clickable(role = Role.Button, onClick = onRetry)
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("重试", fontSize = UnionType.note, fontWeight = FontWeight.SemiBold, color = c.aInk)
                }
            }
        } else {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
            ) {
                options.forEach { (v, label) ->
                    val selected = days == v
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .background(if (selected) c.aSoft else c.card2)
                            .border(
                                width = 1.dp,
                                color = if (selected) c.a else c.line,
                                shape = RoundedCornerShape(Union.radius.pill),
                            )
                            .clickable(role = Role.RadioButton) { onDays(v) }
                            .padding(horizontal = 8.dp, vertical = 10.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            label,
                            fontSize = UnionType.note,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (selected) c.aInk else c.ink2,
                        )
                    }
                }
            }
            UnionButton(
                label = if (busy) "生成中…" else "生成邀请",
                onClick = onCreate,
                enabled = !busy && !full && !loading,
                modifier = Modifier.fillMaxWidth(),
            )
            if (full) {
                Text(
                    "手里已经有 $limit 个还没用的了，先用掉或删掉一个吧。",
                    fontSize = UnionType.label,
                    color = c.ink2,
                )
            }
            if (shown.isNotEmpty()) {
                Column {
                    shown.forEach { item ->
                        InviteRow(item = item, onCopy = onCopy, onDelete = onDelete)
                    }
                }
            } else if (!loading) {
                Text("还没有邀请。", fontSize = UnionType.note, color = c.ink2)
            }
        }
    }
}

@Composable
private fun InviteRow(item: InviteCode, onCopy: (String) -> Unit, onDelete: (Long) -> Unit) {
    val c = Union.colors
    val open = item.status == "open"
    Column {
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
        Row(
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x2)) {
                Text(
                    item.code,
                    fontFamily = FontFamily.Monospace,
                    fontSize = UnionType.title3,
                    letterSpacing = 0.08.em,
                    fontWeight = FontWeight.Medium,
                    color = if (open) c.ink else c.ink2,
                    textDecoration = if (open) null else TextDecoration.LineThrough,
                )
                Text(inviteStatusText(item), fontSize = UnionType.label, color = c.ink2)
            }
            if (open) {
                ExportPillButton(label = "复制", emphasized = false, onClick = { onCopy(item.code) })
                ExportPillButton(label = "删除", emphasized = false, onClick = { onDelete(item.id) })
            }
        }
    }
}

internal fun inviteStatusText(
    item: InviteCode,
    today: LocalDate = LocalDate.now(),
    zone: ZoneId = ZoneId.systemDefault(),
): String = when (item.status) {
    "used" -> "已经有人用了"
    "expired" -> "过期了"
    else -> item.expiresAt?.let { sec ->
        val day = Instant.ofEpochSecond(sec).atZone(zone).toLocalDate().toString()
        "${formatCoupleStart(day, today)} 前有效"
    } ?: "一直有效"
}
