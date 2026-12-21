package com.union.core.network

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ExportCooldownTest {

    @Test
    fun zeroOrExpiredHasNoCooldown() {
        assertEquals(0L, ExportCooldown.remainingMs(0L, 1_000_000L))
        assertFalse(ExportCooldown.isInCooldown(0L, 1_000_000L))
        assertNull(ExportCooldown.formatCooldownLabel(0L, 1_000_000L))

        val start = 1_000_000L
        assertFalse(ExportCooldown.isInCooldown(start, start + ExportCooldown.COOLDOWN_MS))
        assertNull(ExportCooldown.formatCooldownLabel(start, start + ExportCooldown.COOLDOWN_MS))
    }

    @Test
    fun remainingMinutesRoundsUpAndCapsAtTen() {
        val start = 10_000_000L
        assertEquals("10 分钟后可再导出", ExportCooldown.formatCooldownLabel(start, start))
        assertEquals("9 分钟后可再导出", ExportCooldown.formatCooldownLabel(start, start + 60_000L))
        assertEquals("1 分钟后可再导出", ExportCooldown.formatCooldownLabel(start, start + 9 * 60_000L + 15_000L))
        assertEquals("1 分钟后可再导出", ExportCooldown.formatCooldownLabel(start, start + ExportCooldown.COOLDOWN_MS - 1L))
        assertTrue(ExportCooldown.isInCooldown(start, start + 60_000L))
        // 时钟回拨时不超过 10 分钟
        assertEquals("10 分钟后可再导出", ExportCooldown.formatCooldownLabel(start, start - 60_000L))
    }
}
