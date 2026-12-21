package com.union.feature.timeline

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.outlined.AddPhotoAlternate
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.HourglassEmpty
import androidx.compose.material.icons.outlined.HourglassFull
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.union.core.data.ComposerDraft
import com.union.core.data.OFFLINE_IMAGE_NOTE
import com.union.core.data.isOfflineImageNote
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.MemberSlot
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.VisibilityIcon
import com.union.core.designsystem.VisibilityLevel
import kotlinx.coroutines.delay
import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/** 时空胶囊快捷时间（默认一个月后 09:00）。 */
private val CAPSULE_QUICK_OPTIONS = listOf(1 to "明天", 30 to "一个月后", 365 to "一年后")

/** 起笔提示（≤10 字，无省略号与冒号）；只在正文为空时出现，一行可横滑。 */
private val STARTER_PROMPTS = listOf("最想留住的瞬间", "一句悄悄话", "此刻的光与声")

private val MOODS = listOf("😊", "🥰", "😌", "😴", "😢", "😤", "🤒", "🎉")

private val VISIBILITY_ORDER = listOf(VisibilityLevel.Couple, VisibilityLevel.Private, VisibilityLevel.Public)

private enum class Panel { None, Mood, Place, Capsule, Visibility }

private fun formatUnlockDate(days: Int): String =
    LocalDate.now().plusDays(days.toLong()).format(DateTimeFormatter.ofPattern("M月d日"))

private val TAG_AT_CURSOR = Regex("(^|\\s)#([^\\s#,，。！？!?;；:：]*)$")

/**
 * 写作页（参考 flomo / Memos / Day One）：
 * - 手机：全屏页，顶栏「关闭」+「记下」；平板：由外层居中卡片承载（≤640dp，约 70% 屏高）。
 * - 正文占满剩余高度，17sp 衬线 1.6 倍行距；空时显示占位与一行起笔提示，开始输入后隐藏。
 * - 工具栏贴键盘：照片、#标签（补全已有标签）、心情、地点、时空胶囊；右侧可见性小胶囊点开底部菜单。
 * - 每次改动自动存草稿；关闭直接保存，不再询问。
 */
