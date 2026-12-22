package com.union.core.data

import com.union.core.network.ApiProvider
import com.union.core.network.dto.AnswerResult
import com.union.core.network.dto.EventItem
import com.union.core.network.dto.EventList
import com.union.core.network.dto.MonthlyRecap
import com.union.core.network.dto.OnThisDay
import com.union.core.network.dto.QuestionHistory
import com.union.core.network.dto.QuestionResult
import com.union.core.network.dto.Together
import com.union.core.network.dto.WishBatchResult
import com.union.core.network.dto.WishCompleteResult
import com.union.core.network.dto.WishItem
import com.union.core.network.dto.WishList
import com.union.core.network.dto.WishTemplateList
import com.union.core.network.dto.RecapResult
import com.union.core.network.dto.YearRecap
import javax.inject.Inject
import javax.inject.Singleton

/** 仪式数据（纪念日 / 99 件小事 / 今日一问 / 回忆）。全部按情侣域隔离，未绑定情侣时服务端返回 409。 */
@Singleton
class RitualRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: CacheStore,
) {
    /** 写穿到本地快照，冷启动时 [questionStatsCached] 先上屏。 */
    suspend fun questionStats() = api().questionStats().also { cache.write("qstats", com.union.core.network.dto.QuestionStats.serializer(), it) }

    suspend fun questionStatsCached(): com.union.core.network.dto.QuestionStats? =
        cache.read("qstats", com.union.core.network.dto.QuestionStats.serializer())

    /** 今日起笔提示；兼容数组 / {items|prompts:[...]}，元素为字符串或 {text|prompt|content}。失败返回空列表。 */
    suspend fun promptsToday(): List<String> = runCatching {
        val root = api().promptsToday()
        val arr = when (root) {
            is kotlinx.serialization.json.JsonArray -> root
            is kotlinx.serialization.json.JsonObject ->
                (root["items"] ?: root["prompts"]) as? kotlinx.serialization.json.JsonArray
            else -> null
        } ?: return@runCatching emptyList()
        arr.mapNotNull { el ->
            when (el) {
                is kotlinx.serialization.json.JsonPrimitive -> el.content
                is kotlinx.serialization.json.JsonObject ->
                    listOf("text", "prompt", "content").firstNotNullOfOrNull { k ->
                        (el[k] as? kotlinx.serialization.json.JsonPrimitive)?.content
                    }
                else -> null
            }?.trim()?.takeIf { it.isNotEmpty() }
        }.distinct().take(3)
    }.getOrDefault(emptyList())
    private suspend fun api() = apiProvider.api()

    suspend fun events(upcomingDays: Int? = null): EventList =
        api().events(upcomingDays).also { if (upcomingDays == null) cache.write("events", EventList.serializer(), it) }

    suspend fun eventsCached(): EventList? = cache.read("events", EventList.serializer())

    suspend fun createEvent(
        title: String,
        date: String,
        repeat: Boolean,
        lunar: Boolean = false,
        remind7: Boolean = true,
        remind1: Boolean = true,
    ): EventItem =
        api().createEvent(
            mapOf(
                "title" to title,
                "date" to date,
                "repeat" to repeat,
                "calendar" to if (lunar) "lunar" else "solar",
                "remind_7" to remind7,
                "remind_1" to remind1,
            ),
        ).event

    suspend fun updateEvent(
        uid: String,
        title: String,
        date: String,
        repeat: Boolean,
        lunar: Boolean = false,
        remind7: Boolean = true,
        remind1: Boolean = true,
    ): EventItem =
        api().patchEvent(
            uid,
            mapOf(
                "title" to title,
                "date" to date,
                "repeat" to repeat,
                "calendar" to if (lunar) "lunar" else "solar",
                "remind_7" to remind7,
                "remind_1" to remind1,
            ),
        ).event

    suspend fun deleteEvent(uid: String) {
        api().deleteEvent(uid)
    }

    suspend fun eventMemories(uid: String) = api().eventMemories(uid)

    suspend fun together(): Together = api().together()
    suspend fun today(): com.union.core.network.dto.TodaySummary =
        api().today().also { cache.write("today", com.union.core.network.dto.TodaySummary.serializer(), it) }

    /** 上次成功拉到的今天聚合（可能是昨天的）；只用来冷启动先上屏。 */
    suspend fun todayCached(): com.union.core.network.dto.TodaySummary? =
        cache.read("today", com.union.core.network.dto.TodaySummary.serializer())
    suspend fun sendGreeting(kind: String) = api().sendGreeting(mapOf("kind" to kind))
    suspend fun widget(): com.union.core.network.dto.WidgetSummary = api().widget()
    suspend fun notifySettings() = api().notifySettings()
    suspend fun updateNotify(key: String, on: Boolean) = api().updateNotifySettings(mapOf(key to on))
    suspend fun rotateNotifyTopic() = api().rotateNotifyTopic()
    suspend fun testNotify() = api().testNotify()
    suspend fun calendar(month: String): com.union.core.network.dto.CalendarMonth =
        api().calendar(month).also { cache.write("calendar-$month", com.union.core.network.dto.CalendarMonth.serializer(), it) }

    /** 某个月的日历快照（只在本机看过的月份才有）。 */
    suspend fun calendarCached(month: String): com.union.core.network.dto.CalendarMonth? =
        cache.read("calendar-$month", com.union.core.network.dto.CalendarMonth.serializer())

    suspend fun wishes(): WishList = api().wishes().also { cache.write("wishes", WishList.serializer(), it) }

    suspend fun wishesCached(): WishList? = cache.read("wishes", WishList.serializer())

    suspend fun wishTemplates(): WishTemplateList = api().wishTemplates()

    suspend fun batchWishes(titles: List<String>): WishBatchResult =
        api().batchWishes(mapOf("titles" to titles))

    suspend fun createWish(title: String, note: String? = null): WishItem =
        api().createWish(buildMap {
            put("title", title)
            note?.takeIf { it.isNotBlank() }?.let { put("note", it) }
        }).wish

    suspend fun completeWish(uid: String, content: String?): WishCompleteResult =
        api().completeWish(uid, buildMap { content?.takeIf { it.isNotBlank() }?.let { put("content", it) } })

    suspend fun deleteWish(uid: String) {
        api().deleteWish(uid)
    }

    suspend fun todayQuestion(): QuestionResult = api().todayQuestion().also { cache.write("question", QuestionResult.serializer(), it) }

    /** 快照里的题可能是昨天的：调用方要按日期判断能不能直接用。 */
    suspend fun todayQuestionCached(): QuestionResult? = cache.read("question", QuestionResult.serializer())

    suspend fun answer(answer: String): AnswerResult = api().answerQuestion(mapOf("answer" to answer))

    suspend fun history(limit: Int = 20): QuestionHistory = api().questionHistory(limit)

    suspend fun onThisDay(): OnThisDay = api().onThisDay()

    suspend fun randomEntry() = api().randomEntry().entry

    suspend fun recap(month: String): MonthlyRecap = api().recap(month).recap

    suspend fun yearRecap(year: Int): YearRecap = api().yearRecap(year).recap
}
