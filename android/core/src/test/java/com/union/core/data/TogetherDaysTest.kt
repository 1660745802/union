package com.union.core.data

import com.union.core.network.dto.EventItem
import com.union.core.network.dto.TodaySummary
import com.union.core.network.dto.TodayTogether
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class TogetherDaysTest {

    private fun todaySummary(
        startDate: String,
        daysElapsed: Int,
        nextEvent: EventItem? = null,
    ) = TodaySummary(
        bound = true,
        together = TodayTogether(
            days = daysElapsed,
            dayNumber = daysElapsed + 1,
            startDate = startDate,
        ),
        nextEvent = nextEvent,
    )

    @Test
    fun todayAndRitualsReadSameDayNumberFromTodayEndpoint() {
        val today = todaySummary(startDate = "2025-12-20", daysElapsed = 365)
        val heroTarget = today.togetherDayNumber()
        // RitualsViewModel 使用同一函数取数
        val ritualsDays = today.togetherDayNumber().takeIf { it > 0 } ?: 0
        val expected = togetherDayNumberFrom(LocalDate.of(2025, 12, 20), 365)

        assertEquals(366, expected)
        assertEquals(expected, heroTarget)
        assertEquals(heroTarget, ritualsDays)
    }

    @Test
    fun togetherTodayDateDerivesFromStartDateAndDays() {
        val today = todaySummary(startDate = "2025-12-20", daysElapsed = 366)
        assertEquals(LocalDate.of(2026, 12, 21), togetherTodayDate(today))
    }

    @Test
    fun milestoneIsHundredMultipleOrExactWholeYear() {
        assertTrue(isTogetherMilestone(100, "2026-02-25", LocalDate.of(2026, 6, 4)))
        assertTrue(isTogetherMilestone(200, "2025-12-20", LocalDate.of(2027, 7, 7)))
        assertTrue(isTogetherMilestone(366, "2025-12-20", LocalDate.of(2026, 12, 20)))
        assertFalse(isTogetherMilestone(367, "2025-12-20", LocalDate.of(2026, 12, 21)))
        assertFalse(isTogetherMilestone(365, "2025-12-20", LocalDate.of(2026, 12, 19)))
        assertFalse(isTogetherMilestone(1, "2025-12-20", LocalDate.of(2025, 12, 20)))
    }

    @Test
    fun heroBadgeShowsAutoAnniversaryOnlyOnMilestone() {
        val anniversaryToday = EventItem(
            uid = "e1",
            title = "在一起纪念日",
            date = "2025-12-20",
            kind = "anniversary",
            daysLeft = 0,
            years = 1,
        )
        // 2026-12-20 恰逢 1 整年（days=365, day_number=366, years=1）
        assertEquals(
            "今天是在一起纪念日",
            togetherHeroBadge(todaySummary("2025-12-20", 365, anniversaryToday)),
        )

        // 367 天（既非 100 倍数又非整年）不显示自动「在一起纪念日」胶囊
        assertNull(
            togetherHeroBadge(
                todaySummary("2025-12-20", 366, anniversaryToday),
                LocalDate.of(2026, 12, 21),
            ),
        )

        // 第 100 天里程碑显示
        assertEquals(
            "今天是在一起纪念日",
            togetherHeroBadge(
                todaySummary("2026-09-11", 99, anniversaryToday),
                LocalDate.of(2026, 12, 19),
            ),
        )
    }

    @Test
    fun heroBadgeShowsUpcomingAndCustomTodayEvents() {
        val upcoming = EventItem(
            uid = "e2",
            title = "一起去看海",
            date = "2027-01-07",
            kind = "custom",
            daysLeft = 17,
        )
        assertEquals(
            "一起去看海 · 还有 17 天",
            togetherHeroBadge(todaySummary("2025-12-20", 366, upcoming)),
        )

        val customToday = upcoming.copy(daysLeft = 0)
        assertEquals(
            "今天是一起去看海",
            togetherHeroBadge(todaySummary("2025-12-20", 366, customToday)),
        )
    }
}
