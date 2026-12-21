package com.union.core.designsystem

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Test

class FormatCoupleStartTest {
    @Test fun sameYearOmitsYear() {
        assertEquals("12月20日 周六", formatCoupleStart("2025-12-20", LocalDate.of(2025, 12, 21)))
    }

    @Test fun otherYearAddsYear() {
        assertEquals("2025年12月20日 周六", formatCoupleStart("2025-12-20", LocalDate.of(2026, 1, 3)))
    }

    @Test fun badInputReturnedAsIs() {
        assertEquals("abc", formatCoupleStart("abc"))
    }
}
