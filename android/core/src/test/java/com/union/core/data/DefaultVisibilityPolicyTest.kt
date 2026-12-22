package com.union.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DefaultVisibilityPolicyTest {
    @Test
    fun defaultIsCoupleWhenBound() {
        assertEquals("couple", DefaultVisibilityPolicy.effective("couple", bound = true))
        assertEquals("couple", DefaultVisibilityPolicy.DEFAULT_KEY)
    }

    @Test
    fun fallsBackToPrivateWhenUnboundAndCoupleSelected() {
        assertEquals("private", DefaultVisibilityPolicy.effective("couple", bound = false))
        assertEquals("绑定后，默认就是只有我们俩", DefaultVisibilityPolicy.unboundNote("couple", bound = false))
        assertNull(DefaultVisibilityPolicy.unboundNote("couple", bound = true))
    }

    @Test
    fun preservesPublicAndRegisteredEvenWhenUnbound() {
        assertEquals("public", DefaultVisibilityPolicy.effective("public", bound = false))
        assertEquals("public", DefaultVisibilityPolicy.effective("registered", bound = false))
        assertEquals("public", DefaultVisibilityPolicy.effective("friends", bound = true))
        assertEquals("couple", DefaultVisibilityPolicy.effective("???", bound = true))
        assertNull(DefaultVisibilityPolicy.unboundNote("public", bound = false))
    }

    @Test
    fun isolatesPreferencesByAccountUid() {
        assertEquals("default_vis_u1", DefaultVisibilityPolicy.prefKey("u1"))
        assertEquals("default_vis_u2", DefaultVisibilityPolicy.prefKey("u2"))
        assertEquals("default_vis_anon", DefaultVisibilityPolicy.prefKey(null))
        assertEquals("default_vis_anon", DefaultVisibilityPolicy.prefKey("  "))
    }
}
