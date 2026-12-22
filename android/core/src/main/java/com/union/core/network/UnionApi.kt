package com.union.core.network

import com.union.core.network.dto.AppRelease
import com.union.core.network.dto.Attachment
import com.union.core.network.dto.AuthResult
import com.union.core.network.dto.BlockedUser
import com.union.core.network.dto.CommentPage
import com.union.core.network.dto.CoupleState
import com.union.core.network.dto.Entry
import com.union.core.network.dto.EntryPage
import com.union.core.network.dto.Me
import com.union.core.network.dto.NewEntry
import com.union.core.network.dto.OkResult
import com.union.core.network.dto.ProfileResult
import com.union.core.network.dto.ReactionList
import com.union.core.network.dto.SetupStatus
import com.union.core.network.dto.Tokens
import com.union.core.network.dto.UserBrief
import com.union.core.network.dto.GrantState
import com.union.core.network.dto.MiniappDetail
import com.union.core.network.dto.MiniappList
import com.union.core.network.dto.MiniappStateMap
import com.union.core.network.dto.MiniappStateResult
import com.union.core.network.dto.PresenceResult
import com.union.core.network.dto.PublishResult
import com.union.core.network.dto.RandomPhotoList
import com.union.core.network.dto.ScoreList
import com.union.core.network.dto.ScoreSubmitResult
import com.union.core.network.dto.AnswerResult
import com.union.core.network.dto.EventList
import com.union.core.network.dto.EventResult
import com.union.core.network.dto.MonthlyRecap
import com.union.core.network.dto.OnThisDay
import com.union.core.network.dto.QuestionHistory
import com.union.core.network.dto.QuestionResult
import com.union.core.network.dto.RandomEntry
import com.union.core.network.dto.RecapResult
import com.union.core.network.dto.YearRecap
import com.union.core.network.dto.YearRecapResult
import com.union.core.network.dto.Together
import com.union.core.network.dto.WishCompleteResult
import com.union.core.network.dto.WishList
import com.union.core.network.dto.WishResult
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

interface UnionApi {
    // ── 身份 ──
    @GET("setup/status")
    suspend fun setupStatus(): SetupStatus

    @POST("auth/login")
    suspend fun login(@Body body: Map<String, String>): AuthResult

    @POST("auth/register")
    suspend fun register(@Body body: Map<String, String>): AuthResult

    @POST("setup")
    suspend fun setup(@Body body: Map<String, String>): AuthResult

    @POST("auth/refresh")
    suspend fun refresh(@Body body: Map<String, String>): Tokens

    @POST("auth/logout")
    suspend fun logout(@Body body: Map<String, String>): OkResult

    @GET("me")
    suspend fun me(): Me

    @PATCH("me")
    suspend fun patchMe(@Body body: Map<String, String>): Me

    @PATCH("me")
    suspend fun patchMeBool(@Body body: Map<String, Boolean>): Me

    @POST("me/password")
    suspend fun changePassword(@Body body: Map<String, String>): OkResult

    // ── 条目 ──
    @GET("timeline")
    suspend fun timeline(@Query("cursor") cursor: String?, @Query("limit") limit: Int = 30): EntryPage

    @GET("entries")
    suspend fun myEntries(
        @Query("scope") scope: String = "me",
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 30,
        @Query("from") from: Long? = null,
        @Query("to") to: Long? = null,
    ): EntryPage

    @GET("feed")
    suspend fun feed(
        @Query("scope") scope: String,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 30,
    ): EntryPage

    @GET("search")
    suspend fun search(@Query("q") q: String, @Query("limit") limit: Int = 30): EntryPage

    @GET("trash")
    suspend fun trash(@Query("limit") limit: Int = 30): EntryPage

    @POST("entries")
    suspend fun createEntry(@Body body: NewEntry): Entry

    @GET("entries/{uid}")
    suspend fun entry(@Path("uid") uid: String): Entry

    @retrofit2.http.PATCH("entries/{uid}")
    suspend fun updateEntry(@Path("uid") uid: String, @Body body: Map<String, String>): Entry

    @DELETE("entries/{uid}")
    suspend fun deleteEntry(@Path("uid") uid: String): OkResult

    @POST("entries/{uid}/restore")
    suspend fun restoreEntry(@Path("uid") uid: String): OkResult

    @DELETE("trash/{uid}")
    suspend fun purgeEntry(@Path("uid") uid: String): OkResult

