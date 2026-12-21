package com.union.core.designsystem

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Build
import android.view.View
import android.view.Window
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * 设计 token，以 docs/design/DESIGN-SYSTEM.md §1–§3 为准（与 Web styles.css 同值）。
 * a / b / gold 只用于图形（丝带、色点、半格、印章）；文字与主按钮底用 aInk / goldInk。
 */
@Immutable
data class UnionColors(
    val paper: Color,
    val card: Color,
    val sunken: Color,
    val ink: Color,
    val ink2: Color,
    val line: Color,
    val lineCtl: Color,
    val a: Color,
    val aInk: Color,
    val aSoft: Color,
    val b: Color,
    val bSoft: Color,
    val gold: Color,
    val goldInk: Color,
    val goldSoft: Color,
    val ok: Color,
    val danger: Color,
    val scrim: Color,
    /** 主按钮（aInk 底）上的文字色：浅色白字，深色墨字（T5）。 */
    val onPrimary: Color,
    val visPublic: Color,
    val visCouple: Color,
    val visPrivate: Color,
    /** VISUAL-UPGRADE §3：英雄区三段渐变、二级卡面、半透明顶/底栏。 */
    val heroA: Color,
    val heroMid: Color,
    val heroB: Color,
    val card2: Color,
    val glass: Color,
)

val LightUnionColors = UnionColors(
    paper = Color(0xFFF6F1E7),
    card = Color(0xFFFFFDF8),
    sunken = Color(0xFFEFE9DD),
    ink = Color(0xFF26231F),
    ink2 = Color(0xFF6B6359),
    line = Color(0xFFDDD5C7),
    lineCtl = Color(0xFF8C8375),
    a = Color(0xFFC95B34),
    aInk = Color(0xFFAE4824),
    aSoft = Color(0xFFF8E6DC),
    b = Color(0xFF3D5C86),
    bSoft = Color(0xFFE3ECF6),
    gold = Color(0xFFB0892F),
    goldInk = Color(0xFF7C5D18),
    goldSoft = Color(0xFFF6EED6),
    ok = Color(0xFF266B58),
    danger = Color(0xFFB53B2B),
    scrim = Color(0x7317161A),
    onPrimary = Color(0xFFFFFFFF),
    visPublic = Color(0xFF3D5C86),
    visCouple = Color(0xFFAE4824),
    visPrivate = Color(0xFF5A534B),
    heroA = Color(0xFFF8E6DC),
    heroMid = Color(0xFFFBF6EA),
    heroB = Color(0xFFE3ECF6),
    card2 = Color(0xFFFBF6EA),
    glass = Color(0xEBF6F1E7),
)

val DarkUnionColors = UnionColors(
    paper = Color(0xFF17161A),
    card = Color(0xFF201F24),
    sunken = Color(0xFF2A292F),
    ink = Color(0xFFEDE7DC),
    ink2 = Color(0xFFAEA69B),
    line = Color(0xFF35333B),
    lineCtl = Color(0xFF7C7885),
    a = Color(0xFFE07A52),
    aInk = Color(0xFFE07A52),
    aSoft = Color(0xFF38221B),
    // T5：深色不再复用浅色 B 蓝（2.42:1）
    b = Color(0xFF6E93C4),
    bSoft = Color(0xFF1D283B),
    gold = Color(0xFFD2AC55),
    goldInk = Color(0xFFD2AC55),
    goldSoft = Color(0xFF342B17),
    ok = Color(0xFF6CC4AC),
    danger = Color(0xFFF07566),
    scrim = Color(0x99000000),
    onPrimary = Color(0xFF17161A),
    visPublic = Color(0xFF6E93C4),
    visCouple = Color(0xFFE07A52),
    visPrivate = Color(0xFFAEA69B),
    heroA = Color(0xFF38221B),
    heroMid = Color(0xFF26242A),
    heroB = Color(0xFF1D283B),
    card2 = Color(0xFF26242A),
    glass = Color(0xEB17161A),
)

