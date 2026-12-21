package com.union.feature.timeline

import com.union.core.data.togetherDayNumber
import com.union.core.network.dto.TodaySummary

/** 英雄区显示内容（并集分段顶部的「在一起第 N 天」卡）。 */
sealed interface HeroView {
    /** 今天的聚合还没到：画同高骨架，绝不先画成「已经记录 0 天」。 */
    data object Waiting : HeroView

    /** 今天的聚合请求失败且还没有旧数据：换成同高错误卡 + 重试，不显示 0 天或单人样式。 */
    data object Failed : HeroView

    data class Bound(
        val days: Int,
        val partnerName: String?,
        val greeting: Boolean,
    ) : HeroView

    /** 未绑定：单人模式 / 待确认 / 还没绑定。 */
    data class Solo(val days: Int, val soloMode: Boolean, val pendingPartnerName: String?) : HeroView
}

/**
 * 已绑定账号只看 /today：不管是否开着单人模式，只要 bound 就显示「在一起第 N 天」与早晚安。
 * today 还没到（首次加载、刚登录、网络慢）时返回 Waiting，避免闪出「0 天 / 还没有绑定」。
 * today 加载失败且仍在加载中返回 Waiting；只有确定拿到了 today 才按 bound 分。
 */
fun heroView(today: TodaySummary?, soloMode: Boolean, pendingPartnerName: String?, failed: Boolean = false): HeroView {
    if (today == null) return if (failed) HeroView.Failed else HeroView.Waiting
    if (today.bound) {
        val days = today.togetherDayNumber().coerceAtLeast(0)
        val partner = today.partner?.nickname?.ifBlank { null } ?: today.partner?.username
        return HeroView.Bound(days = days, partnerName = partner, greeting = true)
    }
    return HeroView.Solo(days = today.recordedDays, soloMode = soloMode, pendingPartnerName = pendingPartnerName)
}
