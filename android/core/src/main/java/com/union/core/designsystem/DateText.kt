package com.union.core.designsystem

import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** 「12月20日 周六」；不是今年时补年份「2025年12月20日 周六」。解析失败原样返回。 */
fun formatCoupleStart(raw: String, today: LocalDate = LocalDate.now()): String {
    val d = runCatching { LocalDate.parse(raw.take(10)) }.getOrNull() ?: return raw
    val week = d.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.CHINA)
    val md = "${d.monthValue}月${d.dayOfMonth}日"
    return (if (d.year == today.year) md else "${d.year}年$md") + " " + week
}