val LocalUnionColors = staticCompositionLocalOf { LightUnionColors }

/** 用法：`Union.colors.aInk`、`Union.radius.md`。 */
object Union {
    val colors: UnionColors
        @Composable @ReadOnlyComposable get() = LocalUnionColors.current

    object space {
        val s1 = 4.dp
        val s2 = 8.dp
        val s3 = 12.dp
        val s4 = 16.dp
        val s5 = 20.dp
        val s6 = 24.dp
        val s8 = 32.dp
        val s10 = 40.dp
    }

    object radius {
        val xs = 6.dp
        val sm = 10.dp
        val md = 14.dp
        val lg = 22.dp
        val pill = 999.dp
        /** 卡片统一 18、弹层/英雄区 28、卡内小块 14。 */
        val card = 18.dp
        val sheet = 28.dp
        val inner = 14.dp
    }

    /** 最小触摸目标（DESIGN-SYSTEM §3）。 */
    val minTouch = 44.dp
}

private fun scheme(c: UnionColors, dark: Boolean) = if (dark) {
    darkColorScheme(
        primary = c.aInk, onPrimary = c.onPrimary,
        secondary = c.b, onSecondary = c.paper,
        tertiary = c.gold,
        background = c.paper, onBackground = c.ink,
        surface = c.card, onSurface = c.ink,
        surfaceVariant = c.sunken, onSurfaceVariant = c.ink2,
        outline = c.lineCtl, outlineVariant = c.line,
        error = c.danger, onError = c.paper,
        scrim = c.scrim,
    )
} else {
    lightColorScheme(
        primary = c.aInk, onPrimary = c.onPrimary,
        secondary = c.b, onSecondary = c.card,
        tertiary = c.gold,
        background = c.paper, onBackground = c.ink,
        surface = c.card, onSurface = c.ink,
        surfaceVariant = c.sunken, onSurfaceVariant = c.ink2,
        outline = c.lineCtl, outlineVariant = c.line,
        error = c.danger, onError = c.card,
        scrim = c.scrim,
    )
}

/** 衬线：设备上有思源宋体/霞鹜文楷时由系统回退，未内置字体文件。 */
val UnionSerif: FontFamily = FontFamily.Serif

private val UnionTypography = Typography(
    displaySmall = TextStyle(fontFamily = UnionSerif, fontSize = 32.sp, lineHeight = 38.sp, fontWeight = FontWeight.SemiBold),
    headlineSmall = TextStyle(fontFamily = UnionSerif, fontSize = 24.sp, lineHeight = 31.sp, fontWeight = FontWeight.SemiBold),
    titleLarge = TextStyle(fontFamily = UnionSerif, fontSize = 20.sp, lineHeight = 27.sp, fontWeight = FontWeight.SemiBold),
    titleMedium = TextStyle(fontSize = 17.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold),
    bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 27.sp),
    bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 22.sp),
    labelLarge = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold),
    labelSmall = TextStyle(fontSize = 12.sp, lineHeight = 18.sp),
)

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

private fun Window.applySystemBarAppearance(dark: Boolean) {
    val lightBars = !dark
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        val decor = decorView
        decor.systemUiVisibility = if (lightBars) {
            decor.systemUiVisibility or mask
        } else {
            decor.systemUiVisibility and mask.inv()
        }
    } else {
        @Suppress("DEPRECATION")
        decorView.systemUiVisibility = if (lightBars) {
            decorView.systemUiVisibility or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        } else {
            decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
        }
    }
}

@Composable
fun UnionTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val colors = if (darkTheme) DarkUnionColors else LightUnionColors
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            view.context.findActivity()?.window?.applySystemBarAppearance(darkTheme)
        }
    }
    CompositionLocalProvider(LocalUnionColors provides colors) {
        MaterialTheme(
            colorScheme = scheme(colors, darkTheme),
            typography = UnionTypography,
            content = content,
        )
    }
}
