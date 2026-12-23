package com.union.feature.timeline

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.union.core.designsystem.AccountAvatarButton
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.MutedText
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionCard
import com.union.core.designsystem.UnionPageHeader
import com.union.core.designsystem.UnionSerif
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionTheme
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.layout
import com.union.core.designsystem.softCard
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val WEEK = listOf("一", "二", "三", "四", "五", "六", "日")
private val TIME_FMT = DateTimeFormatter.ofPattern("HH:mm")
private val TIME_OPTIONS = listOf(LocalTime.of(9, 0), LocalTime.of(12, 0), LocalTime.of(19, 0), LocalTime.of(21, 0))

/** 日历页（P-C2，SCREENS §4）：橘点=我、蓝点=ta、金色角标=纪念日；手机与平板竖屏单栏，平板横屏左右双栏。 */
@Composable
fun CalendarScreen(
    onOpenEntry: (String) -> Unit,
    onOpenAccount: () -> Unit = {},
    vm: CalendarViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsStateWithLifecycle()
    var adding by remember { mutableStateOf(false) }
    UnionTheme {
        val layout = Union.layout
        val hPad = layout.horizontalPadding
        val dark = isSystemInDarkTheme()
        val zone = ZoneId.systemDefault()
        val plans = state.data?.plans.orEmpty().filter {
            Instant.ofEpochSecond(it.occurredAt).atZone(zone).toLocalDate() == state.selected
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Union.colors.paper),
            contentAlignment = Alignment.TopCenter,
        ) {
            if (layout.isExpanded) {
                // 平板横屏：顶栏 + 左月历卡 / 右当日安排与记录双栏
                Column(
                    modifier = Modifier
                        .widthIn(max = layout.wideMaxWidth)
                        .fillMaxSize()
                        .padding(start = hPad, end = hPad, top = 4.dp),
                ) {
                    UnionPageHeader(title = "日历") {
                        AccountAvatarButton(
                            name = state.myName,
                            slot = MemberRoles.slotFor(state.myUid, state.myUsername),
                            avatarUid = state.myAvatarUid,
                            onClick = onOpenAccount,
                        )
                    }
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .padding(top = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x20),
                    ) {
                        Column(
                            modifier = Modifier
                                .weight(1.05f)
                                .fillMaxHeight()
                                .verticalScroll(rememberScrollState())
                                .padding(bottom = 24.dp),
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .softCard(RoundedCornerShape(Union.radius.card), Union.colors.card, dark)
                                    .padding(UnionSpacing.x16),
                                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                            ) {
                                MonthHeaderControls(state = state, onShift = vm::shift, onRetry = vm::load)
                                MonthGrid(state, onSelect = vm::select)
                            }
                        }
                        LazyColumn(
                            modifier = Modifier
                                .weight(0.95f)
                                .fillMaxHeight(),
                            contentPadding = PaddingValues(bottom = 24.dp),
                            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                        ) {
                            dayDetailItems(
                                state = state,
                                plans = plans,
                                zone = zone,
                                onAddPlan = { adding = true },
                                onOpenEntry = onOpenEntry,
                            )
                        }
                    }
                }
            } else {
                // 手机 & 平板竖屏：居中单栏
                val maxW = if (layout.isMedium) 680.dp else Dp.Unspecified
                LazyColumn(
                    Modifier
                        .let { if (maxW != Dp.Unspecified) it.widthIn(max = maxW) else it }
                        .fillMaxSize(),
                    contentPadding = PaddingValues(start = hPad, end = hPad, top = 4.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x12),
                ) {
                    item(key = "header") {
                        UnionPageHeader(title = "日历") {
                            AccountAvatarButton(
                                name = state.myName,
                                slot = MemberRoles.slotFor(state.myUid, state.myUsername),
                                avatarUid = state.myAvatarUid,
                                onClick = onOpenAccount,
                            )
                        }
                    }
                    item(key = "month-controls") {
                        MonthHeaderControls(state = state, onShift = vm::shift, onRetry = vm::load)
                    }
                    item(key = "grid") { MonthGrid(state, onSelect = vm::select) }
                    dayDetailItems(
                        state = state,
                        plans = plans,
                        zone = zone,
                        onAddPlan = { adding = true },
                        onOpenEntry = onOpenEntry,
                    )
                    item(key = "bottom-spacer") { Spacer(Modifier.height(60.dp)) }
                }
            }
        }
        if (adding) {
            AddPlanDialog(
                day = state.selected,
                saving = state.saving,
                bound = state.data?.bound == true,
                onDismiss = { adding = false },
                onSave = { text, time -> vm.addPlan(text, state.selected, time) { adding = false } },
            )
        }
    }
}

