package com.union.feature.timeline

import kotlinx.coroutines.flow.drop
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.union.core.data.ComposeMedia
import com.union.core.data.ComposerDraft
import com.union.core.data.ComposerImage
import com.union.core.data.DefaultVisibilityPolicy
import com.union.core.data.DefaultVisibilityStore
import com.union.core.data.EntryRepository
import com.union.core.network.toDisplayMessage
import com.union.core.data.OfflineQueuedException
import com.union.core.data.PendingEntry
import com.union.core.data.PendingQueue
import com.union.core.data.ShareIntentParser
import com.union.core.data.WidgetSyncer
import com.union.core.designsystem.MemberRoles
import com.union.core.network.UnionApiException
import com.union.core.network.dto.Entry
import com.union.core.network.dto.NewEntry
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** 时间轴页顶部三个分段：并集 / 只属于我 / 广场。 */
enum class Space(val key: String, val label: String, val scope: String?) {
    Union("timeline", "并集", null),
    Mine("me", "我的", "me"),
    Square("square", "广场", "public"),
}

/** 「只属于我」「广场」各自的列表、翻页游标与加载状态。 */
data class SpaceFeed(
    val items: List<Entry> = emptyList(),
    val cursor: String? = null,
    val loading: Boolean = false,
    val loadingMore: Boolean = false,
    val loaded: Boolean = false,
    val error: String? = null,
)

data class TimelineUiState(
    val loading: Boolean = true,
    val items: List<Entry> = emptyList(),
    val pending: List<PendingEntry> = emptyList(),
    val error: String? = null,
    val notice: String? = null,
    val composerOpen: Boolean = false,
    val posting: Boolean = false,
    val defaultVisibility: String = "couple",
    val scope: String = "timeline",
    /** 今天的聚合请求失败且没有旧数据：英雄区显示错误卡。 */
    val todayFailed: Boolean = false,
    /** 下拉刷新进行中。 */
    val refreshing: Boolean = false,
    val space: Space = Space.Union,
    val feeds: Map<Space, SpaceFeed> = emptyMap(),
    val today: com.union.core.network.dto.TodaySummary? = null,
    val myUid: String = "",
    val myUsername: String = "",
    val myName: String = "我",
    val myAvatarUid: String? = null,
    val questionStats: com.union.core.network.dto.QuestionStats? = null,
    /** 发布器草稿（自动保存）；restored=true 时提示"找回了你没写完的草稿"。 */
    val draft: ComposerDraft = ComposerDraft(),
    val draftRestored: Boolean = false,
    val composerHint: String? = null,
    /** 服务端今日起笔提示；空则用内置的。 */
    val starterPrompts: List<String> = emptyList(),
    /** 刚发出的条目：6 秒内可撤回。 */
    val undoEntry: Entry? = null,
    /** P-C10：单人模式（未绑定或无绑定意愿时的私有日记）。 */
    val soloMode: Boolean = false,
    /** 当前情侣绑定状态（用于展示待确认邀请等）。 */
    val pendingCouple: com.union.core.network.dto.CoupleState? = null,
    /** 长按多选写草稿模式。 */
    val selectMode: Boolean = false,
    val selectedUids: Set<String> = emptySet(),
    val draftImporting: Boolean = false,
    val greetingBusy: Boolean = false,
) {
    /** 是否已绑定情侣（today 未加载前按已绑定处理，避免误把 couple 置灰）。 */
    val bound: Boolean get() = today?.bound ?: true
}

