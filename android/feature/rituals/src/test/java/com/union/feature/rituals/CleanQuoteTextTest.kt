package com.union.feature.rituals

import org.junit.Assert.assertEquals
import org.junit.Test

class CleanQuoteTextTest {
    @Test fun stripsLeadingLabels() {
        assertEquals("今天的晚霞很好看", cleanQuoteText("问：今天的晚霞很好看"))
        assertEquals("想你了", cleanQuoteText("我：想你了"))
        assertEquals("好", cleanQuoteText(" 答: 好 "))
    }

    @Test fun keepsOrdinaryText() {
        assertEquals("我们去海边吧", cleanQuoteText("我们去海边吧"))
        assertEquals("问题不大", cleanQuoteText("问题不大"))
    }
}
