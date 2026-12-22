package com.union.core.data

import java.io.File
import java.security.MessageDigest

/** App 内更新的纯策略：不碰 Android 框架，便于单测。 */
object UpdatePolicy {
    /** 回前台或冷启动时查更新，两次之间至少隔这么久；短一点，新版本发布后下次打开就能看到。 */
    const val CHECK_INTERVAL_MS: Long = 10L * 60 * 1000

    fun isNewer(remoteCode: Long, localCode: Long): Boolean = remoteCode > localCode

    /** 上次检查时间为 0 表示没查过；手机时钟被往回拨时也放行，避免永远不再检查。 */
    fun shouldCheck(lastCheckedAtMs: Long, nowMs: Long, intervalMs: Long = CHECK_INTERVAL_MS): Boolean =
        lastCheckedAtMs <= 0L || nowMs < lastCheckedAtMs || nowMs - lastCheckedAtMs >= intervalMs

    fun apkFileName(versionCode: Long): String = "union-$versionCode.apk"

    /**
     * 把服务端给的 url 拼成可下载地址。服务端根地址取自当前设置的 baseUrl（可能带 /api/v1）。
     * 相对路径拼到根上；绝对地址只接受和当前服务器同源的，别的主机一律不下。
     */
    fun resolveUrl(baseUrl: String, url: String): String? {
        val origin = originOf(baseUrl) ?: return null
        val u = url.trim()
        if (u.startsWith("/")) return origin + u
        val uo = originOf(u) ?: return null
        return if (uo.equals(origin, ignoreCase = true)) u else null
    }

    private fun originOf(raw: String): String? {
        val m = Regex("^(https?)://([^/?#]+)", RegexOption.IGNORE_CASE).find(raw.trim()) ?: return null
        return "${m.groupValues[1].lowercase()}://${m.groupValues[2].lowercase()}"
    }

    fun sha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun sha256Matches(expected: String, actual: String): Boolean =
        expected.isNotBlank() && expected.trim().equals(actual.trim(), ignoreCase = true)

    /** 已下载的文件可直接装：存在、大小对得上（服务端给了 size 时）、sha256 一致。 */
    fun isVerified(file: File, release: com.union.core.network.dto.AppRelease): Boolean =
        file.isFile && (release.size <= 0L || file.length() == release.size) && sha256Matches(release.sha256, sha256Hex(file))
}
