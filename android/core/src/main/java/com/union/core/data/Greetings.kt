package com.union.core.data

import com.union.core.network.dto.TodayGreetings

/** 早晚安回执的展示状态（对齐 Web HomeHero：18:00 起为晚安，其余为早安）。 */
data class GreetingUi(
    val kind: String,
    val label: String,
    val icon: String,
    val done: Boolean,
    val partnerDone: Boolean,
    val text: String,
    val actionHint: String,
)

fun greetingUi(
    greetings: TodayGreetings?,
    hour: Int,
    partnerName: String = "ta",
): GreetingUi {
    val isNight = hour >= 18
    val kind = if (isNight) "night" else "morning"
    val label = if (isNight) "晚安" else "早安"
    val me = greetings?.me
    val partner = greetings?.partner
    val done = if (isNight) me?.night_at != null else me?.morning_at != null
    val partnerDone = if (partner == null) false else (if (isNight) partner.night_at != null else partner.morning_at != null)
    val text = when {
        done && partnerDone -> "$label · 你们都说了"
        done -> "$label · 等 ta 也来一句"
        partnerDone -> "$label · $partnerName 说过了"
        else -> label
    }
    return GreetingUi(
        kind = kind,
        label = label,
        icon = if (isNight) "☾" else "☀",
        done = done,
        partnerDone = partnerDone,
        text = text,
        actionHint = if (done) "✓" else "说一句",
    )
}
