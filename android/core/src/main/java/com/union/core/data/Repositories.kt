package com.union.core.data

import com.union.core.network.ApiProvider
import com.union.core.network.SessionStore
import com.union.core.network.dto.AuthResult
import com.union.core.network.dto.BlockedUser
import com.union.core.network.dto.CoupleState
import com.union.core.network.dto.Me
import com.union.core.network.dto.ProfileResult
import com.union.core.network.dto.SetupStatus
import com.union.core.network.dto.UserBrief
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.asRequestBody
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AuthRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val store: SessionStore,
    private val db: UnionDatabase,
    private val cache: CacheStore,
    private val shareStaging: ShareStagingStore,
    private val updater: AppUpdater,
) {
    private suspend fun api() = apiProvider.api()

    private val _profile = MutableStateFlow<Me?>(null)

    /**
     * 当前账号资料的唯一来源：换头像、改昵称、单人模式切换后立刻推给所有页面，
     * 各页顶栏头像与「我们」头像不再各自停留在进入页面时拉到的那一份。
     */
    val profile: StateFlow<Me?> = _profile.asStateFlow()

    private fun publish(me: Me): Me {
        _profile.value = me
        com.union.core.designsystem.AvatarOverrides.put(me.uid, me.avatarUid)
        return me
    }

    /**
     * 本地时间轴缓存只属于一个账号：换了人登录就先清掉，避免离线时看到上一个账号的内容。
     * 升级前没有记录的缓存视为当前账号的。
     */
    private suspend fun claimCache(uid: String) {
        val owner = store.cacheOwner()
        if (owner != null && owner != uid) {
            db.entryDao().clear()
            cache.clearOthers(uid)
        }
        if (owner != uid) store.setCacheOwner(uid)
    }

    suspend fun setupStatus(): SetupStatus = api().setupStatus()

    suspend fun login(username: String, password: String): Me =
        api().login(mapOf("username" to username, "password" to password)).persisted()

    suspend fun register(
        username: String,
        password: String,
        nickname: String?,
        inviteCode: String?,
        acceptTos: Boolean = true,
    ): Me =
        api().register(buildMap {
            put("username", username)
            put("password", password)
            nickname?.takeIf { it.isNotBlank() }?.let { put("nickname", it) }
            inviteCode?.takeIf { it.isNotBlank() }?.let { put("invite_code", it) }
            put("accept_tos", acceptTos.toString())
        }).persisted()

    suspend fun setup(username: String, password: String, nickname: String?): Me =
        api().setup(buildMap {
            put("username", username)
            put("password", password)
            nickname?.takeIf { it.isNotBlank() }?.let { put("nickname", it) }
        }).persisted()

    /** 顺带记下当前账号 uid（升级前已登录的会话靠它补上）。 */
    suspend fun me(): Me = api().me().also {
        store.setUid(it.uid)
        claimCache(it.uid)
        cache.write("me", Me.serializer(), it)
        publish(it)
    }

    /** 上次的个人资料快照，冷启动先上屏（名字、头像、单人模式）。 */
    suspend fun meCached(): Me? =
        _profile.value ?: cache.read("me", Me.serializer())?.also { if (_profile.value == null) _profile.value = it }

    /** PATCH /me 的结果同样写回快照并广播。 */
    private suspend fun Me.updated(): Me {
        cache.write("me", Me.serializer(), this)
        return publish(this)
    }

    suspend fun setSoloMode(on: Boolean): Me = api().patchMeBool(mapOf("solo_mode" to on)).updated()

    suspend fun updateProfile(nickname: String?, bio: String?, defaultVisibility: String?): Me =
        api().patchMe(buildMap {
            nickname?.let { put("nickname", it) }
            bio?.let { put("bio", it) }
            defaultVisibility?.let { put("default_visibility", it) }
        }).updated()

    /** 换头像：先上传附件，再 PATCH /me（服务端只接受自己上传的图片）。 */
    suspend fun setAvatar(file: java.io.File, mime: String): Me {
        val body = file.asRequestBody(mime.toMediaTypeOrNull())
        val att = api().uploadAttachment(okhttp3.MultipartBody.Part.createFormData("file", file.name, body))
        return api().patchMe(mapOf("avatar_attachment_uid" to att.uid)).updated()
    }

    suspend fun changePassword(current: String, next: String) {
        api().changePassword(mapOf("current_password" to current, "new_password" to next))
    }

    suspend fun logout() {
        val refresh = store.current()?.refreshToken
        if (refresh != null) {
            runCatching { api().logout(mapOf("refresh_token" to refresh)) }
        }
        store.clear()
        _profile.value = null
        com.union.core.designsystem.AvatarOverrides.clear()
        shareStaging.clear(deleteFiles = true)
        updater.clear()
        // 退出登录后不在设备上留私密内容：时间轴库、首屏快照和图片缓存一并清掉
        runCatching { db.entryDao().clear() }
        runCatching { cache.clearOthers(null) }
    }

    private suspend fun AuthResult.persisted(): Me {
        persist(this)
        cache.write("me", Me.serializer(), user)
        return publish(user)
    }

    private suspend fun persist(result: AuthResult) {
        store.setUid(result.user.uid)
        claimCache(result.user.uid)
        store.save(object : com.union.core.network.TokensLike {
            override val accessToken: String get() = result.tokens.accessToken
            override val refreshToken: String? get() = result.tokens.refreshToken
        })
    }
}

@Singleton
class SocialRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: CacheStore,
) {
    private suspend fun api() = apiProvider.api()

    private val _revision = MutableStateFlow(0)

    /**
     * 情侣关系（绑定、接受、解绑、屏蔽）每变一次加一。时间轴、「我们」、「我」收集它并重新拉取，
     * 不用等下拉刷新才看到 ta 的头像、在一起天数和默认可见范围。
     */
    val revision: StateFlow<Int> = _revision.asStateFlow()

    private fun <T> T.bump(): T { _revision.value += 1; return this }

    suspend fun couple(): CoupleState = api().couple().also { cache.write("couple", CoupleState.serializer(), it) }

    suspend fun coupleCached(): CoupleState? = cache.read("couple", CoupleState.serializer())

    suspend fun requestCouple(username: String): CoupleState = api().requestCouple(mapOf("username" to username)).bump()

    suspend fun acceptCouple(uid: String, startDate: String? = null): CoupleState =
        (if (startDate.isNullOrBlank()) api().acceptCouple(uid)
        else api().acceptCoupleWithBody(uid, mapOf("start_date" to startDate.trim()))).bump()

    suspend fun declineCouple(uid: String): CoupleState = api().declineCouple(uid).bump()

    suspend fun requestUnbind(uid: String): CoupleState = api().requestUnbind(uid).bump()

    suspend fun confirmUnbind(uid: String): CoupleState = api().confirmUnbind(uid).bump()

    suspend fun withdrawUnbind(uid: String): CoupleState = api().withdrawUnbind(uid).bump()

    suspend fun blocks(): List<BlockedUser> = api().blocks()

    suspend fun block(uid: String) = api().block(mapOf("uid" to uid)).bump()

    suspend fun unblock(uid: String) = api().unblock(uid).bump()

    suspend fun searchUsers(q: String): List<UserBrief> = api().searchUsers(q)

    suspend fun profile(username: String): ProfileResult = api().profile(username)
}

@Singleton
class InviteRepository @Inject constructor(private val apiProvider: ApiProvider) {
    private suspend fun api() = apiProvider.api()

    suspend fun mine() = api().myInvites()

    suspend fun create(days: Int) = api().createInvite(mapOf("days" to days))

    suspend fun remove(id: Long) = api().deleteInvite(id)
}
