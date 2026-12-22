package com.union.core.data

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * 「我 → 默认可见性」本地偏好存储：
 * - 按账号 uid 隔离保存，默认「情侣」（couple）；
 * - 未绑定情侣时若默认是「情侣」，实际展示与生效值回落为「仅自己可见」（private），并注明「绑定后默认情侣可见」；
 * - 发布器与「我们」页统一通过本存储读取口径。
 */
@Singleton
class DefaultVisibilityStore @Inject constructor(
    @ApplicationContext context: Context,
) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val flows = mutableMapOf<String, MutableStateFlow<String>>()

    private fun keyFor(uid: String?): String = DefaultVisibilityPolicy.prefKey(uid)

    private fun flowFor(uid: String?): MutableStateFlow<String> {
        val k = keyFor(uid)
        return synchronized(flows) {
            flows.getOrPut(k) {
                MutableStateFlow(DefaultVisibilityPolicy.normalize(prefs.getString(k, null)))
            }
        }
    }

    fun observe(uid: String?): StateFlow<String> = flowFor(uid).asStateFlow()

    fun get(uid: String?): String = flowFor(uid).value

    fun set(uid: String?, key: String) {
        if (key !in DefaultVisibilityPolicy.ALLOWED) return
        val k = keyFor(uid)
        prefs.edit().putString(k, key).apply()
        flowFor(uid).value = key
    }

    private companion object {
        const val PREFS_NAME = "union_default_visibility"
    }
}

/** 纯策略函数，便于单元测试覆盖。 */
object DefaultVisibilityPolicy {
    const val DEFAULT_KEY = "couple"
    val ALLOWED: Set<String> = setOf("couple", "private", "public")
    private val UNBOUND_ALLOWED: Set<String> = setOf("private", "public")

    fun prefKey(uid: String?): String = "default_vis_" + (uid?.takeIf { it.isNotBlank() } ?: "anon")

    /** 旧版本存过的 registered / friends 一律当作公开，其余未知值回落情侣。 */
    fun normalize(raw: String?): String = when (raw) {
        "registered", "friends" -> "public"
        in ALLOWED -> raw!!
        else -> DEFAULT_KEY
    }

    /** 当前绑定关系下实际生效的默认值（未绑定情侣时，情侣回落为私密）。 */
    fun effective(stored: String, bound: Boolean): String {
        val clean = normalize(stored)
        if (!bound && clean !in UNBOUND_ALLOWED) return "private"
        return clean
    }

    /** 未绑定情侣且用户默认选的是「情侣」时的提示文案。 */
    fun unboundNote(stored: String, bound: Boolean): String? =
        if (!bound && normalize(stored) == DEFAULT_KEY) "绑定后，默认就是只有我们俩" else null
}
