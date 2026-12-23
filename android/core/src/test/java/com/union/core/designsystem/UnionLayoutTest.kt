package com.union.core.designsystem

import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UnionLayoutTest {
    @Test
    fun widthClassBreakpointsMatchCompactMediumExpanded() {
        assertEquals(UnionWidthClass.Compact, unionWidthClassFor(390.dp))
        assertEquals(UnionWidthClass.Compact, unionWidthClassFor(599.dp))
        assertEquals(UnionWidthClass.Medium, unionWidthClassFor(600.dp))
        assertEquals(UnionWidthClass.Medium, unionWidthClassFor(839.dp))
        assertEquals(UnionWidthClass.Expanded, unionWidthClassFor(840.dp))
        assertEquals(UnionWidthClass.Expanded, unionWidthClassFor(1280.dp))
    }

    @Test
    fun layoutInfoDerivedMetrics() {
        val phone = UnionLayoutInfo(UnionWidthClass.Compact, 390.dp, 844.dp)
        assertTrue(phone.isCompact)
        assertFalse(phone.isTablet)
        assertEquals(16.dp, phone.horizontalPadding)

        val padPortrait = UnionLayoutInfo(UnionWidthClass.Medium, 768.dp, 1024.dp)
        assertTrue(padPortrait.isTablet)
        assertEquals(24.dp, padPortrait.horizontalPadding)
        assertEquals(720.dp, padPortrait.readingMaxWidth)

        val padLandscape = UnionLayoutInfo(UnionWidthClass.Expanded, 1280.dp, 800.dp)
        assertTrue(padLandscape.isExpanded)
        assertEquals(28.dp, padLandscape.horizontalPadding)
        assertEquals(1080.dp, padLandscape.wideMaxWidth)
    }
}
