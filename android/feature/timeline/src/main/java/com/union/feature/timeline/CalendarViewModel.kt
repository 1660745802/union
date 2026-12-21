package com.union.feature.timeline

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.union.core.data.EntryRepository
import com.union.core.data.OfflineQueuedException
import com.union.core.data.RitualRepository
import com.union.core.network.dto.CalendarMonth
import com.union.core.network.dto.NewEntry
import com.union.core.network.toDisplayMessage
import dagger.hilt.android.lifecycle.HiltViewModel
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

    init {
        viewModelScope.launch {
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
            _state.update { it.copy(loading = true, error = null) }
            runCatching { rituals.calendar(month.toString()) }
                .onSuccess { d -> _state.update { it.copy(data = d, loading = false) } }
                .onFailure { e -> _state.update { it.copy(loading = false, error = e.toDisplayMessage("日历加载失败")) } }
        }
    }

    fun shift(months: Long) {
        val m = _state.value.month.plusMonths(months)
        _state.update { it.copy(month = m, selected = m.atDay(1)) }
        load()
    }

    fun select(day: LocalDate) = _state.update { it.copy(selected = day) }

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
                    _state.update { it.copy(saving = false, notice = e.toDisplayMessage("添加失败")) }
                }
            }
        }
    }
}
