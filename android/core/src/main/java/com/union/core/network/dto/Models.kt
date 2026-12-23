package com.union.core.network.dto

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class Envelope<T>(val data: T? = null, val error: ApiError? = null)

@Serializable
data class ApiError(val code: String = "UNKNOWN", val message: String = "出错了")

@Serializable
data class SetupStatus(
    @SerialName("needs_setup") val needsSetup: Boolean = false,
    @SerialName("registration_mode") val registrationMode: String = "invite",
    @SerialName("public_feed_enabled") val publicFeedEnabled: Boolean = true,
    @SerialName("site_name") val siteName: String = "并集 Union",
    @SerialName("invites_required") val invitesRequired: Boolean = true,
)

@Serializable
data class Tokens(
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String? = null,
    @SerialName("expires_in") val expiresIn: Long = 0,
)

@Serializable
data class UserBrief(
    val uid: String,
    val username: String,
    val nickname: String,
    @SerialName("avatar_attachment_uid") val avatarUid: String? = null,
    /** 服务端下发的机器人作者标记；旧服务端没有该字段时为 null。 */
    @SerialName("is_bot") val isBot: Boolean? = null,
)

@Serializable
data class Me(
    val uid: String,
    val username: String,
    val nickname: String,
    @SerialName("avatar_attachment_uid") val avatarUid: String? = null,
    val bio: String = "",
    val role: String = "member",
    val status: String = "active",
    @SerialName("default_visibility") val defaultVisibility: String = "couple",
    @SerialName("solo_mode") val soloMode: Boolean = false,
    @SerialName("created_at") val createdAt: Long = 0,
)

@Serializable
data class AuthResult(val user: Me, val tokens: Tokens)

@Serializable
data class Attachment(
    val uid: String,
    val filename: String = "",
    @SerialName("mime_type") val mimeType: String = "",
    @SerialName("size_bytes") val sizeBytes: Long = 0,
    val width: Int? = null,
    val height: Int? = null,
    val url: String = "",
)

@Serializable
data class Reaction(val stamp: String, val count: Int = 0, val mine: Boolean = false)

@Serializable
data class QuestionCardAnswer(val author: UserBrief, val answer: String = "")

@Serializable
data class QuestionCard(val text: String = "", val answers: List<QuestionCardAnswer> = emptyList())

@Serializable
data class Entry(
    val uid: String,
    val kind: String = "memo",
    val author: UserBrief = UserBrief(uid = "", username = "", nickname = ""),
    val visibility: String = "couple",
    val state: String = "normal",
    val pinned: Boolean = false,
    @SerialName("occurred_at") val occurredAt: Long = 0,
    @SerialName("created_at") val createdAt: Long = 0,
    val locked: Boolean = false,
    @SerialName("locked_until") val lockedUntil: Long? = null,
    @SerialName("parent_uid") val parentUid: String? = null,
    @SerialName("viewer_can_edit") val viewerCanEdit: Boolean = false,
    val title: String? = null,
    val content: String? = null,
    val mood: String? = null,
    val tags: List<String> = emptyList(),
    val attachments: List<Attachment> = emptyList(),
    val reactions: List<Reaction> = emptyList(),
    @SerialName("comment_count") val commentCount: Int = 0,
    @SerialName("is_plan") val isPlan: Boolean = false,
    val question: QuestionCard? = null,
    /** 服务端 refs 原样透出（含 wish_title 等），展示层按需取字段。 */
    val refs: kotlinx.serialization.json.JsonObject? = null,
)

@Serializable
data class EntryPage(val items: List<Entry> = emptyList(), @SerialName("next_cursor") val nextCursor: String? = null)

@Serializable
data class ReactionList(val reactions: List<Reaction> = emptyList())

@Serializable
data class CommentPage(val items: List<Entry> = emptyList())

@Serializable
data class CoupleInfo(
    val uid: String,
    val status: String = "pending",
    val partner: UserBrief? = null,
    @SerialName("start_date") val startDate: String? = null,
    @SerialName("requested_by_me") val requestedByMe: Boolean = false,
    @SerialName("unbind_requested_by_me") val unbindRequestedByMe: Boolean = false,
    @SerialName("unbind_requested_at") val unbindRequestedAt: Long? = null,
    @SerialName("created_at") val createdAt: Long = 0,
)

@Serializable
data class CoupleState(val status: String = "none", val couple: CoupleInfo? = null, @SerialName("history_count") val historyCount: Int = 0)

@Serializable
data class ProfileResult(
    val user: UserBrief,
    val relation: String = "none",
    @SerialName("couple_start_date") val coupleStartDate: String? = null,
    val stats: Map<String, Int> = emptyMap(),
    val entries: List<Entry> = emptyList(),
    @SerialName("next_cursor") val nextCursor: String? = null,
)

