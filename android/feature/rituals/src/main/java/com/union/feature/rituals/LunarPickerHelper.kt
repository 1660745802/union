package com.union.feature.rituals

import android.icu.util.ChineseCalendar
import java.util.Calendar
import java.util.Locale

internal object LunarPickerHelper {
    val MONTHS = listOf("正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月")

    fun dayLabel(day: Int): String {
        val n = day.coerceIn(1, 30)
        val digits = listOf("一", "二", "三", "四", "五", "六", "七", "八", "九", "十")
        return when {
            n <= 10 -> "初${digits[n - 1]}"
            n <= 19 -> "十${digits[n - 11]}"
            n == 20 -> "二十"
            n <= 29 -> "廿${digits[n - 21]}"
            else -> "三十"
        }
    }

    fun solarToLunar(date: String): Triple<Int, Int, Int>? {
        val m = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$").find(date.trim()) ?: return null
        val (y, mo, d) = m.destructured
        return runCatching {
            val cal = ChineseCalendar(android.icu.util.TimeZone.getTimeZone("Asia/Shanghai"), Locale.CHINA)
            cal.set(Calendar.YEAR, y.toInt())
            cal.set(Calendar.MONTH, mo.toInt() - 1)
            cal.set(Calendar.DAY_OF_MONTH, d.toInt())
            val lunarYear = cal.get(ChineseCalendar.ERA) * 60 + cal.get(ChineseCalendar.YEAR) - 2697
            val lunarMonth = cal.get(ChineseCalendar.MONTH) + 1
            val lunarDay = cal.get(ChineseCalendar.DAY_OF_MONTH)
            Triple(lunarYear, lunarMonth.coerceIn(1, 12), lunarDay.coerceIn(1, 30))
        }.getOrNull()
    }

    fun maxDayOf(lunarYear: Int, lunarMonth: Int): Int {
        val ly = lunarYear.coerceIn(2000, 2040)
        val lm = lunarMonth.coerceIn(1, 12)
        return runCatching {
            val cal = ChineseCalendar(android.icu.util.TimeZone.getTimeZone("Asia/Shanghai"), Locale.CHINA)
            cal.clear()
            cal.set(ChineseCalendar.ERA, Math.floorDiv(ly - 1984, 60) + 78)
            cal.set(ChineseCalendar.YEAR, Math.floorMod(ly - 1984, 60) + 1)
            cal.set(ChineseCalendar.MONTH, lm - 1)
            cal.set(ChineseCalendar.IS_LEAP_MONTH, 0)
            cal.set(ChineseCalendar.DAY_OF_MONTH, 1)
            cal.getActualMaximum(ChineseCalendar.DAY_OF_MONTH).coerceIn(29, 30)
        }.getOrDefault(30)
    }

    fun lunarToSolar(lunarYear: Int, lunarMonth: Int, lunarDay: Int): String {
        val ly = lunarYear.coerceIn(2000, 2040)
        val lm = lunarMonth.coerceIn(1, 12)
        val maxDay = maxDayOf(ly, lm)
        val ld = lunarDay.coerceIn(1, maxDay)
        val cal = ChineseCalendar(android.icu.util.TimeZone.getTimeZone("Asia/Shanghai"), Locale.CHINA)
        cal.clear()
        cal.set(ChineseCalendar.ERA, Math.floorDiv(ly - 1984, 60) + 78)
        cal.set(ChineseCalendar.YEAR, Math.floorMod(ly - 1984, 60) + 1)
        cal.set(ChineseCalendar.MONTH, lm - 1)
        cal.set(ChineseCalendar.IS_LEAP_MONTH, 0)
        cal.set(ChineseCalendar.DAY_OF_MONTH, ld)
        val g = Calendar.getInstance(java.util.TimeZone.getTimeZone("Asia/Shanghai"), Locale.CHINA).apply {
            timeInMillis = cal.timeInMillis
        }
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            g.get(Calendar.YEAR),
            g.get(Calendar.MONTH) + 1,
            g.get(Calendar.DAY_OF_MONTH),
        )
    }
}
