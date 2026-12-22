package com.union.feature.rituals

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LunarPickerHelperTest {
    @Test
    fun dayLabel_coversAllThirtyDays() {
        assertEquals("初一", LunarPickerHelper.dayLabel(1))
        assertEquals("初十", LunarPickerHelper.dayLabel(10))
        assertEquals("十一", LunarPickerHelper.dayLabel(11))
        assertEquals("十九", LunarPickerHelper.dayLabel(19))
        assertEquals("二十", LunarPickerHelper.dayLabel(20))
        assertEquals("廿一", LunarPickerHelper.dayLabel(21))
        assertEquals("廿五", LunarPickerHelper.dayLabel(25))
        assertEquals("廿九", LunarPickerHelper.dayLabel(29))
        assertEquals("三十", LunarPickerHelper.dayLabel(30))
        // 越界自动夹紧
        assertEquals("初一", LunarPickerHelper.dayLabel(0))
        assertEquals("三十", LunarPickerHelper.dayLabel(31))
    }

    @Test
    fun months_hasTwelveTraditionalLabels() {
        assertEquals(12, LunarPickerHelper.MONTHS.size)
        assertEquals("正月", LunarPickerHelper.MONTHS.first())
        assertEquals("腊月", LunarPickerHelper.MONTHS.last())
    }

    @Test
    fun solarToLunar_rejectsMalformedDate() {
        assertNull(LunarPickerHelper.solarToLunar(""))
        assertNull(LunarPickerHelper.solarToLunar("2025/05/01"))
        assertNull(LunarPickerHelper.solarToLunar("not-a-date"))
    }
}
