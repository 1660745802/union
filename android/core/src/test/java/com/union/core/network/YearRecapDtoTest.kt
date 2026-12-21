package com.union.core.network

import com.union.core.network.dto.YearRecapResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class YearRecapDtoTest {
    @Test
    fun `year recap unwraps recap envelope accurately`() {
        val json = """
            {
              "recap": {
                "year": 2026,
                "bound": true,
                "together_days": 365,
                "entry_count": 44,
                "photo_count": 13,
                "months": [{"month": 12, "count": 21}],
                "photos": ["a1", "a2", "a3"],
                "wishes_done": 12,
                "question_days": 1,
                "events": [{"uid":"e1","title":"在一起纪念日","date":"2025-12-20","kind":"anniversary","repeat":true}],
                "tags": [],
                "quote_a": {"uid":"u1","name":"小鱼","text":"测试句 A"},
                "quote_b": {"uid":"u2","name":"阿哲","text":"测试句 B"}
              }
            }
        """.trimIndent()
        val parsed = UnionJson.decodeFromString(YearRecapResult.serializer(), json).recap
        assertEquals(2026, parsed.year)
        assertTrue(parsed.bound)
        assertEquals(365, parsed.togetherDays)
        assertEquals(44, parsed.entryCount)
        assertEquals(13, parsed.photoCount)
        assertEquals(1, parsed.months.size)
        assertEquals(21, parsed.months.first().count)
        assertEquals(3, parsed.photos.size)
        assertEquals(12, parsed.wishesDone)
        assertEquals("小鱼", parsed.quoteA?.name)
        assertEquals("阿哲", parsed.quoteB?.name)
    }
}