    @POST("entries/{uid}/pin")
    suspend fun pinEntry(@Path("uid") uid: String, @Body body: Map<String, Boolean>): Entry

    @POST("entries/{uid}/reactions")
    suspend fun addReaction(@Path("uid") uid: String, @Body body: Map<String, String>): ReactionList

    @DELETE("entries/{uid}/reactions/{stamp}")
    suspend fun removeReaction(@Path("uid") uid: String, @Path("stamp") stamp: String): ReactionList

    @GET("entries/{uid}/comments")
    suspend fun comments(@Path("uid") uid: String): CommentPage

    @POST("entries/{uid}/comments")
    suspend fun comment(@Path("uid") uid: String, @Body body: Map<String, String>): Entry

    // ── 关系 ──
    @GET("couple")
    suspend fun couple(): CoupleState

    @POST("couple/requests")
    suspend fun requestCouple(@Body body: Map<String, String>): CoupleState

    @POST("couple/requests/{uid}/accept")
    suspend fun acceptCouple(@Path("uid") uid: String): CoupleState

    @POST("couple/requests/{uid}/accept")
    suspend fun acceptCoupleWithBody(@Path("uid") uid: String, @Body body: Map<String, String>): CoupleState

    @POST("couple/requests/{uid}/decline")
    suspend fun declineCouple(@Path("uid") uid: String): CoupleState

    @POST("couple/{uid}/unbind-request")
    suspend fun requestUnbind(@Path("uid") uid: String): CoupleState

    @POST("couple/{uid}/unbind-confirm")
    suspend fun confirmUnbind(@Path("uid") uid: String): CoupleState

    @POST("couple/{uid}/unbind-withdraw")
    suspend fun withdrawUnbind(@Path("uid") uid: String): CoupleState

    @GET("blocks")
    suspend fun blocks(): List<BlockedUser>

    @POST("blocks")
    suspend fun block(@Body body: Map<String, String>): OkResult

    @DELETE("blocks/{uid}")
    suspend fun unblock(@Path("uid") uid: String): OkResult

    @GET("users/search")
    suspend fun searchUsers(@Query("q") q: String): List<UserBrief>

    @GET("users/{username}")
    suspend fun profile(@Path("username") username: String, @Query("cursor") cursor: String? = null): ProfileResult
    // ── 小应用平台 ──
    @GET("miniapps")
    suspend fun miniapps(): MiniappList
    @GET("miniapps/{slug}")
    suspend fun miniapp(@Path("slug") slug: String): MiniappDetail
    @GET("miniapps/{slug}/state")
    suspend fun miniappState(@Path("slug") slug: String): MiniappStateMap
    @PUT("miniapps/{slug}/state")
    suspend fun putMiniappState(@Path("slug") slug: String, @Body body: Map<String, @JvmSuppressWildcards Any?>): MiniappStateResult
    @DELETE("miniapps/{slug}/state")
    suspend fun clearMiniappState(@Path("slug") slug: String): OkResult
    @POST("miniapps/{slug}/scores")
    suspend fun submitMiniappScore(@Path("slug") slug: String, @Body body: Map<String, @JvmSuppressWildcards Any?>): ScoreSubmitResult
    @GET("miniapps/{slug}/scores")
    suspend fun miniappScores(@Path("slug") slug: String, @Query("limit") limit: Int = 20): ScoreList
    @POST("miniapps/{slug}/grants")
    suspend fun grantMiniapp(@Path("slug") slug: String, @Body body: Map<String, String>): OkResult
    @GET("miniapps/{slug}/grants")
    suspend fun miniappGrants(@Path("slug") slug: String): GrantState
    @GET("miniapps/{slug}/photos/random")
    suspend fun miniappPhotos(@Path("slug") slug: String, @Query("count") count: Int = 1): RandomPhotoList
    @POST("miniapps/{slug}/timeline")
    suspend fun miniappPublish(@Path("slug") slug: String, @Body body: Map<String, @JvmSuppressWildcards Any?>): OkResult
    @POST("miniapps/{slug}/events")
    suspend fun publishMiniappEvent(@Path("slug") slug: String, @Body body: Map<String, @JvmSuppressWildcards Any?>): PublishResult
    @GET("miniapps/{slug}/presence")
    suspend fun miniappPresence(@Path("slug") slug: String): PresenceResult

