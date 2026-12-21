package com.union.android.widget

import com.union.core.network.dto.WidgetEvent
import com.union.core.network.dto.WidgetPhoto
import com.union.core.network.dto.WidgetSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UnionWidget1x2Test {

    @Test
    fun bound1x2ResolvesSummaryAndPhotoState() {
        val summary = WidgetSummary(
            bound = true,
            partnerName = "阿哲",
            dayNumber = 366,
            nextEvent = WidgetEvent(title = "一起去看海", date = "2027-01-07", daysLeft = 17),
            recordedDays = 18,
            photo = WidgetPhoto(uid = "p1", url = "/attachments/p1", from = "azhe", entryUid = "e1"),
        )
        val resolved = UnionWidget().resolveSnapshot(
            signedIn = true,
            cachedSummary = summary,
            hasPhotoFile = true,
        )
        assertTrue(resolved.signedIn)
        assertTrue(resolved.hasPhoto)
        assertNotNull(resolved.summary)
        assertEquals(366, resolved.summary?.dayNumber)
        assertEquals("一起去看海", resolved.summary?.nextEvent?.title)
        assertEquals(17, resolved.summary?.nextEvent?.daysLeft)
    }

    @Test
    fun loggedOut1x2NeverExposesCachedSummaryOrPhoto() {
        val summary = WidgetSummary(bound = true, partnerName = "阿哲", dayNumber = 366)
        val resolved = UnionWidget().resolveSnapshot(
            signedIn = false,
            cachedSummary = summary,
            hasPhotoFile = true,
        )
        assertFalse(resolved.signedIn)
        assertFalse(resolved.hasPhoto)
        assertNull(resolved.summary)
    }

    @Test
    fun solo1x2UsesRecordedDaysWithoutCrashing() {
        val summary = WidgetSummary(bound = false, recordedDays = 7)
        val resolved = UnionWidget().resolveSnapshot(
            signedIn = true,
            cachedSummary = summary,
            hasPhotoFile = false,
        )
        assertTrue(resolved.signedIn)
        assertFalse(resolved.hasPhoto)
        assertEquals(7, resolved.summary?.recordedDays)
        assertFalse(resolved.summary!!.bound)
    }
}
