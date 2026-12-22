package com.union.android.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.union.android.MainActivity
import com.union.core.R as CoreR
import com.union.core.data.WidgetCache
import com.union.core.data.ResolvedWidgetState
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType
import com.union.core.network.SessionStore
import com.union.core.network.dto.WidgetSummary
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

@EntryPoint
@InstallIn(SingletonComponent::class)
interface WidgetEntryPoint {
    fun session(): SessionStore
}

/** 渲染用的快照：网络失败时用上次成功的快照（离线也有内容）。 */
private data class WidgetSnapshot(
    val summary: WidgetSummary?,
    val photo: Bitmap?,
    val signedIn: Boolean,
)

// 设计 token（DESIGN-SYSTEM §1，小组件固定浅色纸面，照片上用墨色蒙层保证对比度）
private val PAPER = Color(0xFFF6F1E7)
private val INK = Color(0xFF26231F)
private val INK2 = Color(0xFF6B6359)
private val A_INK = Color(0xFFAE4824)
private val GOLD_INK = Color(0xFF7C5D18)
private val GOLD_SOFT = Color(0xFFF6EED6)
private val SCRIM = Color(0xB817161A)

private suspend fun loadWidgetSnapshot(context: Context): WidgetSnapshot = withContext(Dispatchers.IO) {
    val ep = EntryPointAccessors.fromApplication(context.applicationContext, WidgetEntryPoint::class.java)
    val signedIn = ep.session().current() != null
    if (!signedIn) {
        WidgetCache.clear(context)
        return@withContext WidgetSnapshot(null, null, signedIn = false)
    }
    val cached = WidgetCache.read(context)
    val cachePhoto = WidgetCache.photoFile(context)
    val resolved = com.union.core.data.WidgetStateResolver.resolve(
        signedIn = true,
        cachedSummary = cached,
        photoAvailable = cachePhoto.exists(),
    )
    WidgetSnapshot(
        summary = resolved.summary,
        photo = if (resolved.hasPhoto) UnionWidget().decodeSampled(cachePhoto) else null,
        signedIn = resolved.signedIn,
    )
}

private fun loadWidgetSnapshotFallback(context: Context): WidgetSnapshot {
    val ep = runCatching {
        EntryPointAccessors.fromApplication(context.applicationContext, WidgetEntryPoint::class.java)
    }.getOrNull()
    val signedIn = runCatching { ep?.session()?.currentBlocking() != null }.getOrDefault(false)
    val cached = if (signedIn) WidgetCache.read(context) else null
    val photoFile = WidgetCache.photoFile(context)
    val resolved = com.union.core.data.WidgetStateResolver.resolve(
        signedIn = signedIn,
        cachedSummary = cached,
        photoAvailable = photoFile.exists(),
    )
    return WidgetSnapshot(
        summary = resolved.summary,
        photo = if (resolved.hasPhoto) UnionWidget().decodeSampled(photoFile) else null,
        signedIn = resolved.signedIn,
    )
}

class UnionWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(DpSize(110.dp, 110.dp), DpSize(250.dp, 110.dp)))

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snap = runCatching { loadWidgetSnapshot(context) }.getOrElse { loadWidgetSnapshotFallback(context) }
        provideContent { WidgetContent(snap) }
    }

    /** 小组件位图走 Binder，有大小上限：缩到最长边 ≤ 480px。 */
    fun decodeSampled(file: File): Bitmap? {
        if (!file.exists()) return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 480) sample *= 2
        return BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
    }

    internal fun resolveSnapshot(
        signedIn: Boolean,
        cachedSummary: WidgetSummary?,
        hasPhotoFile: Boolean,
    ): ResolvedWidgetState = WidgetCache.resolve(signedIn, cachedSummary, hasPhotoFile)

    companion object {
        /** App 退到后台、发布或登录状态变更后调用，让桌面尽快看到新内容。 */
        suspend fun refresh(context: Context) {
            runCatching { UnionWidget().updateAll(context) }
            runCatching { UnionWidget1x2().updateAll(context) }
        }
    }
}

/** P-C3：1×2 紧凑竖条小组件。 */
class UnionWidget1x2 : GlanceAppWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(DpSize(80.dp, 160.dp)))

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snap = runCatching { loadWidgetSnapshot(context) }.getOrElse { loadWidgetSnapshotFallback(context) }
        provideContent { Compact1x2Content(snap) }
    }
}

class UnionWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = UnionWidget()
}

class UnionWidget1x2Receiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = UnionWidget1x2()
}

