package com.union.android.widget

import com.union.core.data.WidgetStateResolver
import com.union.core.network.dto.WidgetEvent
import com.union.core.network.dto.WidgetPhoto
import com.union.core.network.dto.WidgetSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetStateResolverTest {

    @Test
    fun signedInWithCachedSummaryDisplaysCacheOnNetworkFailure() {
        val cached = WidgetSummary(
            bound = true,
            partnerName = "阿哲",
            dayNumber = 367,
            nextEvent = WidgetEvent(title = "一起去看海", date = "2027-01-07", daysLeft = 17),
            recordedDays = 18,
        )
        val resolved = WidgetStateResolver.resolve(
            signedIn = true,
            cachedSummary = cached,
            photoAvailable = false,
        )
        assertTrue(resolved.signedIn)
        assertNotNull(resolved.summary)
        assertEquals(367, resolved.summary?.dayNumber)
        assertEquals("阿哲", resolved.summary?.partnerName)
        assertFalse(resolved.hasPhoto)
    }

    @Test
    fun signedOutNeverLeaksCachedSummary() {
        val cached = WidgetSummary(bound = true, partnerName = "阿哲", dayNumber = 367)
        val resolved = WidgetStateResolver.resolve(
            signedIn = false,
            cachedSummary = cached,
            photoAvailable = true,
        )
        assertFalse(resolved.signedIn)
        assertNull(resolved.summary)
        assertFalse(resolved.hasPhoto)
    }
}
