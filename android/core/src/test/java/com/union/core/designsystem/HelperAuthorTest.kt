package com.union.core.designsystem

import com.union.core.network.dto.UserBrief
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HelperAuthorTest {
    private fun user(nickname: String, isBot: Boolean? = null) =
        UserBrief(uid = "u1", username = "name", nickname = nickname, isBot = isBot)

    @Test
    fun isBotTrueWins() = assertTrue(isHelperAuthor(user("普通昵称", isBot = true)))

    @Test
    fun isBotFalseWinsOverHelperName() = assertFalse(isHelperAuthor(user(HELPER_NAME, isBot = false)))

    @Test
    fun missingFieldFallsBackToHelperName() = assertTrue(isHelperAuthor(user(HELPER_NAME)))

    @Test
    fun missingFieldAndOtherNameIsNotHelper() = assertFalse(isHelperAuthor(user("小鱼")))

    @Test
    fun nullAuthorIsNotHelper() = assertFalse(isHelperAuthor(null))
}