@Composable
private fun MonthHeaderControls(
    state: CalendarUiState,
    onShift: (Long) -> Unit,
    onRetry: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { onShift(-1) }, modifier = Modifier.heightIn(min = 44.dp)) { Text("‹ 上月") }
            Text(
                "${state.month.year} 年 ${state.month.monthValue} 月",
                fontFamily = UnionSerif,
                fontSize = UnionType.titleXL,
                fontWeight = FontWeight.SemiBold,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { onShift(1) }, modifier = Modifier.heightIn(min = 44.dp)) { Text("下月 ›") }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x12)) {
            Legend(Union.colors.a, "我")
            if (state.data?.bound == true) Legend(Union.colors.b, "ta")
            Legend(Union.colors.gold, "纪念日")
        }
        state.notice?.let { Text(it, color = Union.colors.aInk, fontSize = UnionType.body, modifier = Modifier.padding(top = 2.dp)) }
        state.error?.let {
            Row(verticalAlignment = Alignment.CenterVertically) {
                MutedText(it)
                TextButton(onClick = onRetry) { Text("重试") }
            }
        }
    }
}

private fun LazyListScope.dayDetailItems(
    state: CalendarUiState,
    plans: List<com.union.core.network.dto.Entry>,
    zone: ZoneId,
    onAddPlan: () -> Unit,
    onOpenEntry: (String) -> Unit,
) {
    item(key = "selected-day-header") {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "${state.selected.monthValue} 月 ${state.selected.dayOfMonth} 日",
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onAddPlan, modifier = Modifier.heightIn(min = 44.dp)) { Text("＋ 加个安排") }
        }
        val key = state.selected.toString()
        state.data?.days?.get(key)?.events?.forEach { title ->
            Text("🎉 $title", color = Union.colors.goldInk, modifier = Modifier.padding(vertical = 4.dp))
        }
    }
    if (plans.isEmpty()) {
        item(key = "plans-empty") {
            MutedText(
                if (state.data?.bound == true) "这天还没有安排。加一个，ta 也能看到。"
                else "这天还没有安排。绑定情侣后，安排会两个人一起看到。",
            )
        }
    }
    items(plans, key = { it.uid }) { p ->
        val time = Instant.ofEpochSecond(p.occurredAt).atZone(zone).toLocalTime().format(TIME_FMT)
        UnionCard {
            Row(
                Modifier.fillMaxWidth().clickable { onOpenEntry(p.uid) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(time, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(end = 12.dp))
                Column(Modifier.weight(1f)) {
                    Text(p.content.orEmpty(), style = MaterialTheme.typography.bodyLarge)
                    MutedText(p.author.nickname.ifBlank { p.author.username })
                }
            }
        }
    }
    if (state.loadingDay || state.dayEntries.isNotEmpty()) {
        item(key = "day-entries-header") {
            Text(
                "这一天的记录",
                style = MaterialTheme.typography.titleSmall,
                color = Union.colors.ink2,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
    }
    if (state.loadingDay && state.dayEntries.isEmpty()) {
        item(key = "day-entries-loading") {
            MutedText("正在读取这一天的记录…")
        }
    }
    items(state.dayEntries, key = { "entry-${it.uid}" }) { entry ->
        val time = Instant.ofEpochSecond(entry.occurredAt).atZone(zone).toLocalTime().format(TIME_FMT)
        val summary = when {
            entry.locked -> "封存中的时间胶囊"
            !entry.title.isNullOrBlank() -> entry.title.orEmpty()
            !entry.content.isNullOrBlank() -> entry.content.orEmpty().lineSequence().firstOrNull().orEmpty()
            entry.attachments.isNotEmpty() -> "（${entry.attachments.size} 张照片）"
            else -> "（空页）"
        }
        UnionCard {
            Row(
                Modifier.fillMaxWidth().clickable { onOpenEntry(entry.uid) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(time, fontWeight = FontWeight.SemiBold, color = Union.colors.ink2, modifier = Modifier.padding(end = 12.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(UnionSpacing.x2)) {
                    Text(summary, style = MaterialTheme.typography.bodyLarge, maxLines = 2)
                    val authorName = entry.author.nickname.ifBlank { entry.author.username }
                    val attSuffix = if (!entry.locked && entry.attachments.isNotEmpty()) " · ${entry.attachments.size} 图" else ""
                    MutedText("$authorName$attSuffix")
                }
            }
        }
    }
}

@Composable
private fun Legend(color: androidx.compose.ui.graphics.Color, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).background(color, CircleShape))
        Text(label, fontSize = UnionType.label, color = Union.colors.ink2, modifier = Modifier.padding(start = 4.dp))
    }
}

@Composable
private fun MonthGrid(state: CalendarUiState, onSelect: (LocalDate) -> Unit) {
    val first = state.month.atDay(1)
    val lead = first.dayOfWeek.value - 1 // 周一开头
    val total = state.month.lengthOfMonth()
    val today = LocalDate.now()
    val cells = (0 until lead).map { null } + (1..total).map { state.month.atDay(it) }
    Column {
        Row(Modifier.fillMaxWidth()) {
            WEEK.forEach { Text(it, Modifier.weight(1f), fontSize = UnionType.label, color = Union.colors.ink2) }
        }
        cells.chunked(7).forEach { week ->
            Row(Modifier.fillMaxWidth()) {
                week.forEach { day ->
                    Box(Modifier.weight(1f).aspectRatio(1f).padding(UnionSpacing.x2)) {
                        if (day != null) DayCell(day, state, today, onSelect)
                    }
                }
                repeat(7 - week.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun DayCell(day: LocalDate, state: CalendarUiState, today: LocalDate, onSelect: (LocalDate) -> Unit) {
    val info = state.data?.days?.get(day.toString())
    val selected = day == state.selected
    val desc = buildString {
        append("${day.monthValue}月${day.dayOfMonth}日")
        info?.let {
            if (it.mine > 0) append("，我 ${it.mine} 条")
            if (it.partner > 0) append("，ta ${it.partner} 条")
            if (it.plans > 0) append("，${it.plans} 个安排")
            if (it.events.isNotEmpty()) append("，纪念日 ${it.events.joinToString()}")
        }
    }
    Column(
        Modifier
            .fillMaxSize()
            .clip(RoundedCornerShape(Union.radius.sm))
            .background(if (selected) Union.colors.aSoft else Union.colors.card)
            .border(
                1.dp,
                when {
                    day == today -> Union.colors.ink
                    else -> Union.colors.line
                },
                RoundedCornerShape(Union.radius.sm),
            )
            .clickable { onSelect(day) }
            .semantics { contentDescription = desc },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            "${day.dayOfMonth}",
            fontSize = UnionType.body,
            fontWeight = if (day == today) FontWeight.Bold else FontWeight.Normal,
            color = Union.colors.ink,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x2), modifier = Modifier.height(8.dp)) {
            if ((info?.mine ?: 0) > 0) Box(Modifier.size(5.dp).background(Union.colors.a, CircleShape))
            if ((info?.partner ?: 0) > 0) Box(Modifier.size(5.dp).background(Union.colors.b, CircleShape))
            if ((info?.plans ?: 0) > 0) Text("·", fontSize = UnionType.micro, color = Union.colors.ink2)
        }
        if (!info?.events.isNullOrEmpty()) {
            Box(Modifier.fillMaxSize()) {
                Box(
                    Modifier.align(Alignment.BottomEnd).padding(end = 5.dp, bottom = 4.dp)
                        .size(5.dp).background(Union.colors.gold, CircleShape),
                )
            }
        }
    }
}

@Composable
private fun AddPlanDialog(
    day: LocalDate,
    saving: Boolean,
    bound: Boolean,
    onDismiss: () -> Unit,
    onSave: (String, LocalTime) -> Unit,
) {
    var text by remember { mutableStateOf("") }
    var time by remember { mutableStateOf(LocalTime.of(19, 0)) }
    var picking by remember { mutableStateOf(false) }
    if (picking) {
        PlanTimePicker(initial = time, onDismiss = { picking = false }, onPick = { time = it; picking = false })
    }
    com.union.core.designsystem.UnionAlertDialog(
        onDismissRequest = onDismiss,
        title = "${day.monthValue}月${day.dayOfMonth}日的安排",
        content = {
            Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10)) {
                com.union.core.designsystem.UnionTextField(value = text, onValueChange = { text = it }, placeholder = "比如：一起看电影", modifier = Modifier.fillMaxWidth())
                // 常用时间 4 个等宽 + 第 5 格「其他」打开时间选择，任意时刻都能选；单行不换行
                val custom = time !in TIME_OPTIONS
                Row(horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6), modifier = Modifier.fillMaxWidth()) {
                    TIME_OPTIONS.forEach { t ->
                        TimeChip(t.format(TIME_FMT), on = t == time, modifier = Modifier.weight(1f)) { time = t }
                    }
                    TimeChip(if (custom) time.format(TIME_FMT) else "其他", on = custom, modifier = Modifier.weight(1f)) { picking = true }
                }
                MutedText(if (bound) "情侣可见：ta 会在日历里看到" else "未绑定：只有你自己能看到")
            }
        },
        confirmLabel = if (saving) "保存中…" else "保存",
        confirmEnabled = !saving,
        onConfirm = { onSave(text, time) },
        onDismiss = onDismiss,
    )
}

@Composable
private fun TimeChip(label: String, on: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(Union.radius.pill)
    Box(
        modifier
            .heightIn(min = 44.dp)
            .clip(shape)
            .background(if (on) Union.colors.ink else Union.colors.card)
            .border(1.dp, if (on) Union.colors.ink else Union.colors.lineCtl, shape)
            .selectable(selected = on, role = androidx.compose.ui.semantics.Role.RadioButton, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = UnionType.note,
            color = if (on) Union.colors.paper else Union.colors.ink,
            fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
            maxLines = 1,
            softWrap = false,
        )
    }
}

@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun PlanTimePicker(initial: LocalTime, onDismiss: () -> Unit, onPick: (LocalTime) -> Unit) {
    val st = androidx.compose.material3.rememberTimePickerState(initialHour = initial.hour, initialMinute = initial.minute, is24Hour = true)
    com.union.core.designsystem.UnionAlertDialog(
        onDismissRequest = onDismiss,
        title = "选个时间",
        content = { androidx.compose.material3.TimePicker(state = st) },
        confirmLabel = "好",
        onConfirm = { onPick(LocalTime.of(st.hour, st.minute)) },
        onDismiss = onDismiss,
    )
}
