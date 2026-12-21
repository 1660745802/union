package com.union.core.network

import android.content.Context

/** M2 导出冷却：与服务端 10 分钟限流窗口保持一致，避免冷却内重复点导出触发 429。 */
object ExportCooldown {
    const val COOLDOWN_MS = 10 * 60 * 1000L
    private const val PREFS_NAME = "union_export_cooldown"
    private const val KEY_PREFIX = "last_export_at_"

    fun remainingMs(lastExportAtMs: Long, nowMs: Long = System.currentTimeMillis()): Long {
        if (lastExportAtMs <= 0L) return 0L
        return (lastExportAtMs + COOLDOWN_MS - nowMs).coerceIn(0L, COOLDOWN_MS)
    }

    fun isInCooldown(lastExportAtMs: Long, nowMs: Long = System.currentTimeMillis()): Boolean =
        remainingMs(lastExportAtMs, nowMs) > 0L

    /** 冷却剩余分钟数：仍在冷却内时向上取整至少 1 分钟，已结束返回 0。 */
    fun remainingMinutes(lastExportAtMs: Long, nowMs: Long = System.currentTimeMillis()): Int {
        val rem = remainingMs(lastExportAtMs, nowMs)
        if (rem <= 0L) return 0
        return ((rem + 59_999L) / 60_000L).toInt().coerceAtLeast(1)
    }

    fun formatCooldownLabel(lastExportAtMs: Long, nowMs: Long = System.currentTimeMillis()): String? {
        val mins = remainingMinutes(lastExportAtMs, nowMs)
        return if (mins > 0) "${mins} 分钟后可再导出" else null
    }

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun readLastExportAt(ctx: Context, userKey: String): Long =
        prefs(ctx).getLong(KEY_PREFIX + userKey, 0L)

    fun markExportedNow(ctx: Context, userKey: String, nowMs: Long = System.currentTimeMillis()) {
        prefs(ctx).edit().putLong(KEY_PREFIX + userKey, nowMs).apply()
    }
}
