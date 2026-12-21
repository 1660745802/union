package com.union.feature.play

import org.junit.Assert.assertEquals
import org.junit.Test

class MiniappIconKindTest {
    @Test fun emptyAndDataSentinelFallBackToLetter() {
        assertEquals(MiniappIconKind.None, miniappIconKind(""))
        assertEquals(MiniappIconKind.None, miniappIconKind("data"))
    }

    @Test fun imagePathsAreImages() {
        assertEquals(MiniappIconKind.Image, miniappIconKind("icon.png"))
        assertEquals(MiniappIconKind.Image, miniappIconKind("assets/Logo.JPG"))
    }

    @Test fun shortTextIsEmoji() {
        assertEquals(MiniappIconKind.Emoji, miniappIconKind("🎡"))
    }

    @Test fun otherPathsAreNotEmoji() {
        assertEquals(MiniappIconKind.None, miniappIconKind("assets/icon"))
    }
}
