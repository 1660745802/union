package com.union.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class DraftVaultTest {
    private class MapStore(val map: MutableMap<String, String> = mutableMapOf()) : KeyValueStore {
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String) { map[key] = value }
        override fun remove(key: String) { map.remove(key) }
    }

    private fun draft(text: String) = ComposerDraft(content = text, visibility = "couple")

    @Test fun otherAccountNeverSeesMyDraft() {
        val vault = DraftVault(MapStore())
        vault.save("A", draft("只有 A 的悄悄话"))
        assertNull(vault.load("B"))
        assertEquals("只有 A 的悄悄话", vault.load("A")?.content)
    }

    @Test fun logoutKeepsMyDraftButHidesIt() {
        val vault = DraftVault(MapStore())
        vault.save("A", draft("没写完"))
        assertNull(vault.load(null)) // 退出登录：没有当前账号
        assertNull(vault.load(""))
        assertEquals("没写完", vault.load("A")?.content) // 同一个人再登录，草稿还在
    }

    @Test fun noAccountMeansNoReadAndNoWrite() {
        val kv = MapStore()
        val vault = DraftVault(kv)
        vault.save(null, draft("不该被存"))
        vault.save("", draft("不该被存"))
        assertEquals(0, kv.map.size)
    }

    @Test fun clearOnlyAffectsThatAccount() {
        val vault = DraftVault(MapStore())
        vault.save("A", draft("a"))
        vault.save("B", draft("b"))
        vault.clear("A")
        assertNull(vault.load("A"))
        assertNotNull(vault.load("B"))
    }

    @Test fun emptyDraftRemovesTheEntry() {
        val kv = MapStore()
        val vault = DraftVault(kv)
        vault.save("A", draft("x"))
        vault.save("A", ComposerDraft())
        assertEquals(0, kv.map.size)
    }

    @Test fun legacyGlobalDraftIsDiscardedNotMigrated() {
        val kv = MapStore(mutableMapOf(DraftVault.LEGACY_KEY to """{"content":"旧版全局草稿","visibility":"couple"}"""))
        val vault = DraftVault(kv)
        assertEquals("旧版全局草稿", vault.discardLegacy()?.content)
        assertNull(vault.discardLegacy())
        assertNull(vault.load("A"))
        assertNull(vault.load("B"))
        assertEquals(0, kv.map.size)
    }

    @Test fun corruptJsonLoadsAsNull() {
        val vault = DraftVault(MapStore(mutableMapOf("draft:A" to "{坏掉的")))
        assertNull(vault.load("A"))
    }
}
