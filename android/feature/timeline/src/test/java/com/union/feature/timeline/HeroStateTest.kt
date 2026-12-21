package com.union.feature.timeline

import com.union.core.network.dto.TodayTogether
import com.union.core.network.dto.TodaySummary
import com.union.core.network.dto.UserBrief
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HeroStateTest {
    private val partner = UserBrief(uid = "u2", username = "azhe", nickname = "azhe")
    private val bound = TodaySummary(
        bound = true,
        partner = partner,
        partnerName = "azhe",
        together = TodayTogether(days = 302, dayNumber = 303, startDate = "2026-02-22"),
        recordedDays = 0,
    )

    @Test
    fun boundAccountKeepsDaysAndGreetingAfterSwitchingSpaces() {
        // 并集 → 广场 → 只属于我 → 并集：today 还在，英雄区始终按 /today 的天数与早晚安
        var today: TodaySummary? = bound
        repeat(4) {
            today = heroView(today, soloMode = true, pendingPartnerName = null).let { bound }
            val v = heroView(today, soloMode = true, pendingPartnerName = null)
            assertTrue(v is HeroView.Bound)
            v as HeroView.Bound
            assertEquals(303, v.days)
            assertEquals("azhe", v.partnerName)
            assertTrue(v.greeting)
        }
    }

    @Test
    fun boundIgnoresSoloModeFlag() {
        val v = heroView(bound, soloMode = true, pendingPartnerName = null)
        assertEquals(HeroView.Bound(303, "azhe", greeting = true), v)
    }

    @Test
    fun todayNotArrivedYetIsWaitingNotZeroDays() {
        assertEquals(HeroView.Waiting, heroView(null, soloMode = false, pendingPartnerName = null))
        assertEquals(HeroView.Waiting, heroView(null, soloMode = true, pendingPartnerName = null))
    }

    @Test
    fun unboundAccountStaysSolo() {
        val v = heroView(TodaySummary(bound = false, recordedDays = 4), soloMode = true, pendingPartnerName = null)
        assertEquals(HeroView.Solo(days = 4, soloMode = true, pendingPartnerName = null), v)
    }

    @Test
    fun todayFailedWithNoDataIsFailedNotZeroDaysOrSolo() {
        assertEquals(HeroView.Failed, heroView(null, soloMode = false, pendingPartnerName = null, failed = true))
        assertEquals(HeroView.Failed, heroView(null, soloMode = true, pendingPartnerName = "ta", failed = true))
    }

    @Test
    fun oldDataWinsOverFailedFlag() {
        val v = heroView(bound, soloMode = false, pendingPartnerName = null, failed = true)
        assertEquals(HeroView.Bound(303, "azhe", greeting = true), v)
    }
}
