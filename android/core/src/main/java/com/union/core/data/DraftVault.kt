package com.union.core.data

import kotlinx.serialization.json.Json

/** 最小键值存储契约（生产用 SharedPreferences，单测用内存 Map）。 */
interface KeyValueStore {
    fun get(key: String): String?
    fun put(key: String, value: String)
    fun remove(key: String)
}

/**
 * 发布器草稿按账号隔离：键是 `draft:<uid>`，只读写当前登录账号那一份。
 * uid 为空（未登录或还没拿到）时不读不写，绝不退回到别人的草稿。
 * 退出登录不删自己的草稿；旧版的全局草稿（键 `draft`）升级后第一次启动直接丢弃，不迁移给任何人。
 */
class DraftVault(
    private val kv: KeyValueStore,
    private val json: Json = Json { ignoreUnknownKeys = true; encodeDefaults = true },
) {
    fun load(uid: String?): ComposerDraft? {
        val key = keyFor(uid) ?: return null
        return runCatching { kv.get(key)?.let { json.decodeFromString(ComposerDraft.serializer(), it) } }.getOrNull()
    }

    fun save(uid: String?, draft: ComposerDraft) {
        val key = keyFor(uid) ?: return
        if (draft.isEmpty) kv.remove(key) else kv.put(key, json.encodeToString(ComposerDraft.serializer(), draft))
    }

    fun clear(uid: String?) {
        keyFor(uid)?.let(kv::remove)
    }

    /** 丢弃旧版全局草稿并返回它（调用方据此清理遗留的本地图片），不迁移给任何账号。 */
    fun discardLegacy(): ComposerDraft? {
        val raw = kv.get(LEGACY_KEY) ?: return null
        kv.remove(LEGACY_KEY)
        return runCatching { json.decodeFromString(ComposerDraft.serializer(), raw) }.getOrNull()
    }

    private fun keyFor(uid: String?): String? = uid?.takeIf { it.isNotBlank() }?.let { "$PREFIX$it" }

    companion object {
        const val LEGACY_KEY = "draft"
        const val PREFIX = "draft:"
    }
}
