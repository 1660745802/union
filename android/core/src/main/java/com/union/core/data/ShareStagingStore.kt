package com.union.core.data

import android.content.Context
import android.net.Uri
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

/** 系统分享进来的内容（文字 + 已导入本地的图片路径，最多 9 张）。 */
data class SharePayload(
    val text: String = "",
    val imageUris: List<String> = emptyList(),
    val importFailed: Int = 0,
) {
    val isEmpty: Boolean get() = text.isBlank() && imageUris.isEmpty()
}

/** 纯解析逻辑：从系统分享意图提取文本与最多 9 张图片 URI。 */
object ShareIntentParser {
    const val ACTION_SEND = "android.intent.action.SEND"
    const val ACTION_SEND_MULTIPLE = "android.intent.action.SEND_MULTIPLE"
    const val MAX_IMAGES = 9

    fun isShareAction(action: String?): Boolean =
        action == ACTION_SEND || action == ACTION_SEND_MULTIPLE

    fun parse(
        action: String?,
        text: String?,
        streamUris: List<String?>,
    ): SharePayload? {
        if (!isShareAction(action)) return null
        val cleanText = text?.trim().orEmpty()
        val cleanUris = streamUris
            .mapNotNull { it?.trim()?.takeIf(String::isNotEmpty) }
            .distinct()
            .take(MAX_IMAGES)
        val payload = SharePayload(text = cleanText, imageUris = cleanUris)
        return payload.takeUnless { it.isEmpty }
    }
}

/**
 * 暂存待进入发布器的系统分享内容：
 * - 收到分享意图后立即把 content:// 图片拷入本地私有目录，避免未登录先登录期间临时授权过期；
 * - 已登录时直接切到今天页打开发布器；未登录时先停在登录页，登录完成后自动接续打开发布器。
 */
@Singleton
class ShareStagingStore @Inject constructor(
    @ApplicationContext private val context: Context,
    private val media: ComposeMedia,
) {
    private val _staged = MutableStateFlow<SharePayload?>(null)
    val staged: StateFlow<SharePayload?> = _staged.asStateFlow()

    suspend fun stageFromUris(text: String, uris: List<Uri>) {
        val imported = mutableListOf<String>()
        var failed = 0
        uris.take(ShareIntentParser.MAX_IMAGES).forEach { uri ->
            runCatching { media.importUri(uri) }
                .onSuccess { file -> imported += file.absolutePath }
                .onFailure { failed++ }
        }
        val payload = SharePayload(
            text = text.trim(),
            imageUris = imported,
            importFailed = failed,
        )
        if (!payload.isEmpty) {
            _staged.value = payload
        }
    }

    /** 取走并清空待消费分享内容。 */
    fun consume(): SharePayload? {
        val current = _staged.value ?: return null
        _staged.value = null
        return current
    }

    fun clear(deleteFiles: Boolean = false) {
        val current = _staged.value ?: return
        _staged.value = null
        if (deleteFiles) {
            media.delete(current.imageUris)
        }
    }
}