    // ── 仪式：纪念日 / 99 件小事 / 今日一问 / 回忆 ──
    @GET("events")
    suspend fun events(@Query("upcoming") upcoming: Int? = null): EventList

    @POST("events")
    suspend fun createEvent(@Body body: Map<String, @JvmSuppressWildcards Any?>): EventResult

    @PATCH("events/{uid}")
    suspend fun patchEvent(@Path("uid") uid: String, @Body body: Map<String, @JvmSuppressWildcards Any?>): EventResult

    @DELETE("events/{uid}")
    suspend fun deleteEvent(@Path("uid") uid: String): OkResult

    @GET("events/{uid}/memories")
    suspend fun eventMemories(@Path("uid") uid: String): com.union.core.network.dto.EventMemories

    @retrofit2.http.Multipart
    @POST("attachments")
    suspend fun uploadAttachment(
        @retrofit2.http.Part file: okhttp3.MultipartBody.Part,
        @retrofit2.http.Query("client_id") clientId: String? = null,
    ): Attachment

    @GET("me/notifications")
    suspend fun notifySettings(): com.union.core.network.dto.NotifySettings

    @PATCH("me/notifications")
    suspend fun updateNotifySettings(@Body body: Map<String, Boolean>): com.union.core.network.dto.NotifySettings

    @POST("me/notifications/rotate")
    suspend fun rotateNotifyTopic(): com.union.core.network.dto.NotifySettings

    @POST("me/notifications/test")
    suspend fun testNotify(): com.union.core.network.dto.NotifyTestResult

    @GET("widget")
    suspend fun widget(): com.union.core.network.dto.WidgetSummary

    @GET("calendar")
    suspend fun calendar(@retrofit2.http.Query("month") month: String): com.union.core.network.dto.CalendarMonth

    @GET("today")
    suspend fun today(): com.union.core.network.dto.TodaySummary

    @POST("greetings")
    suspend fun sendGreeting(@Body body: Map<String, String>): com.union.core.network.dto.GreetingResult

    @GET("together")
    suspend fun together(): Together

    @GET("wishes")
    suspend fun wishes(): WishList

    @GET("wishes/templates")
    suspend fun wishTemplates(): com.union.core.network.dto.WishTemplateList

    @POST("wishes/batch")
    suspend fun batchWishes(@Body body: Map<String, List<String>>): com.union.core.network.dto.WishBatchResult

    @POST("wishes")
    suspend fun createWish(@Body body: Map<String, @JvmSuppressWildcards Any?>): WishResult

    @POST("wishes/{uid}/complete")
    suspend fun completeWish(@Path("uid") uid: String, @Body body: Map<String, @JvmSuppressWildcards Any?>): WishCompleteResult

    @DELETE("wishes/{uid}")
    suspend fun deleteWish(@Path("uid") uid: String): OkResult

    @GET("questions/stats") suspend fun questionStats(): com.union.core.network.dto.QuestionStats

    /** 发布器起笔提示（3 条）；取不到时客户端用内置的。 */
    @GET("prompts/today") suspend fun promptsToday(): kotlinx.serialization.json.JsonElement

    @GET("questions/today")
    suspend fun todayQuestion(): QuestionResult

    @POST("questions/today/answer")
    suspend fun answerQuestion(@Body body: Map<String, @JvmSuppressWildcards Any?>): AnswerResult

    @GET("questions/history")
    suspend fun questionHistory(@Query("limit") limit: Int = 20): QuestionHistory

    @GET("on-this-day")
    suspend fun onThisDay(): OnThisDay

    @GET("entries/random")
    suspend fun randomEntry(): RandomEntry

    @GET("recap/{month}")
    suspend fun recap(@Path("month") month: String): RecapResult

    @GET("recap/year/{year}")
    suspend fun yearRecap(@Path("year") year: Int): YearRecapResult

    /** 最新未停用的安装包；服务端没有发布时 data 为 null。 */
    @GET("app/latest")
    suspend fun appLatest(): AppRelease?

    // ── 邀请朋友（只返回自己的码，不返回谁用了） ──
    @GET("invites")
    suspend fun myInvites(): com.union.core.network.dto.MyInviteList

    @POST("invites")
    suspend fun createInvite(@Body body: Map<String, Int>): com.union.core.network.dto.InviteCode

    @DELETE("invites/{id}")
    suspend fun deleteInvite(@Path("id") id: Long): OkResult
}