@Serializable
data class OkResult(val ok: Boolean = true, val status: String? = null)

@Serializable
data class TimelineQuery(
    val scope: String? = null,
    val cursor: String? = null,
    val limit: Int? = null,
    val from: Long? = null,
    val to: Long? = null,
)

@Serializable
data class NewEntry(
    val content: String,
    val visibility: String = "couple",
    val kind: String = "memo",
    @SerialName("locked_until") val lockedUntil: Long? = null,
    @SerialName("attachment_uids") val attachmentUids: List<String> = emptyList(),
    val title: String? = null,
    val mood: String? = null,
    @SerialName("client_id") val clientId: String? = null,
    @SerialName("occurred_at") val occurredAt: Long? = null,
    @SerialName("is_plan") val isPlan: Boolean? = null,
    val location: NewLocation? = null,
)

@Serializable
data class NewLocation(val name: String)

@Serializable
data class NewComment(
    val content: String,
    @SerialName("client_id") val clientId: String? = null,
)

@Serializable
data class JsonMap(val values: Map<String, JsonElement> = emptyMap())

// ── 小应用平台 ──
@Serializable
data class Miniapp(
    val uid: String,
    val slug: String,
    val name: String,
    val version: String = "",
    val icon: String = "",
    val category: String = "",
    val mode: String = "solo",
    val orientation: String = "portrait",
    val capabilities: List<String> = emptyList(),
    @SerialName("size_bytes") val sizeBytes: Long = 0,
    @SerialName("installed_at") val installedAt: Long = 0,
)
@Serializable
data class MiniappList(val items: List<Miniapp> = emptyList())
@Serializable
data class MiniappDetail(val app: Miniapp, val manifest: JsonElement? = null, val scope: MiniappScope = MiniappScope())
@Serializable
data class MiniappScope(val couple: Boolean = false)
@Serializable
data class MiniappStateEntry(val value: String = "", val rev: Int = 0)
@Serializable
data class MiniappStateMap(val state: Map<String, MiniappStateEntry> = emptyMap())
@Serializable
data class MiniappStateResult(val key: String = "", val rev: Int = 0)
@Serializable
data class ScoreEntry(val username: String = "", val nickname: String = "", val score: Double = 0.0, @SerialName("created_at") val createdAt: Long = 0)
@Serializable
data class ScoreList(val items: List<ScoreEntry> = emptyList())
@Serializable
data class ScoreSubmitResult(val score: Double = 0.0, val best: Double = 0.0)
@Serializable
data class GrantState(val capabilities: List<String> = emptyList())
@Serializable
data class RandomPhoto(val uid: String = "", val url: String = "", val width: Int? = null, val height: Int? = null, @SerialName("created_at") val createdAt: Long = 0)
@Serializable
data class RandomPhotoList(val items: List<RandomPhoto> = emptyList())
@Serializable
data class PublishResult(val delivered: Int = 0)
@Serializable
data class PresenceResult(val count: Int = 0)
/** SSE 帧：presence / message 两种。 */
@Serializable
data class RealtimeEvent(
    val type: String = "",
    val count: Int? = null,
    val from: Int? = null,
    val payload: JsonElement? = null,
)

// ── 仪式（纪念日 / 99 件小事 / 今日一问 / 回忆） ──

@Serializable
data class EventItem(
    val uid: String,
    val title: String,
    val date: String,
    val kind: String = "anniversary",
    val repeat: Boolean = true,
    @SerialName("remind_days") val remindDays: Int = 0,
    val note: String = "",
    @SerialName("next_date") val nextDate: String? = null,
    @SerialName("days_left") val daysLeft: Int? = null,
    @SerialName("passed_days") val passedDays: Int? = null,
    val calendar: String = "solar",
    @SerialName("lunar_label") val lunarLabel: String? = null,
    @SerialName("remind_7") val remind7: Boolean = true,
    @SerialName("remind_1") val remind1: Boolean = true,
    val years: Int? = null,
    @SerialName("created_by") val createdBy: EventCreator? = null,
)

@Serializable data class EventCreator(val uid: String, val nickname: String)

@Serializable data class EventList(val items: List<EventItem> = emptyList())

@Serializable data class EventResult(val event: EventItem)

@Serializable data class Together(val days: Int = 0, @SerialName("day_number") val dayNumber: Int = 0, @SerialName("start_date") val startDate: String? = null)

@Serializable
data class WishItem(
    val uid: String,
    val title: String,
    val note: String = "",
    val done: Boolean = false,
    @SerialName("done_at") val doneAt: Long? = null,
    @SerialName("entry_uid") val entryUid: String? = null,
    val sort: Int = 0,
)

