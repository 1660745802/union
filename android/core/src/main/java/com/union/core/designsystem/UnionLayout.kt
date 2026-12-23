package com.union.core.designsystem

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * 响应式宽度断点（对齐 Material 3 WindowSizeClass 与 Web 端桌面断点）：
 * - Compact  (< 600dp)：手机竖屏，底部导航栏 + 单栏流式布局
 * - Medium   (600..839dp)：平板竖屏 / 折叠屏展开 / 分屏，左侧 88dp 导航轨 + 居中舒适单栏
 * - Expanded (>= 840dp)：平板横屏 / 大屏，左侧 224dp 侧边栏（对齐 Web AppSidebar）+ 双栏/网格宽幅布局
 */
enum class UnionWidthClass {
    Compact,
    Medium,
    Expanded,
}

@Immutable
data class UnionLayoutInfo(
    val widthClass: UnionWidthClass = UnionWidthClass.Compact,
    val windowWidth: Dp = 390.dp,
    val windowHeight: Dp = 844.dp,
) {
    val isCompact: Boolean get() = widthClass == UnionWidthClass.Compact
    val isMedium: Boolean get() = widthClass == UnionWidthClass.Medium
    val isExpanded: Boolean get() = widthClass == UnionWidthClass.Expanded
    val isTablet: Boolean get() = widthClass != UnionWidthClass.Compact

    /** 一级/二级页统一左右内边距。 */
    val horizontalPadding: Dp
        get() = when (widthClass) {
            UnionWidthClass.Compact -> 16.dp
            UnionWidthClass.Medium -> 24.dp
            UnionWidthClass.Expanded -> 28.dp
        }

    /** 阅读/表单类内容最大宽度（详情页、设置页、关系页、绑定引导）。 */
    val readingMaxWidth: Dp
        get() = when (widthClass) {
            UnionWidthClass.Compact -> Dp.Unspecified
            UnionWidthClass.Medium -> 720.dp
            UnionWidthClass.Expanded -> 780.dp
        }

    /** 展示/分栏/网格类内容最大宽度（今天双列、日历左右分栏、工具箱双列、我们页）。 */
    val wideMaxWidth: Dp
        get() = when (widthClass) {
            UnionWidthClass.Compact -> Dp.Unspecified
            UnionWidthClass.Medium -> 720.dp
            UnionWidthClass.Expanded -> 1080.dp
        }
}

fun unionWidthClassFor(width: Dp): UnionWidthClass = when {
    width >= 840.dp -> UnionWidthClass.Expanded
    width >= 600.dp -> UnionWidthClass.Medium
    else -> UnionWidthClass.Compact
}

val LocalUnionLayout = staticCompositionLocalOf { UnionLayoutInfo() }

val Union.layout: UnionLayoutInfo
    @Composable @ReadOnlyComposable get() = LocalUnionLayout.current
