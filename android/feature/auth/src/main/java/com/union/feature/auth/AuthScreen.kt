package com.union.feature.auth

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.union.core.designsystem.PaperGrain
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.softCard
import com.union.core.R as CoreR

@Composable
fun AuthScreen(onAuthed: () -> Unit, vm: AuthViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    var mode by remember { mutableStateOf("login") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var nickname by remember { mutableStateOf("") }
    var invite by remember { mutableStateOf("") }
    var showServer by remember { mutableStateOf(false) }

    LaunchedEffect(state.done) { if (state.done) onAuthed() }

    UnionTheme {
        val c = Union.colors
        val dark = isSystemInDarkTheme()
        val isRegister = mode == "register"

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(c.paper),
        ) {
            PaperGrain(Modifier.matchParentSize(), alpha = if (dark) 0.03f else 0.04f)
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .imePadding()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 24.dp, vertical = 28.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Column(
                    modifier = Modifier
                        .widthIn(max = 420.dp)
                        .fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Image(
                            painter = painterResource(CoreR.drawable.logo_mark),
                            contentDescription = "并集",
                            modifier = Modifier.size(64.dp),
                        )
                        Text(
                            "并集",
                            fontSize = UnionType.n28,
                            fontFamily = UnionSerif,
                            fontWeight = FontWeight.Bold,
                            color = c.ink,
                        )
                        Text(
                            if (isRegister) "创建账号，开启你们的私密空间" else "登录你们的私密空间",
                            fontSize = UnionType.body,
                            color = c.ink2,
                        )
                    }

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .softCard(RoundedCornerShape(Union.radius.card), c.card, dark, elevation = 6.dp)
                            .padding(horizontal = 20.dp, vertical = 20.dp),
                        verticalArrangement = Arrangement.spacedBy(UnionSpacing.x14),
                    ) {
                        // 模式分段胶囊：登录 / 注册
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(c.card2)
                                .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
                                .padding(UnionSpacing.x3),
                        ) {
                            ModeSegment(
                                label = "登录",
                                selected = !isRegister,
                                onClick = {
                                    mode = "login"
                                    vm.clearError()
                                },
                                modifier = Modifier.weight(1f),
                            )
                            ModeSegment(
                                label = "注册",
                                selected = isRegister,
                                onClick = {
                                    mode = "register"
                                    vm.clearError()
                                },
                                modifier = Modifier.weight(1f),
                            )
                        }

                        if (showServer) {
                            var url by remember(state.serverUrl) { mutableStateOf(state.serverUrl) }
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(Union.radius.md))
                                    .background(c.card2)
                                    .border(1.dp, c.line, RoundedCornerShape(Union.radius.md))
                                    .padding(UnionSpacing.x12),
                                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                            ) {
                                AuthTextField(
                                    value = url,
                                    onValueChange = { url = it },
                                    label = "服务器地址（含 /api/v1）",
                                    placeholder = "http://…/api/v1",
                                    keyboardType = KeyboardType.Uri,
                                )
                                if (url.trim().startsWith("http://", ignoreCase = true)) {
                                    Text(
                                        "当前为明文 HTTP，内容在传输中不加密",
                                        fontSize = UnionType.label,
                                        color = c.ink2,
                                    )
                                }
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 44.dp)
                                        .clip(RoundedCornerShape(Union.radius.pill))
                                        .background(c.aInk)
                                        .clickable { vm.setServerUrl(url) },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text("保存并检测", fontSize = UnionType.body, fontWeight = FontWeight.SemiBold, color = c.onPrimary)
                                }
                            }
                        }

                        AuthTextField(
                            value = username,
                            onValueChange = { username = it },
                            label = "账号",
                            placeholder = "输入账号",
                        )
                        AuthTextField(
                            value = password,
                            onValueChange = { password = it },
                            label = "密码",
                            placeholder = if (isRegister) "至少 8 位" else "输入密码",
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardType = KeyboardType.Password,
                        )

                        if (isRegister) {
                            AuthTextField(
                                value = nickname,
                                onValueChange = { nickname = it },
                                label = "昵称（可留空）",
                                placeholder = "对方怎么称呼你",
                            )
                            if (state.status?.invitesRequired == true) {
                                AuthTextField(
                                    value = invite,
                                    onValueChange = { invite = it },
                                    label = "邀请码",
                                    placeholder = "输入邀请码",
                                )
                            }
                        }

                        state.error?.let { err ->
                            Text(err, fontSize = UnionType.note, color = c.danger, lineHeight = UnionType.line18)
                        }

                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(if (state.loading) c.primaryDisabled else c.aInk)
                                .clickable(enabled = !state.loading, role = Role.Button) {
                                    vm.clearError()
                                    if (isRegister) {
                                        vm.register(username, password, nickname, invite)
                                    } else {
                                        vm.login(username, password)
                                    }
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (state.loading) {
                                CircularProgressIndicator(Modifier.size(18.dp), color = c.onPrimary, strokeWidth = 2.dp)
                            } else {
                                Text(
                                    if (isRegister) "注册" else "登录",
                                    fontSize = UnionType.bodyXL,
                                    fontWeight = FontWeight.SemiBold,
                                    color = c.onPrimary,
                                )
                            }
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        Box(
                            modifier = Modifier
                                .heightIn(min = 44.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .clickable { showServer = !showServer }
                                .padding(horizontal = 14.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                if (showServer) "收起服务器设置" else "服务器设置",
                                fontSize = UnionType.label,
                                color = c.ink2,
                            )
                        }
                    }

                    state.status?.let { st ->
                        Text(
                            "${st.siteName} · ${if (st.invitesRequired) "邀请码注册" else "开放注册"}",
                            fontSize = UnionType.label,
                            color = c.ink2,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ModeSegment(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Union.colors
    Box(
        modifier = modifier
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(Union.radius.pill))
            .background(if (selected) c.card else Color.Transparent)
            .clickable(role = Role.Tab, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = UnionType.body,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            color = if (selected) c.ink else c.ink2,
        )
    }
}

@Composable
private fun AuthTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    placeholder: String,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardType: KeyboardType = KeyboardType.Text,
) {
    com.union.core.designsystem.UnionTextField(
        value = value,
        onValueChange = onValueChange,
        label = label,
        placeholder = placeholder,
        visualTransformation = visualTransformation,
        keyboardType = keyboardType,
        modifier = Modifier.fillMaxWidth(),
    )
}
