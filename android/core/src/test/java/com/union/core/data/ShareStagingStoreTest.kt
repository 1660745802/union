package com.union.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShareStagingStoreTest {

    @Test
    fun parseIgnoresNonShareActionsAndEmptyPayload() {
        assertNull(ShareIntentParser.parse("android.intent.action.MAIN", "hello", listOf("content://a/1")))
        assertNull(ShareIntentParser.parse(ShareIntentParser.ACTION_SEND, "   ", listOf(null, "")))
    }

    @Test
    fun parseSingleSendTextAndImage() {
        val payload = ShareIntentParser.parse(
            action = ShareIntentParser.ACTION_SEND,
            text = "  今天一起看展  ",
            streamUris = listOf("content://media/1.jpg", null),
        )
        assertNotNull(payload)
        assertEquals("今天一起看展", payload!!.text)
        assertEquals(listOf("content://media/1.jpg"), payload.imageUris)
        assertFalse(payload.isEmpty)
    }

    @Test
    fun parseMultipleSendCapsAtNineAndDeduplicates() {
        val uris = (1..12).map { "content://media/$it.jpg" } + "content://media/2.jpg"
        val payload = ShareIntentParser.parse(
            action = ShareIntentParser.ACTION_SEND_MULTIPLE,
            text = "",
            streamUris = uris,
        )
        assertNotNull(payload)
        assertTrue(payload!!.imageUris.size == ShareIntentParser.MAX_IMAGES)
        assertEquals("content://media/1.jpg", payload.imageUris.first())
        assertEquals("content://media/9.jpg", payload.imageUris.last())
    }
}
