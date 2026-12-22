package com.union.core.data

import android.content.Context
import android.net.Uri
import android.webkit.MimeTypeMap
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** 离线不是错误：缩略图不画重试圈，提示用次墨小字。旧草稿里的「离线…」同样按离线处理。 */
const val OFFLINE_IMAGE_NOTE = "现在没网，记下后会自动发出"
fun isOfflineImageNote(msg: String?): Boolean = msg != null && (msg == OFFLINE_IMAGE_NOTE || msg.startsWith("离线"))

/** 发布器里的一张图：先拷到本地私有目录，在线时立即上传；uid 非空 = 已上传。 */
@Serializable
data class ComposerImage(
    val path: String,
    val uid: String? = null,
    val uploading: Boolean = false,
    val error: String? = null,
)

/** 发布器草稿（P-C4）：本地自动保存，发布成功后清除。 */
@Serializable
data class ComposerDraft(
    val content: String = "",
    val visibility: String? = null,
    val capsule: Boolean = false,
    /** 胶囊封存天数（相对发布时刻，默认 30 天后 09:00，ANDROID §3）。 */
    val capsuleDays: Int = 30,
    val images: List<ComposerImage> = emptyList(),
    /** 心情（一个 emoji，可空）与地点名（手填，不取定位，可空）。 */
    val mood: String? = null,
    val place: String? = null,
) {
    val isEmpty: Boolean get() = content.isBlank() && images.isEmpty()
}

/**
 * 本地媒体与草稿：
 *  - [importUri] / [importStream] / [importFile] 把相册选中、系统分享或多选写草稿带入的图片流拷到
 *    `filesDir/compose-media`，进程被杀、冷启动或离线排队都不丢；
 *  - 草稿存在 SharedPreferences（单条，只存文本与本地路径，不含令牌）。
 */
@Singleton
class ComposeMedia @Inject constructor(
    @ApplicationContext private val context: Context,
    private val session: com.union.core.network.SessionStore,
) {
    val dir: File get() = File(context.filesDir, "compose-media").apply { mkdirs() }
    private val prefs get() = context.getSharedPreferences("union_composer", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val vault = DraftVault(object : KeyValueStore {
        override fun get(key: String): String? = prefs.getString(key, null)
        override fun put(key: String, value: String) { prefs.edit().putString(key, value).apply() }
        override fun remove(key: String) { prefs.edit().remove(key).apply() }
    })

    init {
        // 升级后第一次启动：旧的全局草稿直接丢弃（连同它引用的本地图片），不迁移给任何账号。
        vault.discardLegacy()?.let { old -> delete(old.images.map { it.path }) }
    }

    suspend fun importUri(uri: Uri): File = withContext(Dispatchers.IO) {
        // 安全边界：绝不接受来自外部 Intent 的 file:// URI，避免以本应用 UID 读取私有目录（如 DataStore Token / SQLite 数据库）
        if (uri.scheme != "content") throw IOException("不支持的图片来源")
        val resolver = context.contentResolver
        val mime = runCatching { resolver.getType(uri) }.getOrNull()
        if (mime != null && !mime.startsWith("image/")) throw IOException("只支持图片")
        val stream = resolver.openInputStream(uri) ?: throw IOException("没读出这张图，换一张试试")
        stream.use { input ->
            val buffered = java.io.BufferedInputStream(input)
            buffered.mark(32)
            val header = ByteArray(16)
            val read = buffered.read(header)
            buffered.reset()
            val detectedExt = sniffImageExt(header, read) ?: throw IOException("只支持常见图片格式")
            val ext = mime?.let { MimeTypeMap.getSingleton().getExtensionFromMimeType(it) }
                ?.takeIf { it.isNotBlank() } ?: detectedExt
            importStreamLocked(buffered, ext)
        }
    }

    private fun sniffImageExt(buf: ByteArray, len: Int): String? {
        if (len >= 3 && buf[0] == 0xFF.toByte() && buf[1] == 0xD8.toByte() && buf[2] == 0xFF.toByte()) return "jpg"
        if (len >= 8 && buf[0] == 0x89.toByte() && buf[1] == 0x50.toByte() && buf[2] == 0x4E.toByte() && buf[3] == 0x47.toByte()) return "png"
        if (len >= 6 && buf[0] == 0x47.toByte() && buf[1] == 0x49.toByte() && buf[2] == 0x46.toByte() && buf[3] == 0x38.toByte()) return "gif"
        if (len >= 12 && buf[0] == 0x52.toByte() && buf[1] == 0x49.toByte() && buf[2] == 0x46.toByte() && buf[3] == 0x46.toByte() &&
            buf[8] == 0x57.toByte() && buf[9] == 0x45.toByte() && buf[10] == 0x42.toByte() && buf[11] == 0x50.toByte()
        ) return "webp"
        if (len >= 12 && buf[4] == 0x66.toByte() && buf[5] == 0x74.toByte() && buf[6] == 0x79.toByte() && buf[7] == 0x70.toByte()) return "heic"
        return null
    }

    /** 从输入流拷贝到应用私有目录 `filesDir/compose-media/`（用于已有条目多选写草稿等场景）。 */
    suspend fun importStream(input: InputStream, ext: String = "jpg"): File = withContext(Dispatchers.IO) {
        val cleanExt = ext.trim().removePrefix(".").lowercase().ifBlank { "jpg" }
        importStreamLocked(input, cleanExt)
    }

    /** 若外部文件不在 `filesDir/compose-media/` 下，则拷贝一份私有副本。 */
    suspend fun importFile(src: File, extHint: String? = null): File = withContext(Dispatchers.IO) {
        if (!src.exists()) throw IOException("图片文件不存在")
        if (isPrivateFile(src.absolutePath)) return@withContext src
        val ext = extHint?.trim()?.removePrefix(".")?.lowercase()?.ifBlank { null }
            ?: src.extension.lowercase().ifBlank { "jpg" }
        src.inputStream().use { importStreamLocked(it, ext) }
    }

    private fun importStreamLocked(input: InputStream, ext: String): File {
        val out = File(dir, UUID.randomUUID().toString() + "." + ext)
        out.outputStream().use { o ->
            val copied = input.copyTo(o)
            if (copied > MAX_BYTES) {
                out.delete()
                throw IOException("图片超过 30MB")
            }
        }
        return out
    }

    fun isPrivateFile(path: String): Boolean {
        val f = runCatching { File(path).canonicalFile }.getOrNull() ?: return false
        val base = runCatching { dir.canonicalFile }.getOrNull() ?: return false
        return f.parentFile == base
    }

    fun mimeOf(file: File): String =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream"

    /** 删除不再被草稿或待发队列引用的本地图片。 */
    fun delete(paths: Collection<String>) {
        paths.forEach { p -> runCatching { File(p).takeIf { isPrivateFile(it.path) }?.delete() } }
    }

    /** 当前登录账号的草稿；本地被系统清掉的图不再展示。没有登录账号时恒为 null。 */
    fun loadDraft(): ComposerDraft? = vault.load(session.uidBlocking())?.let { d ->
        d.copy(images = d.images.filter { it.uid != null || File(it.path).exists() }.map { it.copy(uploading = false) })
    }

    fun saveDraft(draft: ComposerDraft) = vault.save(session.uidBlocking(), draft)

    fun clearDraft() = vault.clear(session.uidBlocking())

    private companion object {
        const val KEY = "draft"
        const val MAX_BYTES = 30L * 1024 * 1024
    }
}