@Composable
internal fun ComposerSheet(
    draft: ComposerDraft,
    bound: Boolean,
    posting: Boolean,
    hint: String?,
    knownTags: List<String>,
    starterPrompts: List<String> = emptyList(),
    allowed: (String) -> Boolean,
    onChange: ((ComposerDraft) -> ComposerDraft) -> Unit,
    onCapsule: (Boolean) -> Unit,
    onPickImages: (List<Uri>) -> Unit,
    onRetryImage: (String) -> Unit,
    onRemoveImage: (String) -> Unit,
    onOpenBind: () -> Unit,
    onSend: () -> Unit,
    onDismiss: () -> Unit,
    fullScreen: Boolean = true,
) {
    val c = Union.colors
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(9)) { uris ->
        if (uris.isNotEmpty()) onPickImages(uris)
    }
    val focusRequester = remember { FocusRequester() }
    var tfv by remember { mutableStateOf(TextFieldValue(draft.content, TextRange(draft.content.length))) }
    if (tfv.text != draft.content) tfv = TextFieldValue(draft.content, TextRange(draft.content.length))
    var panel by remember { mutableStateOf(Panel.None) }
    var confirmWide by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        delay(180)
        runCatching { focusRequester.requestFocus() }
    }

    val visKey = draft.visibility ?: if (bound) "couple" else "private"
    val visLevel = VisibilityLevel.fromKey(visKey)
    val accent = if (MemberRoles.slotFor(null) == MemberSlot.A) c.a else c.b
    val canSend = !posting && !draft.isEmpty && draft.images.none { it.uploading }
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    val disabledBg = if (dark) c.sunken else Color(0xFFE5DED0)

    // #标签补全：光标前紧挨着「#xxx」时，列出已有标签里匹配的
    val cursor = tfv.selection.start.coerceIn(0, tfv.text.length)
    val tagMatch = TAG_AT_CURSOR.find(tfv.text.substring(0, cursor))
    val tagPrefix = tagMatch?.groupValues?.get(2)
    val suggestions = if (tagPrefix == null) emptyList() else
        knownTags.filter { it.startsWith(tagPrefix, ignoreCase = true) && !it.equals(tagPrefix, ignoreCase = true) }.take(8)

    fun setText(next: TextFieldValue) {
        tfv = next
        if (next.text != draft.content) onChange { it.copy(content = next.text) }
    }

    fun insertAtCursor(text: String) {
        val sel = tfv.selection
        val before = tfv.text.substring(0, sel.min)
        val after = tfv.text.substring(sel.max)
        setText(TextFieldValue(before + text + after, TextRange(before.length + text.length)))
        runCatching { focusRequester.requestFocus() }
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(c.paper)
            .then(if (fullScreen) Modifier.statusBarsPadding().imePadding().navigationBarsPadding() else Modifier),
    ) {
        Column(Modifier.fillMaxSize()) {
            // 顶栏：关闭 · 记下
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 44.dp)) {
                    Text("关闭", color = c.ink2, fontSize = UnionType.bodyXL)
                }
                Spacer(Modifier.weight(1f))
                Box(
                    Modifier
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .background(if (canSend) c.aInk else disabledBg)
                        .clickable(enabled = canSend, role = Role.Button, onClick = onSend)
                        .padding(horizontal = 24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        when {
                            draft.capsule && posting -> "封存中…"
                            draft.capsule -> "封存"
                            posting -> "发布中…"
                            else -> "发布"
                        },
                        fontSize = UnionType.bodyXL,
                        fontWeight = FontWeight.SemiBold,
                        color = if (canSend) c.onPrimary else c.ink2,
                    )
                }
                Spacer(Modifier.size(8.dp))
            }

            // 正文区：占满剩余高度，可滚动
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                val minText = if (tfv.text.isEmpty() || draft.images.isNotEmpty()) 0.dp else 96.dp
                Column(
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 20.dp),
                ) {
                    Box(Modifier.fillMaxWidth().heightIn(min = minText)) {
                        BasicTextField(
                            value = tfv,
                            onValueChange = ::setText,
                            textStyle = TextStyle(
                                fontFamily = UnionSerif,
                                fontSize = UnionType.title3,
                                lineHeight = UnionType.line27,
                                color = c.ink,
                            ),
                            cursorBrush = SolidColor(accent),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = minText)
                                .focusRequester(focusRequester),
                            decorationBox = { inner ->
                                Box {
                                    if (tfv.text.isEmpty()) {
                                        Text(
                                            "今天想记点什么？",
                                            fontFamily = UnionSerif,
                                            fontSize = UnionType.title3,
                                            lineHeight = UnionType.line27,
                                            color = c.ink2,
                                        )
                                    }
                                    inner()
                                }
                            },
                        )
                    }

                    if (tfv.text.isEmpty() && draft.images.isEmpty()) {
                        Row(
                            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                        ) {
                            (starterPrompts.ifEmpty { STARTER_PROMPTS }).forEach { text ->
                                Box(
                                    Modifier
                                        .heightIn(min = 44.dp)
                                        .clip(RoundedCornerShape(Union.radius.pill))
                                        .clickable(role = Role.Button) { setText(TextFieldValue(text, TextRange(text.length))) },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Box(
                                        Modifier
                                            .height(36.dp)
                                            .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
                                            .padding(horizontal = 14.dp),
                                        contentAlignment = Alignment.Center,
                                    ) { Text(text, fontSize = UnionType.note, color = c.ink2) }
                                }
                            }
                        }
                    }

                    // 已选照片：缩略图横排，可删、可前移
                    if (draft.images.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        var selectedPath by remember { mutableStateOf<String?>(null) }
                        Row(
                            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = 12.dp, end = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                        ) {
                            draft.images.forEachIndexed { index, img ->
                                Box(Modifier.size(72.dp)) {
                                    Box(
                                        Modifier
                                            .size(72.dp)
                                            .clip(RoundedCornerShape(Union.radius.inner))
                                            .background(c.sunken)
                                            .clickable(role = Role.Button, onClickLabel = "选中这张，可前移") {
                                                selectedPath = if (selectedPath == img.path) null else img.path
                                            },
                                    ) {
                                        AsyncImage(
                                            model = File(img.path),
                                            contentDescription = "第 ${index + 1} 张照片",
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier.fillMaxSize(),
                                        )
                                        when {
                                            img.error != null && img.uid == null && isOfflineImageNote(img.error) -> Box(
                                                Modifier
                                                    .align(Alignment.BottomStart)
                                                    .padding(UnionSpacing.x4)
                                                    .clip(RoundedCornerShape(Union.radius.xs))
                                                    .background(c.ink.copy(alpha = 0.78f))
                                                    .padding(horizontal = 6.dp, vertical = 2.dp),
                                            ) { Text("等联网", fontSize = UnionType.label, color = c.card) }
                                            img.uploading -> Box(
                                                Modifier.fillMaxSize().background(c.scrim),
                                                contentAlignment = Alignment.Center,
                                            ) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = c.card) }
                                            img.error != null && img.uid == null && !isOfflineImageNote(img.error) -> Box(
                                                Modifier
                                                    .align(Alignment.Center)
                                                    .size(44.dp)
                                                    .clip(CircleShape)
                                                    .background(c.scrim)
                                                    .clickable { onRetryImage(img.path) }
                                                    .semantics { contentDescription = "重试上传：${img.error}" },
                                                contentAlignment = Alignment.Center,
                                            ) { Icon(Icons.Filled.Refresh, null, tint = c.card, modifier = Modifier.size(20.dp)) }
                                            img.uid != null -> Box(
                                                Modifier
                                                    .align(Alignment.BottomEnd)
                                                    .padding(UnionSpacing.x5)
                                                    .size(18.dp)
                                                    .clip(CircleShape)
                                                    .background(c.ink.copy(alpha = 0.55f)),
                                                contentAlignment = Alignment.Center,
                                            ) { Icon(Icons.Filled.Check, "已上传", tint = c.card, modifier = Modifier.size(12.dp)) }
                                        }
                                    }
                                    if (index > 0 && selectedPath == img.path) {
                                        Box(
                                            Modifier
                                                .align(Alignment.BottomStart)
                                                .offset(x = (-10).dp, y = 10.dp)
                                                .size(44.dp)
                                                .clip(CircleShape)
                                                .clickable(role = Role.Button) {
                                                    onChange { d ->
                                                        val list = d.images.toMutableList()
                                                        list.add(index - 1, list.removeAt(index))
                                                        d.copy(images = list)
                                                    }
                                                }
                                                .semantics { contentDescription = "前移一位" },
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Box(
                                                Modifier.size(28.dp).clip(CircleShape).background(c.ink.copy(alpha = 0.78f)),
                                                contentAlignment = Alignment.Center,
                                            ) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, null, tint = c.card, modifier = Modifier.size(18.dp)) }
                                        }
                                    }
                                    Box(
                                        Modifier
                                            .align(Alignment.TopEnd)
                                            .offset(x = 12.dp, y = (-10).dp)
                                            .size(44.dp)
                                            .clip(CircleShape)
                                            .clickable(role = Role.Button) { onRemoveImage(img.path) }
                                            .semantics { contentDescription = "移除这张照片" },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Box(
                                            Modifier.size(28.dp).clip(CircleShape).background(c.ink.copy(alpha = 0.78f)),
                                            contentAlignment = Alignment.Center,
                                        ) { Icon(Icons.Filled.Close, null, tint = c.card, modifier = Modifier.size(16.dp)) }
                                    }
                                }
                            }
                        }
                        draft.images.firstOrNull { it.error != null && it.uid == null }?.let { err ->
                            val offline = isOfflineImageNote(err.error)
                            Text(
                                if (offline) OFFLINE_IMAGE_NOTE else err.error.orEmpty(),
                                color = if (offline) c.ink2 else c.danger,
                                fontSize = UnionType.label,
                                modifier = Modifier.padding(top = 6.dp),
                            )
                        }
                    }

                    // 已选心情 / 地点
                    if (!draft.mood.isNullOrBlank() || !draft.place.isNullOrBlank()) {
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                            draft.mood?.takeIf { it.isNotBlank() }?.let { m ->
                                InfoChip(m, "清除心情") { onChange { it.copy(mood = null) } }
                            }
                            draft.place?.takeIf { it.isNotBlank() }?.let { pl ->
                                InfoChip(pl, "清除地点") { onChange { it.copy(place = null) } }
                            }
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                }
            }

            // 提示
            if (hint != null) {
                Text(hint, color = c.danger, fontSize = UnionType.note, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
            }

            // 标签补全
            if (suggestions.isNotEmpty()) {
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                ) {
                    suggestions.forEach { tag ->
                        Box(
                            Modifier
                                .heightIn(min = 44.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(c.card2)
                                .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
                                .clickable(role = Role.Button) {
                                    val start = cursor - (tagPrefix?.length ?: 0) - 1
                                    val next = tfv.text.substring(0, start) + "#" + tag + " " + tfv.text.substring(cursor)
                                    setText(TextFieldValue(next, TextRange(start + tag.length + 2)))
                                }
                                .padding(horizontal = 14.dp),
                            contentAlignment = Alignment.Center,
                        ) { Text("#$tag", fontSize = UnionType.body, color = c.ink) }
                    }
                }
            }

            // 胶囊提示条
            if (draft.capsule) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(Union.radius.inner))
                        .background(c.goldSoft)
                        .clickable(role = Role.Button) { panel = if (panel == Panel.Capsule) Panel.None else Panel.Capsule }
                        .heightIn(min = 44.dp)
                        .padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.HourglassFull, null, tint = c.goldInk, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.size(8.dp))
                    Text("封存到 ${formatUnlockDate(draft.capsuleDays)} 开启", color = c.goldInk, fontSize = UnionType.body, modifier = Modifier.weight(1f))
                    Text("改日期", color = c.goldInk, fontSize = UnionType.note, fontWeight = FontWeight.Medium)
                }
            }

            // 面板：心情 / 地点 / 胶囊日期
            when (panel) {
                Panel.Mood -> Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x2),
                ) {
                    MOODS.forEach { m ->
                        Box(
                            Modifier
                                .size(48.dp)
                                .clip(CircleShape)
                                .background(if (draft.mood == m) c.sunken else Color.Transparent)
                                .clickable(role = Role.Button) {
                                    onChange { it.copy(mood = if (it.mood == m) null else m) }
                                    panel = Panel.None
                                },
                            contentAlignment = Alignment.Center,
                        ) { Text(m, fontSize = UnionType.head) }
                    }
                }
                Panel.Place -> Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(Union.radius.inner))
                        .background(c.card2)
                        .border(1.dp, c.line, RoundedCornerShape(Union.radius.inner))
                        .heightIn(min = 48.dp)
                        .padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    BasicTextField(
                        value = draft.place.orEmpty(),
                        onValueChange = { v -> onChange { it.copy(place = v.take(60)) } },
                        singleLine = true,
                        textStyle = TextStyle(fontSize = UnionType.bodyXL, color = c.ink),
                        cursorBrush = SolidColor(accent),
                        modifier = Modifier.weight(1f),
                        decorationBox = { inner ->
                            Box {
                                if (draft.place.isNullOrEmpty()) Text("在哪里？手写一个地点就好", fontSize = UnionType.bodyXL, color = c.ink2)
                                inner()
                            }
                        },
                    )
                    Box(
                        Modifier.heightIn(min = 44.dp).clickable(role = Role.Button) { panel = Panel.None }.padding(start = 12.dp),
                        contentAlignment = Alignment.Center,
                    ) { Text("好", color = c.aInk, fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium) }
                }
                Panel.Capsule -> Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                ) {
                    CAPSULE_QUICK_OPTIONS.forEach { (days, label) ->
                        val on = draft.capsuleDays == days
                        Box(
                            Modifier
                                .heightIn(min = 44.dp)
                                .clip(RoundedCornerShape(Union.radius.pill))
                                .background(if (on) c.goldSoft else c.card2)
                                .border(1.dp, if (on) c.gold else c.line, RoundedCornerShape(Union.radius.pill))
                                .clickable(role = Role.Button) { onChange { it.copy(capsuleDays = days) } }
                                .padding(horizontal = 16.dp),
                            contentAlignment = Alignment.Center,
                        ) { Text(label, fontSize = UnionType.body, color = if (on) c.goldInk else c.ink) }
                    }
                    Box(
                        Modifier
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(Union.radius.pill))
                            .clickable(role = Role.Button) { onCapsule(false); panel = Panel.None }
                            .padding(horizontal = 12.dp),
                        contentAlignment = Alignment.Center,
                    ) { Text("不封存", fontSize = UnionType.body, color = c.ink2) }
                }
                else -> Unit
            }

            // 工具栏（贴键盘）
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.line.copy(alpha = 0.7f)))
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp).heightIn(min = 52.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ToolIcon(Icons.Outlined.AddPhotoAlternate, "添加照片", active = false) {
                    picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }
                ToolIcon(Icons.Outlined.Tag, "插入标签", active = false) {
                    val sel = tfv.selection.min
                    val prev = tfv.text.getOrNull(sel - 1)
                    insertAtCursor(if (prev == null || prev.isWhitespace()) "#" else " #")
                }
                ToolIcon(Icons.Outlined.EmojiEmotions, "心情", active = !draft.mood.isNullOrBlank()) {
                    panel = if (panel == Panel.Mood) Panel.None else Panel.Mood
                }
                ToolIcon(Icons.Outlined.Place, "地点", active = !draft.place.isNullOrBlank()) {
                    panel = if (panel == Panel.Place) Panel.None else Panel.Place
                }
                ToolIcon(
                    if (draft.capsule) Icons.Outlined.HourglassFull else Icons.Outlined.HourglassEmpty,
                    "时空胶囊",
                    active = draft.capsule,
                    activeColor = c.goldInk,
                ) {
                    if (!draft.capsule) {
                        onCapsule(true)
                        panel = Panel.Capsule
                    } else {
                        panel = if (panel == Panel.Capsule) Panel.None else Panel.Capsule
                    }
                }
                Spacer(Modifier.weight(1f))
                Row(
                    Modifier
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(Union.radius.pill))
                        .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
                        .clickable(role = Role.Button) { panel = Panel.Visibility }
                        .padding(horizontal = 14.dp)
                        .semantics { contentDescription = "谁能看到：${visLevel.label}，点开更改" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                ) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(visLevel.color))
                    Text(visLevel.label, fontSize = UnionType.body, color = c.ink)
                    Text("▾", fontSize = UnionType.label, color = c.ink2)
                }
                Spacer(Modifier.size(4.dp))
            }
        }

        // 可见性底部菜单（三档）
        if (panel == Panel.Visibility) {
            Box(
                Modifier
                    .fillMaxSize()
                    .background(c.scrim)
                    .clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }) { panel = Panel.None },
                contentAlignment = Alignment.BottomCenter,
            ) {
                Column(
                    Modifier
                        .widthIn(max = 640.dp)
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(topStart = Union.radius.sheet, topEnd = Union.radius.sheet))
                        .background(c.card)
                        .clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }) {}
                        .padding(horizontal = 20.dp, vertical = 16.dp),
                ) {
                    Text("谁能看到", fontSize = UnionType.bodyXL, fontWeight = FontWeight.SemiBold, color = c.ink)
                    Spacer(Modifier.height(4.dp))
                    VISIBILITY_ORDER.forEach { lv ->
                        val ok = allowed(lv.key)
                        val reason = when {
                            ok -> null
                            lv == VisibilityLevel.Couple && !bound -> "绑定后才能选「情侣」"
                            draft.capsule -> "封存起来的信，只有自己和 ta 能打开"
                            else -> null
                        }
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 56.dp)
                                .clickable(enabled = ok, role = Role.Button) {
                                    panel = Panel.None
                                    if (lv.key == "public" && visKey != "public") confirmWide = lv.key
                                    else onChange { it.copy(visibility = lv.key) }
                                },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            VisibilityIcon(lv, tint = if (ok) lv.color else c.ink2, iconSize = 22.dp)
                            Spacer(Modifier.size(12.dp))
                            Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
                                Text(lv.label, fontSize = UnionType.bodyXL, color = if (ok) c.ink else c.ink2)
                                Text(lv.hint, fontSize = UnionType.note, color = c.ink2)
                                if (reason != null) Text(reason, fontSize = UnionType.note, color = c.ink2, fontWeight = FontWeight.Medium)
                            }
                            if (lv.key == visKey) Icon(Icons.Filled.Check, "当前", tint = c.aInk, modifier = Modifier.size(20.dp))
                            if (lv == VisibilityLevel.Couple && !bound) {
                                Text(
                                    "去绑定 ›",
                                    color = c.aInk,
                                    fontSize = UnionType.note,
                                    modifier = Modifier.heightIn(min = 44.dp).clickable(role = Role.Button) { panel = Panel.None; onOpenBind() }.padding(start = 12.dp),
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(4.dp))
                }
            }
        }
    }

    confirmWide?.let { key ->
        val lv = VisibilityLevel.fromKey(key)
        AlertDialog(
            onDismissRequest = { confirmWide = null },
            containerColor = c.card,
            titleContentColor = c.ink,
            textContentColor = c.ink2,
            title = { Text("改成「${lv.label}」？") },
            text = { Text(lv.hint + "。确认后，这一页就不只是我们的了。") },
            confirmButton = {
                TextButton(onClick = {
                    onChange { it.copy(visibility = key) }
                    confirmWide = null
                }) { Text("确认", color = c.aInk) }
            },
            dismissButton = { TextButton(onClick = { confirmWide = null }) { Text("取消", color = c.ink2) } },
        )
    }
}

