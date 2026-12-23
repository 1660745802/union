package com.union.feature.rituals

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import coil3.SingletonImageLoader
import coil3.compose.SubcomposeAsyncImage
import coil3.compose.SubcomposeAsyncImageContent
import coil3.request.ImageRequest
import coil3.request.crossfade
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.MemberSlot
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType
import com.union.core.designsystem.layout
import com.union.core.designsystem.mediaUrl
import com.union.core.designsystem.softCard

/** 年度回顾弹层（读 GET /api/v1/recap/year/:year，与 Web 对齐：数字卡、12 月柱、照片墙 3×3、两人各一句；支持系统返回键关闭）。 */
@Composable
internal fun YearRecapDialog(
    state: RitualsUiState,
    onSelectYear: (Int) -> Unit,
    onClose: () -> Unit,
) {
    BackHandler(onBack = onClose)
    val c = Union.colors
    val dark = isSystemInDarkTheme()
    val currentYear = remember { java.util.Calendar.getInstance().get(java.util.Calendar.YEAR) }
    val yr = state.yearRecap

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(c.scrim)
            .clickable(onClick = onClose)
            .padding(horizontal = 24.dp, vertical = 28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = if (Union.layout.isExpanded) 680.dp else 560.dp)
                .fillMaxWidth()
                .softCard(RoundedCornerShape(Union.radius.sheet), c.paper, dark, elevation = 8.dp)
                .clickable(enabled = false) {}
                .padding(UnionSpacing.x22)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(UnionSpacing.x16),
        ) {
            // 顶栏：标题 + 年份切换 + 关闭
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${state.selectedYear} 年度回顾",
                    fontSize = UnionType.titleXL,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    color = c.ink,
                    modifier = Modifier.weight(1f),
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x4),
                ) {
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(enabled = state.selectedYear > 2024 && !state.yearRecapLoading) {
                                onSelectYear(state.selectedYear - 1)
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "‹",
                            fontSize = UnionType.title1,
                            color = if (state.selectedYear > 2024) c.ink else c.line,
                        )
                    }
                    Text(
                        "${state.selectedYear}",
                        fontSize = UnionType.bodyXL,
                        fontWeight = FontWeight.SemiBold,
                        color = c.ink,
                    )
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(enabled = state.selectedYear < currentYear && !state.yearRecapLoading) {
                                onSelectYear(state.selectedYear + 1)
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "›",
                            fontSize = UnionType.title1,
                            color = if (state.selectedYear < currentYear) c.ink else c.line,
                        )
                    }
                    Spacer(Modifier.width(4.dp))
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .background(c.sunken)
                            .clickable(role = Role.Button, onClick = onClose),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("✕", fontSize = UnionType.bodyXL, color = c.ink)
                    }
                }
            }

            if (state.yearRecapLoading && yr == null) {
                Text("正在整理这一年的记录…", fontSize = UnionType.body, color = c.ink2)
            } else if (yr == null) {
                Text(
                    state.error ?: "这一年还没有可以汇总的记录。",
                    fontSize = UnionType.body,
                    color = c.ink2,
                )
            } else {
                // 1. 数字卡（2 行 × 3 列）
                val metrics = buildList {
                    if (yr.bound) add("${yr.togetherDays}" to "在一起天数")
                    add("${yr.entryCount}" to "共同记录")
                    add("${yr.photoCount}" to "照片")
                    add("${yr.questionDays}" to "一起答题")
                    add("${yr.wishesDone}" to "完成小事")
                    add("${yr.events.size}" to "纪念日")
                }
                Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x8)) {
                    metrics.chunked(3).forEach { rowItems ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x8),
                        ) {
                            rowItems.forEach { (value, label) ->
                                Column(
                                    modifier = Modifier
                                        .weight(1f)
                                        .clip(RoundedCornerShape(Union.radius.inner))
                                        .background(c.card)
                                        .border(1.dp, c.line.copy(alpha = 0.6f), RoundedCornerShape(Union.radius.inner))
                                        .padding(vertical = 12.dp, horizontal = 8.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x2),
                                ) {
                                    Text(
                                        value,
                                        fontSize = UnionType.head,
                                        fontFamily = FontFamily.Serif,
                                        fontWeight = FontWeight.Bold,
                                        color = c.ink,
                                    )
                                    Text(label, fontSize = UnionType.label, color = c.ink2)
                                }
                            }
                            repeat(3 - rowItems.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }

                // 2. 12 月柱状图
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Union.radius.card))
                        .background(c.card)
                        .padding(UnionSpacing.x16),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                ) {
                    Text(
                        "12 个月节奏",
                        fontSize = UnionType.bodyXL,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.SemiBold,
                        color = c.ink,
                    )
                    val byMonth = (1..12).map { m ->
                        m to (yr.months.firstOrNull { it.month == m }?.count ?: 0)
                    }
                    val maxCount = byMonth.maxOfOrNull { it.second }?.coerceAtLeast(1) ?: 1
                    val peakMonth = byMonth.maxByOrNull { it.second }?.takeIf { it.second > 0 }?.first
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(148.dp),
                        horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x5),
                        verticalAlignment = Alignment.Bottom,
                    ) {
                        byMonth.forEach { (month, count) ->
                            val frac = count.toFloat() / maxCount.toFloat()
                            val barHeight = if (count == 0) 4.dp else (82f * frac).dp.coerceAtLeast(10.dp)
                            val barColor = when {
                                count == 0 -> c.sunken
                                month == peakMonth -> c.aInk
                                else -> c.a.copy(alpha = 0.55f)
                            }
                            Column(
                                modifier = Modifier.weight(1f),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Bottom,
                            ) {
                                if (count > 0) {
                                    Text("$count", fontSize = UnionType.label, color = c.ink2)
                                    Spacer(Modifier.height(2.dp))
                                }
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(barHeight)
                                        .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp))
                                        .background(barColor),
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    "${month}月",
                                    fontSize = UnionType.label,
                                    color = if (month == peakMonth) c.aInk else c.ink2,
                                    maxLines = 1,
                                )
                            }
                        }
                    }
                }

                // 3. 照片墙 3×3（最多 9 张）
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Union.radius.card))
                        .background(c.card)
                        .padding(UnionSpacing.x16),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "这一年里的照片",
                            fontSize = UnionType.bodyXL,
                            fontFamily = FontFamily.Serif,
                            fontWeight = FontWeight.SemiBold,
                            color = c.ink,
                            modifier = Modifier.weight(1f),
                        )
                        Text("${yr.photoCount} 张", fontSize = UnionType.label, color = c.ink2)
                    }
                    val wall = yr.photos.take(9)
                    if (wall.isEmpty()) {
                        Text("这一年还没有放进相册的照片。", fontSize = UnionType.note, color = c.ink2)
                    } else {
                        val context = LocalContext.current
                        val loader = remember(context) { SingletonImageLoader.get(context) }
                        Column(verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6)) {
                            wall.chunked(3).forEach { rowUids ->
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                                ) {
                                    rowUids.forEach { uid ->
                                        val url = mediaUrl("/api/v1/attachments/$uid")
                                        var retry by remember(uid) { mutableIntStateOf(0) }
                                        val req = remember(url, retry) {
                                            ImageRequest.Builder(context)
                                                .data(url)
                                                .crossfade(true)
                                                .build()
                                        }
                                        Box(
                                            modifier = Modifier
                                                .weight(1f)
                                                .aspectRatio(1f)
                                                .clip(RoundedCornerShape(Union.radius.inner))
                                                .background(c.sunken),
                                        ) {
                                            SubcomposeAsyncImage(
                                                model = req,
                                                imageLoader = loader,
                                                contentDescription = "回顾照片",
                                                contentScale = ContentScale.Crop,
                                                loading = {
                                                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                                        CircularProgressIndicator(
                                                            modifier = Modifier.size(18.dp),
                                                            color = c.ink2,
                                                            strokeWidth = 1.5.dp,
                                                        )
                                                    }
                                                },
                                                error = {
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxSize()
                                                            .clickable(role = Role.Button) { retry++ },
                                                        contentAlignment = Alignment.Center,
                                                    ) {
                                                        Text(
                                                            "重试",
                                                            fontSize = UnionType.label,
                                                            color = c.ink2,
                                                        )
                                                    }
                                                },
                                                success = {
                                                    SubcomposeAsyncImageContent(
                                                        contentScale = ContentScale.Crop,
                                                        modifier = Modifier.fillMaxSize(),
                                                    )
                                                },
                                                modifier = Modifier.fillMaxSize(),
                                            )
                                        }
                                    }
                                    repeat(3 - rowUids.size) { Spacer(Modifier.weight(1f)) }
                                }
                            }
                        }
                    }
                }

                // 4. 两人各一句
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Union.radius.card))
                        .background(c.card)
                        .padding(UnionSpacing.x16),
                    verticalArrangement = Arrangement.spacedBy(UnionSpacing.x10),
                ) {
                    Text(
                        "两人各一句",
                        fontSize = UnionType.bodyXL,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.SemiBold,
                        color = c.ink,
                    )
                    val quotes = listOfNotNull(yr.quoteA, yr.quoteB)
                    if (quotes.isEmpty()) {
                        Text("这一年还没有写下值得摘录的一句话。", fontSize = UnionType.note, color = c.ink2)
                    } else {
                        quotes.forEach { q ->
                            val slot = MemberRoles.slotFor(q.uid, null, q.name)
                            val bg = if (slot == MemberSlot.B) c.bSoft else c.aSoft
                            val accent = if (slot == MemberSlot.B) c.b else c.aInk
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(Union.radius.inner))
                                    .background(bg)
                                    .padding(UnionSpacing.x14),
                                verticalArrangement = Arrangement.spacedBy(UnionSpacing.x6),
                            ) {
                                Text(
                                    q.name.ifBlank { if (slot == MemberSlot.A) "成员 A" else "成员 B" },
                                    fontSize = UnionType.note,
                                    fontWeight = FontWeight.SemiBold,
                                    color = accent,
                                )
                                Text(
                                    "「${cleanQuoteText(q.text)}」",
                                    fontSize = UnionType.bodyXL,
                                    fontFamily = FontFamily.Serif,
                                    lineHeight = UnionType.line24,
                                    color = c.ink,
                                )
                            }
                        }
                    }
                }

                // 高频标签（若有）
                if (yr.tags.isNotEmpty()) {
                    Text(
                        "这一年的关键词：" + yr.tags.take(6).joinToString("  ") { "#${it.tag}(${it.count})" },
                        fontSize = UnionType.note,
                        color = c.ink2,
                    )
                }
            }
        }
    }
}