@Composable
private fun WidgetContent(snap: WidgetSnapshot) {
    val sz = LocalSize.current
    val wide = sz.width >= 250.dp && sz.width >= sz.height * 1.5f
    val s = snap.summary
    val desc = when {
        !snap.signedIn -> "并集：打开并集登录"
        s == null -> "并集：今天开始记录"
        s.bound -> buildString {
            s.dayNumber?.let { append("在一起第 $it 天") }
            s.nextEvent?.let { append("，${it.title}还有 ${it.daysLeft} 天") }
            if (s.photo != null) append("，${s.partnerName ?: "ta"} 的最新照片")
        }
        else -> if (s.photo != null) "单人模式，我的最近照片，已记录 ${s.recordedDays} 天" else "并集：今天开始记录，已记录 ${s.recordedDays} 天"
    }
    Box(
        GlanceModifier
            .fillMaxSize()
            .cornerRadius(22.dp)
            .background(PAPER)
            .clickable(actionStartActivity<MainActivity>())
            .semantics { contentDescription = desc },
    ) {
        when {
            !snap.signedIn -> LoggedOutView()
            s == null -> SoloEmptyView(recordedDays = 0)
            s.bound -> BoundView(s = s, photo = snap.photo, wide = wide)
            else -> if (snap.photo != null) SoloPhotoView(s = s, photo = snap.photo!!, wide = wide) else SoloEmptyView(recordedDays = s.recordedDays)
        }
    }
}