@Serializable data class WishList(val items: List<WishItem> = emptyList(), val total: Int = 0, val done: Int = 0)

@Serializable data class WishResult(val wish: WishItem)

@Serializable data class WishCompleteResult(val wish: WishItem, val entry: Entry? = null)

@Serializable
data class QuestionItem(
    val uid: String,
    val text: String,
    val day: String,
    @SerialName("my_answer") val myAnswer: String? = null,
    @SerialName("partner_answer") val partnerAnswer: String? = null,
    val answered: Boolean = false,
    @SerialName("partner_answered") val partnerAnswered: Boolean = false,
    val revealed: Boolean = false,
)

@Serializable
data class WishTemplate(
    val cat: String = "",
    val title: String = "",
)

@Serializable
data class WishTemplateList(val items: List<WishTemplate> = emptyList())

@Serializable
data class WishBatchResult(
    val items: List<WishItem> = emptyList(),
    val skipped: List<String> = emptyList(),
)

@Serializable
data class EventMemoryYear(
    val year: Int = 0,
    val date: String = "",
    val items: List<Entry> = emptyList(),
)

@Serializable
data class EventMemories(val years: List<EventMemoryYear> = emptyList())

@Serializable
data class QuestionReplay(
    val day: String,
    val text: String,
    val mine: String? = null,
    val partner: String? = null,
)

@Serializable data class QuestionResult(val question: QuestionItem, val replay: QuestionReplay? = null)

@Serializable
data class AnswerResult(
    val question: QuestionItem,
    val revealed: Boolean = false,
    @SerialName("entry_uid") val entryUid: String? = null,
)

@Serializable
data class QuestionHistoryItem(
    val day: String,
    val text: String,
    val mine: String? = null,
    val partner: String? = null,
)

@Serializable data class QuestionHistory(val items: List<QuestionHistoryItem> = emptyList())

@Serializable
data class MemoryCard(
    val uid: String,
    val kind: String = "memo",
    val title: String = "",
    val content: String = "",
    @SerialName("occurred_at") val occurredAt: Long = 0,
    @SerialName("author_uid") val authorUid: String = "",
    @SerialName("author_name") val authorName: String = "",
)

@Serializable data class MemoryYear(val year: String, val items: List<MemoryCard> = emptyList())

@Serializable data class OnThisDay(val day: String = "", val years: List<MemoryYear> = emptyList())

@Serializable data class RandomEntry(val entry: Entry? = null)

@Serializable
data class RecapAuthor(val uid: String = "", val name: String = "", val count: Int = 0)

@Serializable
data class RecapTag(val tag: String = "", val count: Int = 0)

@Serializable
data class RecapQuote(val uid: String = "", val name: String = "", val text: String = "")

@Serializable
data class MonthlyRecap(
    val month: String = "",
    @SerialName("entry_count") val entryCount: Int = 0,
    @SerialName("by_author") val byAuthor: List<RecapAuthor> = emptyList(),
    @SerialName("photo_count") val photoCount: Int = 0,
    val locations: List<String> = emptyList(),
    val tags: List<RecapTag> = emptyList(),
    @SerialName("wishes_done") val wishesDone: Int = 0,
    val games: Int = 0,
    @SerialName("days_written") val daysWritten: Int = 0,
    @SerialName("quote_a") val quoteA: RecapQuote? = null,
    @SerialName("quote_b") val quoteB: RecapQuote? = null,
)

@Serializable data class RecapResult(val recap: MonthlyRecap)

// ---------- 年度回顾 GET /recap/year/:year ----------
@Serializable
data class YearMonthCount(
    val month: Int = 0,
    val count: Int = 0,
)

@Serializable
data class YearRecap(
    val year: Int = 0,
    val bound: Boolean = false,
    @SerialName("together_days") val togetherDays: Int = 0,
    @SerialName("entry_count") val entryCount: Int = 0,
    @SerialName("photo_count") val photoCount: Int = 0,
    val months: List<YearMonthCount> = emptyList(),
    val photos: List<String> = emptyList(),
    @SerialName("wishes_done") val wishesDone: Int = 0,
    @SerialName("question_days") val questionDays: Int = 0,
    val events: List<YearRecapEvent> = emptyList(),
    val tags: List<RecapTag> = emptyList(),
    @SerialName("quote_a") val quoteA: RecapQuote? = null,
    @SerialName("quote_b") val quoteB: RecapQuote? = null,
)

@Serializable
data class YearRecapEvent(
    val uid: String = "",
    val title: String = "",
    val date: String = "",
    val kind: String = "anniversary",
    val repeat: Boolean = false,
)

@Serializable
data class YearRecapResult(
    val recap: YearRecap,
)

