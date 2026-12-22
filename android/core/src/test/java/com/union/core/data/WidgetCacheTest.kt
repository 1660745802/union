package com.union.core.data

import com.union.core.network.dto.WidgetEvent
import com.union.core.network.dto.WidgetPhoto
import com.union.core.network.dto.WidgetSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class WidgetCacheTest {

    @Test
    fun loggedInWithCachedSummaryShowsCacheNotLoggedOut() {
        val dir = Files.createTempDirectory("union-widget-cache-test").toFile()
        try {
            val summary = WidgetSummary(
                bound = true,
                partnerName = "阿哲",
                dayNumber = 367,
                nextEvent = WidgetEvent(title = "一起去看海", date = "2027-01-07", daysLeft = 17),
                photo = WidgetPhoto(uid = "p1", url = "/api/v1/attachments/p1", entryUid = "e1", from = "partner"),
                recordedDays = 18,
            )
            WidgetCache.write(dir, summary, photoBytes = byteArrayOf(1, 2, 3, 4))

            // 模拟网络失败：不清缓存，小组件只读本地摘要
            val cached = WidgetCache.read(dir)
            val photoAvailable = WidgetCache.photoFile(dir).exists()
            val resolved = WidgetCache.resolve(
                signedIn = true,
                cachedSummary = cached,
                photoAvailable = photoAvailable,
            )

            assertTrue("已登录+网络失败不能掉回登录态", resolved.signedIn)
            assertNotNull(resolved.summary)
            assertEquals(367, resolved.summary?.dayNumber)
            assertEquals("阿哲", resolved.summary?.partnerName)
            assertEquals("一起去看海", resolved.summary?.nextEvent?.title)
            assertTrue(resolved.hasPhoto)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun loggedInWithoutCacheStillStaysLoggedIn() {
        val resolved = WidgetCache.resolve(
            signedIn = true,
            cachedSummary = null,
            photoAvailable = false,
        )
        assertTrue(resolved.signedIn)
        assertNull(resolved.summary)
        assertFalse(resolved.hasPhoto)
    }

    @Test
    fun loggedOutClearsCacheAndShowsLoggedOut() {
        val dir = Files.createTempDirectory("union-widget-clear-test").toFile()
        try {
            WidgetCache.write(
                dir,
                WidgetSummary(bound = false, recordedDays = 3),
                photoBytes = null,
            )
            assertNotNull(WidgetCache.read(dir))

            WidgetCache.clear(dir)
            assertNull(WidgetCache.read(dir))
            assertFalse(WidgetCache.summaryFile(dir).exists())
            assertFalse(WidgetCache.photoFile(dir).exists())

            val resolved = WidgetCache.resolve(
                signedIn = false,
                cachedSummary = WidgetCache.read(dir),
                photoAvailable = false,
            )
            assertFalse(resolved.signedIn)
            assertNull(resolved.summary)
        } finally {
            dir.deleteRecursively()
        }
    }
}