@Composable
private fun CenteredEmptyLayout(
    title: String,
    headline: String,
    headlineColor: Color,
    sub: String,
    wide: Boolean = false,
    extraLine: String? = null,
) {
    // 平板桌面按缩放比渲染，插画按卡片约 40% 宽（146dp）给足视觉占比
    val imageSize = if (wide) 146.dp else 136.dp
    Row(GlanceModifier.fillMaxSize().padding(UnionSpacing.x14), verticalAlignment = Alignment.CenterVertically) {
        Column(
            GlanceModifier.defaultWeight().fillMaxHeight(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Image(
                provider = ImageProvider(CoreR.drawable.widget_empty),
                contentDescription = null,
                modifier = GlanceModifier.size(imageSize),
            )
            Spacer(GlanceModifier.height(8.dp))
            Text(title, style = TextStyle(color = ColorProvider(INK), fontSize = UnionType.titleXL, fontWeight = FontWeight.Bold))
            Spacer(GlanceModifier.height(4.dp))
            Text(
                headline,
                style = TextStyle(color = ColorProvider(headlineColor), fontSize = UnionType.title1, fontWeight = FontWeight.Bold),
                maxLines = 1,
            )
            Spacer(GlanceModifier.height(4.dp))
            Text(
                sub,
                style = TextStyle(color = ColorProvider(INK2), fontSize = UnionType.body, fontWeight = FontWeight.Medium),
                maxLines = if (wide) 2 else 1,
            )
        }
        if (wide && !extraLine.isNullOrBlank()) {
            Column(
                GlanceModifier.defaultWeight().fillMaxHeight().padding(start = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(extraLine, style = TextStyle(color = ColorProvider(GOLD_INK), fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium), maxLines = 2)
            }
        }
    }
}

@Composable
private fun LoggedOutView() {
    CenteredEmptyLayout(
        title = "并集",
        headline = "打开并集登录",
        headlineColor = A_INK,
        sub = "两个人的共同空间 · 点此进入",
    )
}

@Composable
private fun SoloEmptyView(recordedDays: Int) {
    CenteredEmptyLayout(
        title = "并集",
        headline = if (recordedDays > 0) "已记录 $recordedDays 天" else "今天开始记录",
        headlineColor = INK,
        sub = "和 ta 一起用 · 点这里绑定",
    )
}

@Composable
private fun SoloPhotoView(s: WidgetSummary, photo: Bitmap, wide: Boolean) {
    val headline = if (s.recordedDays > 0) "已记录 ${s.recordedDays} 天" else "今天开始记录"
    val sub = "和 ta 一起用 · 点这里绑定"
    if (wide) {
        Row(GlanceModifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
            Image(
                provider = ImageProvider(photo),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = GlanceModifier.width(124.dp).fillMaxHeight(),
            )
            Column(
                GlanceModifier.defaultWeight().fillMaxHeight().padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("我的 · $headline", style = TextStyle(color = ColorProvider(INK), fontSize = UnionType.titleXL, fontWeight = FontWeight.Bold), maxLines = 1)
                Spacer(GlanceModifier.height(6.dp))
                Text(sub, style = TextStyle(color = ColorProvider(A_INK), fontSize = UnionType.bodyXL, fontWeight = FontWeight.Medium), maxLines = 2)
            }
        }
    } else {
        Box(GlanceModifier.fillMaxSize()) {
            Image(
                provider = ImageProvider(photo),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = GlanceModifier.fillMaxSize(),
            )
            Column(
                GlanceModifier.fillMaxSize().padding(UnionSpacing.x10),
                verticalAlignment = Alignment.Bottom,
            ) {
                Column(
                    GlanceModifier.fillMaxWidth().background(SCRIM).cornerRadius(14.dp).padding(horizontal = 12.dp, vertical = 10.dp),
                ) {
                    Text(headline, style = TextStyle(color = ColorProvider(Color.White), fontSize = UnionType.title1, fontWeight = FontWeight.Bold), maxLines = 1)
                    Spacer(GlanceModifier.height(3.dp))
                    Text(sub, style = TextStyle(color = ColorProvider(GOLD_SOFT), fontSize = UnionType.body, fontWeight = FontWeight.Medium), maxLines = 1)
                }
            }
        }
    }
}

@Composable
private fun BoundView(s: WidgetSummary, photo: Bitmap?, wide: Boolean) {
    val dayText = s.dayNumber?.let { "在一起第 $it 天" } ?: "我们"
    val eventText = s.nextEvent?.let {
        if (it.daysLeft == 0) "今天是${it.title}" else "${it.title} · 还有 ${it.daysLeft} 天"
    }
    val who = s.partnerName ?: "ta"
    val sep = if (who.all { it.code > 127 }) "" else " "
    if (photo == null) {
        CenteredEmptyLayout(
            title = dayText,
            headline = eventText ?: "我们的一页",
            headlineColor = GOLD_INK,
            sub = "${who}${sep}发照片后会出现在这里",
            wide = wide,
        )
    } else if (wide) {
        val caption = if (!s.photo?.caption.isNullOrBlank()) {
            "$who：${s.photo!!.caption}"
        } else {
            "${who}${sep}的最新一页"
        }
        Row(GlanceModifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
            Image(
                provider = ImageProvider(photo),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = GlanceModifier.width(124.dp).fillMaxHeight(),
            )
            Column(
                GlanceModifier.defaultWeight().fillMaxHeight().padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    dayText,
                    style = TextStyle(
                        color = ColorProvider(INK),
                        fontSize = UnionType.head,
                        fontWeight = FontWeight.Bold,
                        fontFamily = androidx.glance.text.FontFamily.Serif,
                    ),
                    maxLines = 1,
                )
                if (eventText != null) {
                    Spacer(GlanceModifier.height(8.dp))
                    Text(eventText, style = TextStyle(color = ColorProvider(GOLD_INK), fontSize = UnionType.title3, fontWeight = FontWeight.Medium), maxLines = 1)
                }
                Spacer(GlanceModifier.height(8.dp))
                Text(caption, style = TextStyle(color = ColorProvider(INK2), fontSize = UnionType.bodyXL), maxLines = 1)
            }
        }
    } else {
        Box(GlanceModifier.fillMaxSize()) {
            Image(
                provider = ImageProvider(photo),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = GlanceModifier.fillMaxSize(),
            )
            Column(
                GlanceModifier.fillMaxSize().padding(UnionSpacing.x10),
                verticalAlignment = Alignment.Bottom,
            ) {
                Column(
                    GlanceModifier.fillMaxWidth().background(SCRIM).cornerRadius(14.dp).padding(horizontal = 12.dp, vertical = 10.dp),
                ) {
                    Text(dayText, style = TextStyle(color = ColorProvider(Color.White), fontSize = UnionType.title1, fontWeight = FontWeight.Bold), maxLines = 1)
                    if (eventText != null) {
                        Spacer(GlanceModifier.height(3.dp))
                        Text(eventText, style = TextStyle(color = ColorProvider(GOLD_SOFT), fontSize = UnionType.body, fontWeight = FontWeight.Medium), maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable
private fun Compact1x2Content(snap: WidgetSnapshot) {
    val s = snap.summary
    val desc = when {
        !snap.signedIn -> "并集 1×2：打开并集登录"
        s == null -> "并集 1×2：今天开始记录"
        s.bound -> buildString {
            s.dayNumber?.let { append("第 $it 天") }
            s.nextEvent?.let { append("，${it.title}还有 ${it.daysLeft} 天") }
            if (s.photo != null) append("，${s.partnerName ?: "ta"} 的最新照片")
        }
        else -> if (s.photo != null) "单人模式，已记录 ${s.recordedDays} 天" else "并集 1×2：今天开始记录，已记录 ${s.recordedDays} 天"
    }
    Box(
        GlanceModifier
            .fillMaxSize()
            .cornerRadius(20.dp)
            .background(PAPER)
            .clickable(actionStartActivity<MainActivity>())
            .semantics { contentDescription = desc },
    ) {
        when {
            !snap.signedIn -> Compact1x2Empty(headline = "打开登录", sub = "共同空间")
            s == null -> Compact1x2Empty(headline = "开始记录", sub = "点此进入")
            s.bound -> Compact1x2Bound(s = s, photo = snap.photo)
            else -> if (snap.photo != null) {
                Compact1x2PhotoOverlay(headline = if (s.recordedDays > 0) "第 ${s.recordedDays} 天" else "并集", sub = "点这里绑定", photo = snap.photo!!)
            } else {
                Compact1x2Empty(headline = if (s.recordedDays > 0) "第 ${s.recordedDays} 天" else "开始记录", sub = "点这里绑定")
            }
        }
    }
}

@Composable
private fun Compact1x2Empty(headline: String, sub: String) {
    Column(
        GlanceModifier.fillMaxSize().padding(horizontal = 8.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Image(
            provider = ImageProvider(CoreR.drawable.widget_empty),
            contentDescription = null,
            modifier = GlanceModifier.size(74.dp),
        )
        Spacer(GlanceModifier.height(6.dp))
        Text("并集", style = TextStyle(color = ColorProvider(INK2), fontSize = UnionType.note, fontWeight = FontWeight.Medium), maxLines = 1)
        Spacer(GlanceModifier.height(3.dp))
        Text(headline, style = TextStyle(color = ColorProvider(INK), fontSize = UnionType.bodyXL, fontWeight = FontWeight.Bold), maxLines = 1)
        Spacer(GlanceModifier.height(2.dp))
        Text(sub, style = TextStyle(color = ColorProvider(A_INK), fontSize = UnionType.label, fontWeight = FontWeight.Medium), maxLines = 1)
    }
}

@Composable
private fun Compact1x2Bound(s: WidgetSummary, photo: Bitmap?) {
    val dayText = s.dayNumber?.let { "第 $it 天" } ?: "我们"
    val eventText = s.nextEvent?.let {
        if (it.daysLeft == 0) "今天 ${it.title}" else "${it.title} · ${it.daysLeft}天"
    }
    if (photo == null) {
        Column(
            GlanceModifier.fillMaxSize().padding(horizontal = 8.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Image(
                provider = ImageProvider(CoreR.drawable.widget_empty),
                contentDescription = null,
                modifier = GlanceModifier.size(74.dp),
            )
            Spacer(GlanceModifier.height(6.dp))
            Text(
                dayText,
                style = TextStyle(
                    color = ColorProvider(INK),
                    fontSize = UnionType.bodyXL,
                    fontWeight = FontWeight.Bold,
                    fontFamily = androidx.glance.text.FontFamily.Serif,
                ),
                maxLines = 1,
            )
            if (eventText != null) {
                Spacer(GlanceModifier.height(3.dp))
                Text(eventText, style = TextStyle(color = ColorProvider(GOLD_INK), fontSize = UnionType.label, fontWeight = FontWeight.Medium), maxLines = 2)
            } else {
                Spacer(GlanceModifier.height(3.dp))
                Text("并集", style = TextStyle(color = ColorProvider(INK2), fontSize = UnionType.label, fontWeight = FontWeight.Medium), maxLines = 1)
            }
        }
    } else {
        Compact1x2PhotoOverlay(headline = dayText, sub = eventText ?: (s.partnerName?.let { "${it}的一页" } ?: "最新一页"), photo = photo)
    }
}

@Composable
private fun Compact1x2PhotoOverlay(headline: String, sub: String, photo: Bitmap) {
    Box(GlanceModifier.fillMaxSize()) {
        Image(
            provider = ImageProvider(photo),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = GlanceModifier.fillMaxSize(),
        )
        Column(
            GlanceModifier.fillMaxSize().padding(UnionSpacing.x6),
            verticalAlignment = Alignment.Bottom,
        ) {
            Column(
                GlanceModifier.fillMaxWidth().background(SCRIM).cornerRadius(12.dp).padding(horizontal = 8.dp, vertical = 7.dp),
            ) {
                Text(headline, style = TextStyle(color = ColorProvider(Color.White), fontSize = UnionType.body, fontWeight = FontWeight.Bold), maxLines = 1)
                Spacer(GlanceModifier.height(2.dp))
                Text(sub, style = TextStyle(color = ColorProvider(GOLD_SOFT), fontSize = UnionType.label, fontWeight = FontWeight.Medium), maxLines = 2)
            }
        }
    }
}
