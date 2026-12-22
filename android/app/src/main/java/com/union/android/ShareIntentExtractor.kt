package com.union.android

import android.content.Intent
import android.net.Uri
import android.os.Build
import com.union.core.data.ShareIntentParser

/** 从 Android Intent 中提取系统分享的文本与图片 URI（兼容单张 SEND 与多张 SEND_MULTIPLE）。 */
object ShareIntentExtractor {
    data class RawShare(val text: String, val uris: List<Uri>)

    fun extract(intent: Intent?): RawShare? {
        if (intent == null || !ShareIntentParser.isShareAction(intent.action)) return null
        var text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
        val rawStrings = mutableListOf<String?>()

        // 1. EXTRA_STREAM（单张 Uri 或多张 ArrayList<Uri>）
        when (intent.action) {
            Intent.ACTION_SEND -> {
                streamExtra(intent)?.takeIf { it.scheme == "content" }?.let { rawStrings += it.toString() }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                streamListExtra(intent)?.filter { it.scheme == "content" }?.forEach { rawStrings += it.toString() }
            }
        }

        // 2. ClipData 兜底（部分系统相册/文件管理器仅放 ClipData）
        if (rawStrings.isEmpty()) {
            val clip = intent.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) {
                    val item = clip.getItemAt(i)
                    item.uri?.takeIf { it.scheme == "content" }?.let { rawStrings += it.toString() }
                    if (text.isBlank()) {
                        item.text?.toString()?.takeIf { it.isNotBlank() }?.let { text = it }
                    }
                }
            }
        }

        val parsed = ShareIntentParser.parse(intent.action, text, rawStrings) ?: return null
        val uris = parsed.imageUris.map(Uri::parse).filter { it.scheme == "content" }
        if (parsed.text.isBlank() && uris.isEmpty()) return null
        return RawShare(text = parsed.text, uris = uris)
    }

    private fun streamExtra(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri
        }

    private fun streamListExtra(intent: Intent): List<Uri>? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
        }
}