// ---------- P-C1 GET /today ----------
@Serializable
data class TodayTogether(
    val days: Int = 0,
    @SerialName("day_number") val dayNumber: Int = 0,
    @SerialName("start_date") val startDate: String? = null,
)

@Serializable
data class TodayQuestion(
    val text: String = "",
    val answered: Boolean = false,
    @SerialName("partner_answered") val partnerAnswered: Boolean = false,
    val revealed: Boolean = false,
)

@Serializable
data class TodaySummary(
    val bound: Boolean = false,
    val partner: UserBrief? = null,
    @SerialName("partner_name") val partnerName: String? = null,
    val together: TodayTogether? = null,
    @SerialName("next_event") val nextEvent: EventItem? = null,
    val question: TodayQuestion? = null,
    @SerialName("partner_latest") val partnerLatest: Entry? = null,
    @SerialName("on_this_day") val onThisDay: Int = 0,
    @SerialName("recorded_days") val recordedDays: Int = 0,
    val greetings: TodayGreetings? = null,
)

@Serializable
data class TodayGreetings(
    val me: GreetingDay = GreetingDay(),
    val partner: GreetingDay? = null,
)

@Serializable
data class GreetingDay(
    val morning_at: Long? = null,
    val night_at: Long? = null,
)

@Serializable
data class GreetingResult(
    val created: Boolean = false,
)

// ---------- P-C2 GET /calendar ----------
@Serializable
data class CalendarDay(
    val mine: Int = 0,
    val partner: Int = 0,
    val plans: Int = 0,
    val events: List<String> = emptyList(),
)

@Serializable
data class CalendarEvent(
    val uid: String,
    val title: String,
    val date: String,
    val kind: String = "custom",
    val repeat: Boolean = false,
)

@Serializable
data class CalendarMonth(
    val month: String,
    val bound: Boolean = false,
    val days: Map<String, CalendarDay> = emptyMap(),
    val plans: List<Entry> = emptyList(),
    val events: List<CalendarEvent> = emptyList(),
)

// ---------- P-C3 GET /widget ----------
@Serializable
data class WidgetEvent(val title: String, val date: String, @SerialName("days_left") val daysLeft: Int)

@Serializable
data class WidgetPhoto(
    val uid: String,
    val url: String,
    val from: String,
    @SerialName("entry_uid") val entryUid: String,
    val caption: String = "",
    val at: Long = 0,
)

@Serializable
data class WidgetSummary(
    val bound: Boolean = false,
    @SerialName("partner_name") val partnerName: String? = null,
    @SerialName("day_number") val dayNumber: Int? = null,
    @SerialName("next_event") val nextEvent: WidgetEvent? = null,
    val photo: WidgetPhoto? = null,
    @SerialName("recorded_days") val recordedDays: Int = 0,
)

// ---------- P-C6 /me/notifications ----------
@Serializable
data class NotifySettings(
    val available: Boolean = false,
    @SerialName("ntfy_url") val ntfyUrl: String? = null,
    val topic: String = "",
    val partner: Boolean = true,
    val event: Boolean = false,
    val capsule: Boolean = false,
)

@Serializable data class NotifyTestResult(val sent: Boolean = false)

// ---------- P-C8 GET /questions/stats（断签不清零） ----------
@Serializable
data class QuestionStats(
    @SerialName("total_days") val totalDays: Int = 0,
    @SerialName("current_run") val currentRun: Int = 0,
    @SerialName("best_run") val bestRun: Int = 0,
    @SerialName("last_together_day") val lastTogetherDay: String? = null,
    @SerialName("answered_today") val answeredToday: String = "none",
)

// ---------- App 内更新 GET /app/latest ----------
@Serializable
data class AppRelease(
    @SerialName("version_code") val versionCode: Long,
    @SerialName("version_name") val versionName: String = "",
    val notes: String? = null,
    val size: Long = 0,
    val sha256: String = "",
    /** 相对路径 `/api/v1/app/releases/<code>.apk`，下载免登录。 */
    val url: String = "",
)

// ---------- 邀请朋友 GET/POST/DELETE /invites ----------
@Serializable
data class InviteCode(
    val id: Long = 0,
    val code: String = "",
    /** 失效时间（Unix 秒），null 表示一直有效。 */
    @SerialName("expires_at") val expiresAt: Long? = null,
    @SerialName("created_at") val createdAt: Long = 0,
    /** open / used / expired */
    val status: String = "open",
    @SerialName("used_at") val usedAt: Long? = null,
)

@Serializable
data class MyInviteList(
    val items: List<InviteCode> = emptyList(),
    val limit: Int = 5,
    @SerialName("open_count") val openCount: Int = 0,
)

@Serializable
data class BlockedUser(
    val user: UserBrief,
    @SerialName("created_at") val createdAt: Long = 0,
)