@Composable
private fun ToolIcon(
    icon: ImageVector,
    label: String,
    active: Boolean,
    activeColor: Color = Union.colors.aInk,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, null, tint = if (active) activeColor else Union.colors.ink2, modifier = Modifier.size(24.dp))
    }
}

@Composable
private fun InfoChip(text: String, clearLabel: String, onClear: () -> Unit) {
    val c = Union.colors
    Row(
        Modifier
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(Union.radius.pill))
            .background(c.card2)
            .border(1.dp, c.line, RoundedCornerShape(Union.radius.pill))
            .clickable(role = Role.Button, onClick = onClear)
            .padding(horizontal = 14.dp)
            .semantics { contentDescription = "$clearLabel：$text" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
    ) {
        Text(text, fontSize = UnionType.body, color = c.ink)
        Icon(Icons.Filled.Close, null, tint = c.ink2, modifier = Modifier.size(14.dp))
    }
}

/** 删除确认：进回收站可恢复（服务端目前不自动清空回收站）；根条目会连同评论一起移入。 */
@Composable
internal fun DeleteConfirmDialog(commentCount: Int, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("删除这一页？") },
        text = {
            Text(
                buildString {
                    append("会移进回收站，在「我 › 回收站」里可以恢复。")
                    if (commentCount > 0) append("\n下面的 $commentCount 条评论（包括别人写的）也会一起移走。")
                },
            )
        },
        confirmButton = { TextButton(onClick = onConfirm) { Text("删除", color = Union.colors.danger) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}