@HiltViewModel
class TimelineViewModel @Inject constructor(
    private val repo: EntryRepository,
    private val queue: PendingQueue,
    private val rituals: com.union.core.data.RitualRepository,
    private val media: ComposeMedia,
    private val auth: com.union.core.data.AuthRepository,
    private val social: com.union.core.data.SocialRepository,
    private val widgetSyncer: WidgetSyncer,
    private val defaultVisStore: DefaultVisibilityStore,
    private val session: com.union.core.network.SessionStore,
) : ViewModel() {
    private var saveJob: kotlinx.coroutines.Job? = null
    private var visObserveJob: kotlinx.coroutines.Job? = null
    private val _state = MutableStateFlow(TimelineUiState())
    val state: StateFlow<TimelineUiState> = _state.asStateFlow()

    init {
        // 资料变了（换头像、改昵称）立刻跟上，不等下次进页面
        viewModelScope.launch {
            auth.profile.collect { me ->
                if (me == null) return@collect
                // 别的页（我、绑定引导）切了单人模式：默认可见范围跟着变，避免本该私密的内容发成共享
                val stored = defaultVisStore.get(me.uid)
                _state.update {
                    if (it.myUid.isNotBlank() && it.myUid != me.uid) it else it.copy(
                        myUid = me.uid,
                        myUsername = me.username,
                        myName = me.nickname.ifBlank { me.username },
                        myAvatarUid = me.avatarUid,
                        soloMode = me.soloMode,
                        defaultVisibility = if (me.soloMode) "private" else DefaultVisibilityPolicy.effective(stored, it.today?.bound ?: true),
                    )
                }
            }
        }
        // 绑定、解绑、屏蔽后（在「绑定与屏蔽」或绑定引导里操作）这里跟着刷新
        viewModelScope.launch {
            social.revision.drop(1).collect { refresh() }
        }
        // 详情页删了、盖章、评论了：卡片就地更新（三个分栏都改）
        viewModelScope.launch {
            repo.changes.collect { ch ->
                _state.update { s ->
                    when (ch) {
                        is com.union.core.data.EntryRepository.Change.Deleted -> s.copy(
                            items = s.items.filterNot { it.uid == ch.uid },
                            feeds = s.feeds.mapValues { (_, f) -> f.copy(items = f.items.filterNot { it.uid == ch.uid }) },
                        )
                        is com.union.core.data.EntryRepository.Change.Updated -> s.copy(
                            items = s.items.map { if (it.uid == ch.entry.uid) ch.entry else it },
                            feeds = s.feeds.mapValues { (_, f) -> f.copy(items = f.items.map { if (it.uid == ch.entry.uid) ch.entry else it }) },
                        )
                    }
                }
            }
        }
        // 待发队列变化时更新界面（发送成功会从队列移除）
        viewModelScope.launch {
            queue.observe().collect { list -> _state.update { it.copy(pending = list) } }
        }
        // 本地缓存先上屏：断网也能看到上次同步的内容
        viewModelScope.launch {
            repo.observeTimeline().collect { cached ->
                if (cached.isNotEmpty()) _state.update { s -> if (s.items.isEmpty()) s.copy(items = cached, loading = false) else s }
            }
        }
        observeDefaultVisibility(null)
        load(prefill = true)
        // 账号变了（退出/换号）：发布器草稿、多选等内存状态全部清掉，不带到下一个账号
        viewModelScope.launch {
            var first = true
            var last: String? = null
            session.uid.collect { uid ->
                if (!first && uid != last) {
                    _state.update {
                        it.copy(
                            myUid = "",
                            myUsername = "",
                            myName = "",
                            myAvatarUid = null,
                            draft = ComposerDraft(),
                            composerOpen = false,
                            selectMode = false,
                            selectedUids = emptySet(),
                            draftRestored = false,
                            composerHint = null,
                            items = emptyList(),
                            today = null,
                            pending = emptyList(),
                            feeds = emptyMap(),
                            space = Space.Union,
                        )
                    }
                    if (!uid.isNullOrBlank()) load()
                }
                first = false
                last = uid
            }
        }
    }

    private fun observeDefaultVisibility(uid: String?) {
        visObserveJob?.cancel()
        visObserveJob = viewModelScope.launch {
            defaultVisStore.observe(uid).collect { stored ->
                val bound = _state.value.today?.bound ?: true
                _state.update { st ->
                    st.copy(
                        defaultVisibility = if (st.soloMode) "private" else DefaultVisibilityPolicy.effective(stored, bound),
                    )
                }
            }
        }
    }

    /** 冷启动：上次的资料、今天聚合、答题统计先上屏，联网结果回来再覆盖；已有新数据就不动。 */
    private suspend fun prefillFromCache() {
        val me = runCatching { auth.meCached() }.getOrNull()
        val today = runCatching { rituals.todayCached() }.getOrNull()
        val stats = runCatching { rituals.questionStatsCached() }.getOrNull()
        if (me != null) {
            MemberRoles.bindCouple(me.uid, today?.partner?.uid)
        }
        val storedVis = me?.let { defaultVisStore.get(it.uid) }
        _state.update { st ->
            val t = st.today ?: today
            // 联网的 me() 已经先回来了（myUid 已填）就不拿旧快照覆盖
            val useMe = me != null && st.myUid.isBlank()
            val solo = if (useMe) me!!.soloMode else st.soloMode
            val base = st.copy(today = t, questionStats = st.questionStats ?: stats)
            if (!useMe) base else base.copy(
                myUid = me!!.uid,
                myUsername = me.username,
                myName = me.nickname.ifBlank { me.username },
                myAvatarUid = me.avatarUid,
                soloMode = solo,
                defaultVisibility = if (solo) "private" else DefaultVisibilityPolicy.effective(storedVis ?: "couple", t?.bound ?: true),
            )
        }
        if (me != null && _state.value.myUid == me.uid) observeDefaultVisibility(me.uid)
    }

    fun load(prefill: Boolean = false): kotlinx.coroutines.Job {
        return viewModelScope.launch {
            if (prefill) prefillFromCache()
            _state.update { it.copy(loading = it.items.isEmpty(), error = null) }
            // 先试着把离线期间攒下的条目补发出去，避免与刷新竞争
            runCatching { queue.flush() }
            // 并发拉取首屏所需的 5 个独立接口，避免串行瀑布
            val (meRes, coupleRes, todayRes, statsRes, timelineRes) = coroutineScope {
                val meDef = async { runCatching { auth.me() } }
                val coupleDef = async { runCatching { social.couple() } }
                val todayDef = async { runCatching { rituals.today() } }
                val statsDef = async { runCatching { rituals.questionStats() } }
                val timelineDef = async { runCatching { repo.refreshTimeline() } }
                LoadBundle(meDef.await(), coupleDef.await(), todayDef.await(), statsDef.await(), timelineDef.await())
            }
            var myUid: String? = _state.value.myUid.ifBlank { null }
            meRes.onSuccess { me ->
                myUid = me.uid
                val storedVis = defaultVisStore.get(me.uid)
                _state.update { st ->
                    val bound = todayRes.getOrNull()?.bound ?: st.today?.bound ?: true
                    st.copy(
                        myUid = me.uid,
                        myUsername = me.username,
                        myName = me.nickname.ifBlank { me.username },
                        myAvatarUid = me.avatarUid,
                        soloMode = me.soloMode,
                        defaultVisibility = if (me.soloMode) "private" else DefaultVisibilityPolicy.effective(storedVis, bound),
                    )
                }
                observeDefaultVisibility(me.uid)
            }
            coupleRes.onSuccess { c -> _state.update { it.copy(pendingCouple = c) } }
            todayRes.onSuccess { t ->
                val partner = t.partner
                if (myUid != null) {
                    MemberRoles.bindCouple(myUid, partner?.uid)
                }
                val storedVis = defaultVisStore.get(myUid)
                _state.update { st ->
                    st.copy(
                        today = t,
                        todayFailed = false,
                        defaultVisibility = if (st.soloMode) "private" else DefaultVisibilityPolicy.effective(storedVis, t.bound),
                    )
                }
            }.onFailure {
                if (myUid != null) MemberRoles.bindCouple(myUid, _state.value.today?.partner?.uid)
                _state.update { st -> if (st.today == null) st.copy(todayFailed = true) else st }
            }
            statsRes.onSuccess { q -> _state.update { it.copy(questionStats = q) } }
            timelineRes
                .onSuccess { items -> _state.update { it.copy(loading = false, items = items) } }
                .onFailure { e ->
                    _state.update {
                        if (it.items.isNotEmpty()) it.copy(loading = false, notice = "离线中，先看到的是上次的内容")
                        else it.copy(loading = false, error = (e as? UnionApiException)?.message ?: "加载失败，下拉重试")
                    }
                }
            // 今天页刷新时同步小组件摘要缓存（失败不清旧缓存）
            runCatching { widgetSyncer.refresh() }
        }
    }

    private data class LoadBundle(
        val me: Result<com.union.core.network.dto.Me>,
        val couple: Result<com.union.core.network.dto.CoupleState>,
        val today: Result<com.union.core.network.dto.TodaySummary>,
        val stats: Result<com.union.core.network.dto.QuestionStats>,
        val timeline: Result<List<Entry>>,
    )

    /** 拉今天的聚合；失败且还没有旧数据时标记 todayFailed，英雄区据此显示错误卡。 */
    private suspend fun fetchToday(myUid: String?) {
        runCatching { rituals.today() }
            .onSuccess { t ->
                val partner = t.partner
                if (partner != null && myUid != null) {
                    MemberRoles.bindCouple(myUid, partner.uid)
                }
                val storedVis = defaultVisStore.get(myUid)
                _state.update { st ->
                    st.copy(
                        today = t,
                        todayFailed = false,
                        defaultVisibility = if (st.soloMode) "private" else DefaultVisibilityPolicy.effective(storedVis, t.bound),
                    )
                }
            }
            .onFailure { _state.update { st -> if (st.today == null) st.copy(todayFailed = true) else st } }
    }

    /** 英雄区错误卡的「重试」。 */
    fun retryToday() {
        viewModelScope.launch {
            _state.update { it.copy(todayFailed = false) }
            fetchToday(_state.value.myUid.ifBlank { null })
        }
    }

    /** 下拉刷新：并集段重拉全部，其他分段重拉各自的列表。 */
    fun refresh() {
        val space = _state.value.space
        viewModelScope.launch {
            _state.update { it.copy(refreshing = true) }
            if (space == Space.Union) {
                load().join()
            } else {
                fetchFeedFresh(space)
            }
            _state.update { it.copy(refreshing = false) }
        }
    }

    private suspend fun fetchFeedFresh(space: Space) {
        runCatching { fetchFeed(space, null) }
            .onSuccess { page -> updateFeed(space) { SpaceFeed(items = page.items, cursor = page.nextCursor, loaded = true) } }
            .onFailure { updateFeed(space) { f -> f.copy(error = if (f.items.isEmpty()) "没能加载，再试一次" else null) } }
    }

    fun selectSpace(space: Space) {
        _state.update { it.copy(space = space, selectMode = false, selectedUids = emptySet()) }
        if (space != Space.Union && _state.value.feeds[space]?.loaded != true) loadFeed(space)
    }

    fun loadFeed(space: Space) {
        val scope = space.scope ?: return
        if (_state.value.feeds[space]?.loading == true) return
        viewModelScope.launch {
            // 第一次切到这个标签：先摆上次的第一页，联网结果回来再覆盖
            if (_state.value.feeds[space]?.items.isNullOrEmpty()) {
                val cached = runCatching {
                    if (space == Space.Mine) repo.myEntriesPageCached() else repo.feedPageCached(scope)
                }.getOrNull()
                if (cached != null && cached.items.isNotEmpty()) {
                    updateFeed(space) { f -> if (f.items.isEmpty()) f.copy(items = cached.items) else f }
                }
            }
            updateFeed(space) { it.copy(loading = it.items.isEmpty(), error = null) }
            runCatching { fetchFeed(space, null) }
                .onSuccess { page -> updateFeed(space) { SpaceFeed(items = page.items, cursor = page.nextCursor, loaded = true) } }
                .onFailure { updateFeed(space) { f -> f.copy(loading = false, error = if (f.items.isEmpty()) "没能加载，再试一次" else null) } }
        }
    }

    fun loadMoreFeed(space: Space) {
        val scope = space.scope ?: return
        val f = _state.value.feeds[space] ?: return
        val cursor = f.cursor ?: return
        if (f.loading || f.loadingMore) return
        viewModelScope.launch {
            updateFeed(space) { it.copy(loadingMore = true) }
            runCatching { fetchFeed(space, cursor) }
                .onSuccess { page ->
                    updateFeed(space) { cur ->
                        val seen = cur.items.map { it.uid }.toSet()
                        cur.copy(items = cur.items + page.items.filterNot { it.uid in seen }, cursor = page.nextCursor, loadingMore = false)
                    }
                }
                .onFailure { updateFeed(space) { cur -> cur.copy(loadingMore = false) } }
        }
    }

    private suspend fun fetchFeed(space: Space, cursor: String?) =
        if (space == Space.Mine) repo.myEntriesPage(cursor) else repo.feedPage(space.scope.orEmpty(), cursor)

    private fun updateFeed(space: Space, transform: (SpaceFeed) -> SpaceFeed) {
        _state.update { s -> s.copy(feeds = s.feeds + (space to transform(s.feeds[space] ?: SpaceFeed()))) }
    }

    fun sendGreeting() {
        if (_state.value.greetingBusy) return
        viewModelScope.launch {
            _state.update { it.copy(greetingBusy = true) }
            val hour = java.time.LocalTime.now().hour
            val before = com.union.core.data.greetingUi(_state.value.today?.greetings, hour)
            runCatching { rituals.sendGreeting(before.kind) }
                .onSuccess { res ->
                    val who = _state.value.today?.partner?.nickname?.ifBlank { null } ?: _state.value.today?.partner?.username ?: "ta"
                    val notice = if (res.created) "${before.label} · 已告诉 $who" else "今天已经说过${before.label}啦"
                    runCatching { rituals.today() }.onSuccess { t -> _state.update { it.copy(today = t) } }
                    _state.update { it.copy(greetingBusy = false, notice = notice) }
                }
                .onFailure { e ->
                    _state.update { it.copy(greetingBusy = false, notice = e.toDisplayMessage("没能发出去，再试一次")) }
                }
        }
    }

    /** P-C10：进入或退出单人模式（私有日记，只有自己能看到）。 */
    fun setSoloMode(on: Boolean) {
        viewModelScope.launch {
            _state.update { it.copy(notice = null) }
            runCatching { auth.setSoloMode(on) }
                .onSuccess { me ->
                    _state.update { st ->
                        val stored = defaultVisStore.get(st.myUid)
                        st.copy(
                            soloMode = me.soloMode,
                            defaultVisibility = if (me.soloMode) "private" else DefaultVisibilityPolicy.effective(stored, st.today?.bound ?: true),
                        )
                    }
                }
                .onFailure { e ->
                    _state.update { it.copy(notice = e.toDisplayMessage()) }
                }
        }
    }

    fun openComposer() {
        prepareDraft()
        _state.update { it.copy(composerOpen = true) }
        loadStarterPrompts()
    }

    private var promptsLoaded = false

    private fun loadStarterPrompts() {
        if (promptsLoaded) return
        viewModelScope.launch {
            val list = rituals.promptsToday()
            if (list.isNotEmpty()) {
                promptsLoaded = true
                _state.update { it.copy(starterPrompts = list) }
            }
        }
    }

    /** 系统分享直达：带入文本与最多 9 张图片进入发布器（确保拷贝至 filesDir/compose-media），默认可见性按用户设置。 */
    fun openComposerWithShare(text: String, imagePaths: List<String>) {
        val saved = media.loadDraft() ?: ComposerDraft()
        val mergedText = when {
            text.isBlank() -> saved.content
            saved.content.isBlank() -> text
            else -> "$text\n\n${saved.content}"
        }
        val existingPaths = saved.images.map { it.path }.toSet()
        val newImages = imagePaths
            .distinct()
            .filterNot { it in existingPaths }
            .map { ComposerImage(path = it, uploading = true) }
        val mergedImages = (newImages + saved.images).take(ShareIntentParser.MAX_IMAGES)
        val vis = saved.visibility?.let { DefaultVisibilityPolicy.normalize(it) }?.takeIf { allowed(it, saved.capsule) } ?: defaultVisibilityFor(saved.capsule)
        val nextDraft = saved.copy(
            content = mergedText,
            visibility = vis,
            images = mergedImages,
        )
        media.saveDraft(nextDraft)
        _state.update {
            it.copy(
                draft = nextDraft,
                draftRestored = false,
                composerHint = null,
                composerOpen = true,
            )
        }
        viewModelScope.launch {
            newImages.forEach { img ->
                // 确保分享带入的图片始终落在私有目录 filesDir/compose-media/
                val privateFile = runCatching { media.importFile(java.io.File(img.path)) }.getOrNull()
                if (privateFile != null && privateFile.absolutePath != img.path) {
                    updateDraft { d ->
                        d.copy(
                            images = d.images.map {
                                if (it.path == img.path) it.copy(path = privateFile.absolutePath) else it
                            },
                        )
                    }
                    upload(privateFile.absolutePath)
                } else {
                    upload(img.path)
                }
            }
        }
    }

    // ---------- 长按多选写草稿 ----------

    fun enterSelectMode(uid: String) {
        _state.update { it.copy(selectMode = true, selectedUids = it.selectedUids + uid) }
    }

    fun toggleSelect(uid: String) {
        _state.update { st ->
            if (!st.selectMode) return@update st
            val next = if (uid in st.selectedUids) st.selectedUids - uid else st.selectedUids + uid
            if (next.isEmpty()) st.copy(selectMode = false, selectedUids = emptySet())
            else st.copy(selectedUids = next)
        }
    }

    fun exitSelectMode() {
        _state.update { it.copy(selectMode = false, selectedUids = emptySet(), draftImporting = false) }
    }

    /** 把多选条目的文本与图片流拷贝到私有目录 filesDir/compose-media 后写入发布器草稿。 */
    fun composeDraftFromSelected() {
        val st = _state.value
        if (st.draftImporting || st.selectedUids.isEmpty()) return
        val selectedEntries = st.items.filter { it.uid in st.selectedUids && !it.locked }
        if (selectedEntries.isEmpty()) {
            _state.update { it.copy(selectMode = false, selectedUids = emptySet(), notice = "选中的条目已封存，无法写草稿") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(draftImporting = true) }
            val saved = media.loadDraft() ?: _state.value.draft
            val texts = selectedEntries.mapNotNull { it.content?.trim()?.takeIf { s -> s.isNotBlank() } }
            val mergedText = buildList {
                if (saved.content.isNotBlank()) add(saved.content.trim())
                addAll(texts)
            }.joinToString("\n\n")

            val existingPaths = saved.images.map { it.path }.toSet()
            val remainingSlots = (ShareIntentParser.MAX_IMAGES - saved.images.size).coerceAtLeast(0)
            val newImages = mutableListOf<ComposerImage>()
            if (remainingSlots > 0) {
                val photos = selectedEntries
                    .flatMap { e -> e.attachments.filter { it.mimeType.startsWith("image/") } }
                    .take(remainingSlots)
                for (att in photos) {
                    val localFile = runCatching {
                        repo.downloadAttachmentToPrivate(att.uid, att.filename, att.mimeType)
                    }.getOrNull()
                    if (localFile != null && localFile.absolutePath !in existingPaths) {
                        newImages += ComposerImage(path = localFile.absolutePath, uploading = false)
                    }
                }
            }

            val vis = saved.visibility?.let { DefaultVisibilityPolicy.normalize(it) }?.takeIf { allowed(it, saved.capsule) } ?: defaultVisibilityFor(saved.capsule)
            val nextDraft = saved.copy(
                content = mergedText,
                visibility = vis,
                images = saved.images + newImages,
            )
            media.saveDraft(nextDraft)
            _state.update {
                it.copy(
                    draft = nextDraft,
                    draftRestored = false,
                    selectMode = false,
                    selectedUids = emptySet(),
                    draftImporting = false,
                    composerHint = if (newImages.isNotEmpty()) "已把 ${newImages.size} 张图保存到本地草稿" else null,
                    composerOpen = true,
                )
            }
        }
    }

    fun closeComposer() {
        saveJob?.cancel()
        val d = _state.value.draft
        media.saveDraft(d)
        _state.update {
            it.copy(composerOpen = false, composerHint = null, notice = if (d.isEmpty) it.notice else "草稿已保存")
        }
    }
    fun clearNotice() = _state.update { it.copy(notice = null) }

    // ---------- 发布器（P-C4） ----------

    /** 打开发布器时调用：恢复草稿；未绑定时默认私密（couple 不可选）。 */
    private fun prepareDraft() {
        val saved = media.loadDraft()
        val st = _state.value
        val base = saved ?: ComposerDraft()
        val vis = base.visibility?.let { DefaultVisibilityPolicy.normalize(it) }?.takeIf { allowed(it, base.capsule) } ?: defaultVisibilityFor(base.capsule)
        _state.update { it.copy(draft = base.copy(visibility = vis), draftRestored = saved != null && !saved.isEmpty, composerHint = null) }
        if (!st.bound && base.visibility != null && base.visibility != vis) {
            _state.update { it.copy(composerHint = "还没有绑定情侣，已改为「私密」") }
        }
    }

    private fun defaultVisibilityFor(capsule: Boolean): String {
        val st = _state.value
        val d = st.defaultVisibility
        return when {
            !st.bound -> "private"
            capsule && d !in setOf("couple", "private") -> "couple"
            else -> d
        }
    }

    /** 当前关系下这一档能不能选（未绑定时 couple 置灰；胶囊只能 couple/private）。 */
    fun allowed(vis: String, capsule: Boolean = _state.value.draft.capsule): Boolean {
        val bound = _state.value.bound
        if (!bound && vis == "couple") return false
        if (capsule && vis !in setOf("couple", "private")) return false
        return true
    }

    fun updateDraft(transform: (ComposerDraft) -> ComposerDraft) {
        _state.update { it.copy(draft = transform(it.draft), composerHint = null) }
        saveJob?.cancel()
        saveJob = viewModelScope.launch {
            kotlinx.coroutines.delay(1_000)
            media.saveDraft(_state.value.draft)
        }
    }

    fun setCapsule(on: Boolean) = updateDraft { d ->
        val vis = d.visibility ?: "private"
        d.copy(capsule = on, visibility = if (on && vis !in setOf("couple", "private")) defaultVisibilityFor(true) else vis)
    }

    fun dismissDraftRestored() = _state.update { it.copy(draftRestored = false) }

    fun discardDraft() {
        media.delete(_state.value.draft.images.map { it.path })
        media.clearDraft()
        _state.update { it.copy(draft = ComposerDraft(visibility = defaultVisibilityFor(false)), draftRestored = false) }
    }

    fun addImages(uris: List<android.net.Uri>) {
        uris.take((9 - _state.value.draft.images.size).coerceAtLeast(0)).forEach { uri ->
            viewModelScope.launch {
                val file = runCatching { media.importUri(uri) }.getOrElse { e ->
                    _state.update { it.copy(composerHint = e.message ?: "没读出这张图，换一张试试") }
                    return@launch
                }
                updateDraft { d -> d.copy(images = d.images + ComposerImage(path = file.absolutePath, uploading = true)) }
                upload(file.absolutePath)
            }
        }
    }

    /** 在线即时上传；失败只标记这一张（可单独重试），发布时没传上的图交给离线队列。 */
    fun upload(path: String) {
        updateImage(path) { it.copy(uploading = true, error = null) }
        viewModelScope.launch {
            val file = java.io.File(path)
            runCatching { repo.upload(file, media.mimeOf(file)) }
                .onSuccess { att -> updateImage(path) { it.copy(uid = att.uid, uploading = false, error = null) } }
                .onFailure { e ->
                    val offline = e is java.io.IOException && e !is UnionApiException
                    updateImage(path) {
                        it.copy(uploading = false, error = if (offline) com.union.core.data.OFFLINE_IMAGE_NOTE else e.toDisplayMessage("没传上去，再试一次"))
                    }
                }
        }
    }

    fun removeImage(path: String) {
        media.delete(listOf(path))
        updateDraft { d -> d.copy(images = d.images.filterNot { it.path == path }) }
    }

    private fun updateImage(path: String, f: (ComposerImage) -> ComposerImage) =
        updateDraft { d -> d.copy(images = d.images.map { if (it.path == path) f(it) else it }) }

    fun post() {
        val st = _state.value
        val d = st.draft
        if (st.posting) return
        val text = d.content.trim()
        val vis = d.visibility ?: defaultVisibilityFor(d.capsule)
        when {
            text.isEmpty() && d.images.isEmpty() -> return _state.update { it.copy(composerHint = "写一句话，或选一张照片") }
            d.images.any { it.uploading } -> return _state.update { it.copy(composerHint = "照片还在上传，稍等一下") }
            !allowed(vis, d.capsule) -> return _state.update {
                it.copy(composerHint = if (d.capsule) "时空胶囊只能选「情侣」或「私密」" else "绑定情侣后才能选这一级")
            }
            d.capsule && d.capsuleDays < 1 -> return _state.update { it.copy(composerHint = "开启时间要晚于现在") }
        }
        val lockedUntil = if (d.capsule) System.currentTimeMillis() / 1000 + d.capsuleDays * 86_400L else null
        val uploaded = d.images.mapNotNull { it.uid }
        val local = d.images.filter { it.uid == null }.map { it.path }
        viewModelScope.launch {
            _state.update { it.copy(posting = true, error = null, composerHint = null) }
            runCatching {
                repo.create(
                    NewEntry(
                        content = text,
                        visibility = vis,
                        kind = if (lockedUntil != null) "capsule" else "memo",
                        lockedUntil = lockedUntil,
                        attachmentUids = uploaded,
                        mood = d.mood?.takeIf { it.isNotBlank() },
                        location = d.place?.trim()?.takeIf { it.isNotEmpty() }?.let { com.union.core.network.dto.NewLocation(it) },
                    ),
                    localImages = local,
                )
            }.onSuccess { created ->
                finishPost(uploadedPaths = d.images.filter { it.uid != null }.map { it.path })
                _state.update { it.copy(undoEntry = created) }
                load()
            }.onFailure { e ->
                if (e is OfflineQueuedException) {
                    // 断网：已进待发队列（含未传的图），草稿清掉，列表里显示"待送达"
                    finishPost(uploadedPaths = d.images.filter { it.uid != null }.map { it.path })
                    _state.update { it.copy(notice = "已离线保存，联网后自动发出") }
                } else {
                    // 失败保留草稿，用户改完再发
                    _state.update { it.copy(posting = false, composerHint = e.toDisplayMessage("没发出去，再试一次")) }
                }
            }
        }
    }

    private fun finishPost(uploadedPaths: List<String>) {
        saveJob?.cancel()
        media.delete(uploadedPaths)
        media.clearDraft()
        _state.update {
            it.copy(posting = false, composerOpen = false, draft = ComposerDraft(), draftRestored = false, composerHint = null)
        }
    }

    /** 发布成功 Toast 的「撤回」：进回收站。 */
    fun undoPost() {
        val e = _state.value.undoEntry ?: return
        _state.update { it.copy(undoEntry = null) }
        delete(e)
        _state.update { it.copy(notice = "已撤回，可在回收站找回") }
    }

    fun clearUndo() = _state.update { it.copy(undoEntry = null) }

    fun retryPending(p: PendingEntry) {
        viewModelScope.launch {
            runCatching { queue.retry(p.clientId) }
                .onFailure { e -> _state.update { it.copy(notice = e.message ?: "没成功，再试一次") } }
            load()
        }
    }

    fun discardPending(p: PendingEntry) {
        viewModelScope.launch { queue.discard(p.clientId) }
    }

    fun react(entry: Entry, stamp: String) {
        val mine = entry.reactions.firstOrNull { it.stamp == stamp }?.mine == true
        viewModelScope.launch {
            runCatching { repo.react(entry.uid, stamp, mine) }
                .onSuccess { list ->
                    _state.update { s ->
                        s.copy(
                            items = s.items.map { if (it.uid == entry.uid) it.copy(reactions = list) else it },
                            feeds = s.feeds.mapValues { (_, f) ->
                                f.copy(items = f.items.map { if (it.uid == entry.uid) it.copy(reactions = list) else it })
                            },
                        )
                    }
                }
        }
    }

    fun delete(entry: Entry) {
        viewModelScope.launch {
            runCatching { repo.delete(entry.uid) }
                .onSuccess { /* 由 repo.changes 统一从三个分栏移除 */ }
                .onFailure { e ->
                    _state.update { it.copy(error = (e as? UnionApiException)?.message ?: "没删掉，再试一次") }
                }
        }
    }
}
