package com.union.feature.me

import com.union.core.network.dto.InviteCode
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneOffset

class InviteStatusTextTest {
    private val zone = ZoneOffset.UTC

    @Test
    fun openInviteUsesFormattedExpiryWithYearWhenNotCurrent() {
        // 2026-12-28 00:00:00 UTC -> 1798416000
        val sec = LocalDate.parse("2026-12-28").atStartOfDay(zone).toEpochSecond()
        val text = inviteStatusText(InviteCode(status = "open", expiresAt = sec), LocalDate.parse("2026-12-21"), zone)
        assertEquals("12月28日 周一 前有效", text)
    }

    @Test
    fun crossYearExpiryIncludesYear() {
        val sec = LocalDate.parse("2027-01-05").atStartOfDay(zone).toEpochSecond()
        val text = inviteStatusText(InviteCode(status = "open", expiresAt = sec), LocalDate.parse("2026-12-31"), zone)
        assertEquals("2027年1月5日 周二 前有效", text)
    }

    @Test
    fun usedExpiredAndNoExpiry() {
        val today = LocalDate.parse("2026-12-21")
        assertEquals("已经有人用了", inviteStatusText(InviteCode(status = "used"), today, zone))
        assertEquals("过期了", inviteStatusText(InviteCode(status = "expired"), today, zone))
        assertEquals("一直有效", inviteStatusText(InviteCode(status = "open", expiresAt = null), today, zone))
    }
}
