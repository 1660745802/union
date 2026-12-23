package com.union.core.network

import com.union.core.network.dto.RandomEntry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test

class RandomEntryDtoTest {
    @Test
    fun decodesFullSerializedRandomEntry() {
        val raw = """
            {
              "entry": {
                "uid": "e-1",
                "kind": "memo",
                "author": { "uid": "u-1", "username": "alice", "nickname": "阿璃" },
                "visibility": "couple",
                "title": "晚风",
                "content": "海边散步",
                "occurred_at": 1766000000,
                "author_uid": "u-1",
                "author_name": "阿璃"
              }
            }
        """.trimIndent()
        val parsed = UnionJson.decodeFromString(RandomEntry.serializer(), raw)
        assertNotNull(parsed.entry)
        assertEquals("e-1", parsed.entry!!.uid)
        assertEquals("阿璃", parsed.entry!!.author.nickname)
        assertEquals("海边散步", parsed.entry!!.content)
    }

    @Test
    fun decodesLegacyRandomEntryWithoutAuthorObject() {
        val raw = """
            {
              "entry": {
                "uid": "e-legacy",
                "kind": "memo",
                "title": "",
                "content": "旧接口字段",
                "occurred_at": 1766000000,
                "author_uid": "u-1",
                "author_name": "阿璃"
              }
            }
        """.trimIndent()
        val parsed = UnionJson.decodeFromString(RandomEntry.serializer(), raw)
        assertNotNull(parsed.entry)
        assertEquals("e-legacy", parsed.entry!!.uid)
        assertEquals("", parsed.entry!!.author.uid)
    }
}
