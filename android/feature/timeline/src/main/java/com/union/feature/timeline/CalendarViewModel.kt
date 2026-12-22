package com.union.feature.timeline

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.union.core.data.EntryRepository
import com.union.core.data.OfflineQueuedException
import com.union.core.data.RitualRepository
import com.union.core.network.dto.CalendarMonth
import com.union.core.network.dto.Entry
import com.union.core.network.dto.NewEntry
import com.union.core.network.toDisplayMessage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import javax.inject.Inject

data class CalendarUiState(
    val month: YearMonth = YearMonth.now(),
    val selected: LocalDate = LocalDate.now(),
    val data: CalendarMonth? = null,
    val dayEntries: List<Entry> = emptyList(),
    val loadingDay: Boolean = false,
    val loading: Boolean = true,
    val error: String? = null,
    val notice: String? = null,
    val saving: Boolean = false,
    val myUid: String = "",
    val myUsername: String = "",
    val myName: String = "我",
    val myAvatarUid: String? = null,
)

/** 日历（P-C2）：两个人的条目分布、共同安排、纪念日角标。 */
@HiltViewModel
class CalendarViewModel @Inject constructor(
    private val rituals: RitualRepository,
    private val entries: EntryRepository,
    private val auth: com.union.core.data.AuthRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(CalendarUiState())
    val state: StateFlow<CalendarUiState> = _state.asStateFlow()
    private var dayJob: Job? = null

    init {
        // 别处删了/改了条目：当前月与选中日同步刷新（有快照，不会闪空）
        viewModelScope.launch {
            entries.changes.collect {
                load()
            }
        }
        // 资料变了（换头像、改昵称）立刻跟上，不等下次进页面
        viewModelScope.launch {
            auth.profile.collect { me ->
                if (me != null) _state.update { it.copy(myUid = me.uid, myUsername = me.username, myName = me.nickname.ifBlank { me.username }, myAvatarUid = me.avatarUid) }
            }
        }
        viewModelScope.launch {
            // 冷启动先摆上次的资料，me() 回来再覆盖
            runCatching { auth.meCached() }.getOrNull()?.let { me ->
                _state.update {
                    if (it.myUid.isNotBlank()) it else it.copy(
                        myUid = me.uid,
                        myUsername = me.username,
                        myName = me.nickname.ifBlank { me.username },
                        myAvatarUid = me.avatarUid,
                    )
                }
            }
            runCatching { auth.me() }.onSuccess { me ->
                _state.update {
                    it.copy(
                        myUid = me.uid,
                        myUsername = me.username,
                        myName = me.nickname.ifBlank { me.username },
                        myAvatarUid = me.avatarUid,
                    )
                }
            }
        }
        load()
    }

    fun load() {
        val month = _state.value.month
        viewModelScope.launch {
            // 本机看过这个月就先摆上次的格子，联网结果回来再覆盖；切到别的月时不残留旧月数据
            val cached = runCatching { rituals.calendarCached(month.toString()) }.getOrNull()
            _state.update { st ->
                val keep = st.data?.month == month.toString()
                st.copy(data = if (keep) st.data else cached, loading = !keep && cached == null, error = null)
            }
            runCatching { rituals.calendar(month.toString()) }
                .onSuccess { d ->
                    _state.update { if (it.month == month) it.copy(data = d, loading = false) else it }
                    if (_state.value.month == month) loadDay(_state.value.selected, d.bound)
                }
                .onFailure { _ ->
                    _state.update {
                        if (it.month != month) it
                        else if (it.data != null) it.copy(loading = false)
                        else it.copy(loading = false, error = "日历没加载出来，再试一次")
                    }
                }
        }
    }

    fun loadDay(day: LocalDate = _state.value.selected, bound: Boolean = _state.value.data?.bound ?: false) {
        dayJob?.cancel()
        dayJob = viewModelScope.launch {
            _state.update { it.copy(loadingDay = true) }
            val zone = ZoneId.systemDefault()
            val from = day.atStartOfDay(zone).toEpochSecond()
            val to = day.plusDays(1).atStartOfDay(zone).toEpochSecond() - 1
            val scope = if (bound) "couple" else "me"
            runCatching { entries.entriesInRange(scope = scope, from = from, to = to) }
                .onSuccess { list ->
                    if (_state.value.selected == day) {
                        _state.update { it.copy(dayEntries = list.filter { e -> !e.isPlan }, loadingDay = false) }
                    }
                }
                .onFailure {
                    if (_state.value.selected == day) {
                        _state.update { it.copy(loadingDay = false) }
                    }
                }
        }
    }

    fun shift(months: Long) {
        val m = _state.value.month.plusMonths(months)
        _state.update { it.copy(month = m, selected = m.atDay(1), dayEntries = emptyList()) }
        load()
    }

    fun select(day: LocalDate) {
        _state.update { it.copy(selected = day, dayEntries = emptyList()) }
        loadDay(day)
    }

    fun clearNotice() = _state.update { it.copy(notice = null) }

    /** 新建安排：已绑定默认情侣可见，未绑定只能私有。 */
    fun addPlan(content: String, day: LocalDate, time: LocalTime, onDone: () -> Unit) {
        val text = content.trim()
        if (text.isEmpty()) return _state.update { it.copy(notice = "写一下要做什么") }
        val bound = _state.value.data?.bound ?: false
        val at = day.atTime(time).atZone(ZoneId.systemDefault()).toEpochSecond()
        viewModelScope.launch {
            _state.update { it.copy(saving = true) }
            runCatching {
                entries.create(
                    NewEntry(
                        content = text,
                        kind = "plan",
                        isPlan = true,
                        occurredAt = at,
                        visibility = if (bound) "couple" else "private",
                    ),
                )
            }.onSuccess {
                _state.update { it.copy(saving = false, notice = "安排已添加") }
                onDone()
                load()
            }.onFailure { e ->
                if (e is OfflineQueuedException) {
                    _state.update { it.copy(saving = false, notice = "已离线保存，联网后自动发出") }
                    onDone()
                } else {
                    _state.update { it.copy(saving = false, notice = e.toDisplayMessage("没加上，再试一次")) }
                }
            }
        }
    }
}
