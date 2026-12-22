package com.union.core.data

import com.union.core.network.dto.TodaySummary
import java.time.LocalDate
import java.time.format.DateTimeParseException

/**
 * 在一起天数唯一口径：直接读取服务端 GET /api/v1/today 返回的 together.day_number。
 * 今天页英雄区与「我们」页都必须通过此函数取数，避免各读一套接口/字段造成不一致。
 */
fun TodaySummary?.togetherDayNumber(): Int = this?.together?.dayNumber?.takeIf { it > 0 } ?: 0

/** 服务端返回的起始在一起日期（yyyy-MM-dd）。 */
fun TodaySummary?.togetherStartDate(): String? =
    this?.together?.startDate?.takeIf { it.isNotBlank() }

/**
 * 按 start_date 与跨越天数推算第几天（与服务端一致：days + 1）。
 * 用于单测与一致性核对。
 */
fun togetherDayNumberFrom(startDate: LocalDate, daysElapsed: Int): Int =
    if (daysElapsed < 0) 0 else daysElapsed + 1

/**
 * 依据服务端 together.start_date + together.days 还原服务端「今天」日期，避免设备时区误差；
 * 缺失时回退到本机今天。
 */
fun togetherTodayDate(
    today: TodaySummary?,
    fallback: LocalDate = LocalDate.now(),
): LocalDate {
    val start = parseIsoDate(today?.together?.startDate) ?: return fallback
    val days = today?.together?.days ?: return fallback
    if (days < 0) return fallback
    return start.plusDays(days.toLong())
}

/**
 * 在一起里程碑判定：在一起第 100/200/... 天，或恰逢整年（起始日与今天同月同日且满 >= 1 年）。
 */
fun isTogetherMilestone(
    dayNumber: Int,
    startDate: String?,
    todayDate: LocalDate,
): Boolean {
    if (dayNumber <= 0) return false
    if (dayNumber % 100 == 0) return true
    val start = parseIsoDate(startDate) ?: return false
    return todayDate.year > start.year &&
        todayDate.monthValue == start.monthValue &&
        todayDate.dayOfMonth == start.dayOfMonth
}

/**
 * 今天页英雄区右上角胶囊文案：
 * - 普通未来纪念日（days_left > 0）：显示「标题 · 还有 N 天」；
 * - 当天事件（days_left == 0）：
 *   - 自动生成的「在一起纪念日」仅在里程碑（day_number 为 100 倍数或恰逢整年）时显示「今天是…」；
 *   - 用户自定义事件/生日等当天正常显示「今天是…」。
 */
fun togetherHeroBadge(
    today: TodaySummary?,
    todayDate: LocalDate = togetherTodayDate(today),
): String? {
    val e = today?.nextEvent ?: return null
    val d = e.daysLeft ?: return null
    if (d > 0) return "${e.title} · 还有 $d 天"
    val isAutoAnniversary = e.title == "在一起纪念日" ||
        (e.kind == "anniversary" && e.title.contains("纪念日"))
    if (isAutoAnniversary) {
        val dayNumber = today.togetherDayNumber()
        val startDate = today.togetherStartDate() ?: e.date
        if (!isTogetherMilestone(dayNumber, startDate, todayDate)) return null
    }
    return "今天是${e.title}"
}

private fun parseIsoDate(raw: String?): LocalDate? {
    if (raw.isNullOrBlank()) return null
    return try {
        LocalDate.parse(raw.take(10))
    } catch (_: DateTimeParseException) {
        null
    }
}
