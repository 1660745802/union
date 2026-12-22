package com.union.core.data

import com.union.core.network.dto.GreetingDay
import com.union.core.network.dto.TodayGreetings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GreetingsTest {
    @Test
    fun `18点前为早安 18点后为晚安`() {
        assertEquals("morning", greetingUi(TodayGreetings(), 0).kind)
        assertEquals("morning", greetingUi(TodayGreetings(), 17).kind)
        assertEquals("night", greetingUi(TodayGreetings(), 18).kind)
        assertEquals("晚安", greetingUi(TodayGreetings(), 23).label)
    }

    @Test
    fun `四种回执文案与完成态`() {
        val empty = greetingUi(TodayGreetings(), 9, "阿哲")
        assertEquals("早安", empty.text)
        assertEquals("说一句", empty.actionHint)
        assertFalse(empty.done)

        val partnerOnly = greetingUi(TodayGreetings(partner = GreetingDay(morning_at = 100)), 9, "阿哲")
        assertEquals("早安 · 阿哲 说过了", partnerOnly.text)
        assertTrue(partnerOnly.partnerDone)
        assertFalse(partnerOnly.done)

        val meOnly = greetingUi(TodayGreetings(me = GreetingDay(morning_at = 100)), 9)
        assertEquals("早安 · 等 ta 也来一句", meOnly.text)
        assertEquals("✓", meOnly.actionHint)
        assertTrue(meOnly.done)

        val both = greetingUi(TodayGreetings(me = GreetingDay(night_at = 1), partner = GreetingDay(night_at = 2)), 20)
        assertEquals("晚安 · 你们都说了", both.text)
        assertTrue(both.done && both.partnerDone)
    }

    @Test
    fun `未绑定时无 partner 不显示对方说过`() {
        val ui = greetingUi(TodayGreetings(me = GreetingDay(morning_at = 1), partner = null), 9, "阿哲")
        assertEquals("早安 · 等 ta 也来一句", ui.text)
        assertFalse(ui.partnerDone)
    }
}
