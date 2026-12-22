package com.union.core.data

import android.content.Context
import com.union.core.network.SessionStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

/**
 * 冷启动先上屏用的本地快照（先显示上次的内容，再联网刷新）。
 * 存在 filesDir/swr-cache/<uid>/<scope>.json，按账号隔离；换号时由 AuthRepository.claimCache 清掉旧号的目录。
 * 只放首屏需要的小块数据（今天聚合、我的资料等），时间轴条目仍在 Room。
 */
@Singleton
class CacheStore internal constructor(
    private val root: File,
    private val uid: suspend () -> String?,
    private val clearImages: () -> Unit = {},
) {
    @Inject constructor(@ApplicationContext ctx: Context, session: SessionStore) :
        this(File(ctx.filesDir, "swr-cache"), { session.uid() }, {
            // Coil 默认不理会 no-store，私密照片会落进磁盘缓存：换号时一并清掉
            kotlin.runCatching {
                val loader = coil3.SingletonImageLoader.get(ctx)
                loader.memoryCache?.clear()
                loader.diskCache?.clear()
            }
        })

    suspend fun <T> read(scope: String, ser: KSerializer<T>): T? {
        val dir = userDir() ?: return null
        return withContext(Dispatchers.IO) { SnapshotFiles.read(dir, scope, ser, System.currentTimeMillis()) }
    }

    suspend fun <T> write(scope: String, ser: KSerializer<T>, value: T) {
        val dir = userDir() ?: return
        withContext(Dispatchers.IO) { runCatching { SnapshotFiles.write(dir, scope, ser, value, System.currentTimeMillis()) } }
    }

    suspend fun remove(scope: String) {
        val dir = userDir() ?: return
        withContext(Dispatchers.IO) { File(dir, "${SnapshotFiles.safe(scope)}.json").delete() }
    }

    /** 换号：清掉除 keepUid 以外所有账号的快照和图片缓存（keepUid 为 null 时全清）。 */
    suspend fun clearOthers(keepUid: String?) = withContext(Dispatchers.IO) {
        root.listFiles()?.forEach { if (it.name != keepUid) it.deleteRecursively() }
        clearImages()
    }

    private suspend fun userDir(): File? {
        val u = uid()?.takeIf { SAFE.matches(it) } ?: return null
        return File(root, u)
    }

    private companion object {
        val SAFE = Regex("[A-Za-z0-9_-]{1,64}")
    }
}

/** 快照文件的读写规则（纯 JVM，便于单测）。 */
internal object SnapshotFiles {
    const val VERSION = 1
    const val MAX_FILE_BYTES = 512 * 1024
    const val MAX_DIR_BYTES = 5L * 1024 * 1024
    const val TTL_MS = 30L * 24 * 3600 * 1000

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = false }

    @Serializable
    private data class Envelope(val v: Int, val at: Long, val data: JsonElement)

    /** 作用域名会拼进文件名：只留安全字符，防止 `/`、`..` 逃出账号目录。 */
    fun safe(scope: String): String = scope.replace(Regex("[^A-Za-z0-9_.-]"), "_").replace("..", "_").take(120)

    fun <T> read(dir: File, scope: String, ser: KSerializer<T>, now: Long): T? {
        val f = File(dir, "${safe(scope)}.json")
        if (!f.isFile) return null
        return runCatching {
            val env = json.decodeFromString(Envelope.serializer(), f.readText())
            if (env.v != VERSION || now - env.at > TTL_MS) null else json.decodeFromJsonElement(ser, env.data)
        }.getOrElse {
            // 坏文件或结构变了：删掉，下次联网重写
            f.delete()
            null
        }
    }

    fun <T> write(dir: File, scope: String, ser: KSerializer<T>, value: T, now: Long) {
        val text = json.encodeToString(Envelope.serializer(), Envelope(VERSION, now, json.encodeToJsonElement(ser, value)))
        val bytes = text.toByteArray()
        if (bytes.size > MAX_FILE_BYTES) return
        dir.mkdirs()
        val name = safe(scope)
        // 每次写用独立临时文件，同一作用域并发写不会互相踩；失败时清掉临时文件
        val tmp = File(dir, "$name.json.${System.nanoTime()}.tmp")
        try {
            tmp.writeBytes(bytes)
            val target = File(dir, "$name.json")
            if (!tmp.renameTo(target)) {
                target.delete()
                tmp.renameTo(target)
            }
        } finally {
            tmp.delete()
        }
        trim(dir)
    }

    private fun trim(dir: File) {
        val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".json") }?.sortedBy { it.lastModified() } ?: return
        var total = files.sumOf { it.length() }
        for (f in files) {
            if (total <= MAX_DIR_BYTES) break
            total -= f.length()
            f.delete()
        }
    }
}
