package com.union.feature.rituals

import kotlinx.coroutines.flow.drop
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.union.core.data.AuthRepository
import com.union.core.data.RitualRepository
import com.union.core.data.togetherDayNumber
import com.union.core.data.togetherStartDate
import com.union.core.designsystem.MemberRoles
import com.union.core.designsystem.MemberSlot
import com.union.core.network.dto.Entry
import com.union.core.network.dto.EventItem
import com.union.core.network.dto.EventMemoryYear
import com.union.core.network.dto.MonthlyRecap
import com.union.core.network.dto.OnThisDay
import com.union.core.network.dto.QuestionHistoryItem
import com.union.core.network.dto.QuestionItem
import com.union.core.network.dto.QuestionReplay
import com.union.core.network.dto.QuestionStats
import com.union.core.network.dto.UserBrief
import com.union.core.network.dto.WishItem
import com.union.core.network.dto.WishTemplate
import com.union.core.network.dto.YearRecap
import com.union.core.network.toDisplayMessage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.Calendar
import javax.inject.Inject

/** 子页标签与时间轴分段一样都是两个字，四段等宽不挤；页内标题仍用全称（今日一问 / 99 件小事）。 */
enum class RitualTab(val label: String) {
    Question("一问"),
    Wishes("小事"),
    Events("纪念"),
    Memories("回忆"),
}

/** 99 件小事内置兜底模板（离线或接口异常时可用，与 Web wishTemplates 同源五类）。 */
val FALLBACK_WISH_CATS: List<Pair<String, String>> = listOf(
    "eat" to "一起吃",
    "go" to "一起去",
    "do" to "一起做",
    "learn" to "一起学",
    "mark" to "一起纪念",
)

private val FALLBACK_TEMPLATES: List<WishTemplate> = listOf(
    "eat" to listOf(
        "一起做一顿完整的晚饭", "吃一次火锅，涮到什么都想不起来", "在家做一次手工披萨", "清晨去吃一碗街边的早点",
        "各自挑一家对方没去过的店", "一起包一次饺子", "深夜点一份宵夜，不看时间", "尝一道谁都没吃过的菜",
        "带一份便当去公园野餐", "一起煮一锅粥给生病的人", "去菜市场买一次菜", "烤一次蛋糕，丑也没关系",
    ),
    "go" to listOf(
        "去看一次日出", "去看一次日落", "坐一趟没去过的公交到终点站", "去海边走一段路",
        "去一座没人认识我们的小城", "看一场电影，散场后慢慢走回家", "去爬一座不太高的山", "在雨天一起撑伞散步",
        "去逛一次旧书店", "去一次游乐园", "夜里去看一次星星", "去对方长大的地方看看",
    ),
    "do" to listOf(
        "一起拼完一幅拼图", "一起养一盆会开花的植物", "给对方写一封手写信", "一起整理一次房间",
        "一起拍一组拍立得", "一天不看手机，只看彼此", "一起看完一整部长剧", "给彼此做一份小礼物",
        "一起逛一次宜家，什么都不买", "在阳台上喝一杯东西发呆", "为对方弹或唱一首歌", "一起给家里添一件小东西",
    ),
    "learn" to listOf(
        "一起学一个简单的手工", "一起学会一道拿手菜", "一起学几句对方家乡话", "一起学一支舞，跳错也行",
        "一起读完同一本书，再聊聊", "一起学会一个小乐器的一首曲子", "一起学一次折纸", "一起学认十种星座或植物",
        "一起学一项运动的入门动作", "互相教对方一样自己擅长的事", "一起学做一次咖啡或茶", "一起看一场展，各自讲讲感受",
    ),
    "mark" to listOf(
        "把今年最难忘的一天写下来", "拍一张只属于我们的合照", "一起存一个小罐子，攒到想用的时候",
        "写下十年后想对对方说的话，封进胶囊", "一起挑一件日常纪念物", "互相说出三个喜欢对方的地方",
        "重走一次第一次见面的路", "把我们的歌单整理成一份", "写下这一年各自的小进步",
        "给未来的我们留一条语音", "把旧照片翻出来看一遍", "为这一年起一个名字",
    ),
).flatMap { (cat, titles) -> titles.map { WishTemplate(cat, it) } }

data class RitualsUiState(
    val tab: RitualTab = RitualTab.Question,
    val loading: Boolean = true,
    val bound: Boolean = true,
    val myUid: String = "",
    val myUsername: String = "",
    val myName: String = "我",
    val myAvatarUid: String? = null,
    val partner: UserBrief? = null,
    val partnerName: String = "ta",
    val coupleMissing: Boolean = false,
    val question: QuestionItem? = null,
    val replay: QuestionReplay? = null,
    val pastQuestions: List<QuestionHistoryItem> = emptyList(),
    val questionStats: QuestionStats? = null,
    val answering: Boolean = false,
    val events: List<EventItem> = emptyList(),
    val togetherDays: Int = 0,
    val startDate: String? = null,
    val wishes: List<WishItem> = emptyList(),
    val wishesTotal: Int = 0,
    val wishesDone: Int = 0,
    val templates: List<WishTemplate> = emptyList(),
    val showTemplateLib: Boolean = false,
    val selectedTemplateCat: String = "eat",
    val drawnTemplate: WishTemplate? = null,
    val bulkBusy: Boolean = false,
    val eventMemories: Map<String, List<EventMemoryYear>?> = emptyMap(),
    val onThisDay: OnThisDay? = null,
    val recap: MonthlyRecap? = null,
    val selectedYear: Int = Calendar.getInstance().get(Calendar.YEAR),
    val yearRecap: YearRecap? = null,
    val yearRecapLoading: Boolean = false,
    val showYearRecap: Boolean = false,
    val randomEntry: Entry? = null,
    val randomBusy: Boolean = false,
    val notice: String? = null,
    /** 快照已上屏、联网刷新还没回来。 */
    val refreshingInBackground: Boolean = false,
    val error: String? = null,
) {
    val mySlot: MemberSlot get() = MemberRoles.slotFor(myUid, myUsername, myName)
    val partnerSlot: MemberSlot get() = MemberRoles.slotFor(partner?.uid, partner?.username, partner?.nickname ?: partnerName)
}

@HiltViewModel
class RitualsViewModel @Inject constructor(
    private val repo: RitualRepository,
    private val auth: AuthRepository,
    private val social: com.union.core.data.SocialRepository,
) : ViewModel() {

    private val _state = MutableStateFlow(RitualsUiState())
    val state: StateFlow<RitualsUiState> = _state.asStateFlow()

    init {
        // 资料变了（换头像、改昵称）立刻跟上，不等下次进页面
        viewModelScope.launch {
            auth.profile.collect { me ->
                if (me != null) _state.update { it.copy(myUid = me.uid, myUsername = me.username, myName = me.nickname.ifBlank { me.username }, myAvatarUid = me.avatarUid) }
            }
        }
        // 绑定、解绑、屏蔽后（在「绑定与屏蔽」或绑定引导里操作）这里跟着刷新
        viewModelScope.launch {
            social.revision.drop(1).collect { refresh() }
        }
        viewModelScope.launch {
            prefillFromCache()
            refresh()
        }
    }

    /** 冷启动先摆上次的内容（纪念日、心愿、今日一问），联网刷新在后台进行；只有已绑定的快照才用。 */
    private suspend fun prefillFromCache() {
        val today = runCatching { repo.todayCached() }.getOrNull() ?: return
        if (!today.bound) return
        val me = runCatching { auth.meCached() }.getOrNull()
        val q = runCatching { repo.todayQuestionCached() }.getOrNull()
            // 过了零点，昨天的题不能当今天的展示
            ?.takeIf { it.question.day == java.time.LocalDate.now().toString() }
        val w = runCatching { repo.wishesCached() }.getOrNull()
        val e = runCatching { repo.eventsCached() }.getOrNull()
        val stats = runCatching { repo.questionStatsCached() }.getOrNull()
        MemberRoles.bindCouple(me?.uid, today.partner?.uid)
        _state.update {
            if (!it.loading) it else it.copy(
                loading = false,
                bound = true,
                coupleMissing = false,
                myUid = me?.uid ?: it.myUid,
                myUsername = me?.username ?: it.myUsername,
                myName = me?.let { m -> m.nickname.ifBlank { m.username } } ?: it.myName,
                myAvatarUid = me?.avatarUid ?: it.myAvatarUid,
                partner = today.partner,
                partnerName = today.partnerName?.ifBlank { null } ?: today.partner?.nickname?.ifBlank { null } ?: "ta",
                question = q?.question,
                replay = q?.replay,
                questionStats = stats,
                events = e?.items.orEmpty(),
                togetherDays = today.togetherDayNumber().takeIf { d -> d > 0 } ?: it.togetherDays,
                startDate = today.togetherStartDate(),
                wishes = w?.items.orEmpty(),
                wishesTotal = w?.total ?: w?.items?.size ?: 0,
                wishesDone = w?.done ?: w?.items?.count { x -> x.done } ?: 0,
                refreshingInBackground = true,
            )
        }
    }

    fun select(tab: RitualTab) = _state.update { it.copy(tab = tab) }

    fun clearNotice() = _state.update { it.copy(notice = null, error = null) }

    /** 调试截图用：在真实题目与真实个人信息之上，切到「我写完了、等 ta 作答」展示态，不改动服务端数据。 */
    fun applyWaitPreviewOnce() {
        val q = _state.value.question ?: return
        if (q.myAnswer.isNullOrBlank() || q.partnerAnswer == null) return
        _state.update {
            it.copy(
                question = q.copy(
                    partnerAnswer = null,
                    answered = true,
                    partnerAnswered = false,
                    revealed = false,
                ),
            )
        }
    }

    fun refresh() {
        viewModelScope.launch {
            // 已有内容（快照或上次结果）时后台刷新，不把整页换成加载态
            _state.update { it.copy(loading = !it.refreshingInBackground && it.events.isEmpty() && it.wishes.isEmpty() && it.question == null, error = null) }

            // 先并发拿到自己与绑定状态：未绑定时不直接整页报错，而是展示单人引导
            var meUid = _state.value.myUid
            var meUser = _state.value.myUsername
            var meName = _state.value.myName
            var meAvatar = _state.value.myAvatarUid
            val (meRes, today) = coroutineScope {
                val meDef = async { runCatching { auth.me() }.getOrNull() }
                val todayDef = async { runCatching { repo.today() }.getOrNull() }
                meDef.await() to todayDef.await()
            }
            meRes?.let { me ->
                meUid = me.uid
                meUser = me.username
                meName = me.nickname.ifBlank { me.username }
                meAvatar = me.avatarUid
            }
            if (today != null && today.bound) {
                MemberRoles.bindCouple(meUid.ifBlank { null }, today.partner?.uid)
            }

            val bound = today?.bound ?: true
            val partner = today?.partner
            val partnerName = today?.partnerName?.ifBlank { null }
                ?: partner?.nickname?.ifBlank { null }
                ?: "ta"

            if (!bound) {
                _state.update {
                    it.copy(
                        loading = false,
                        bound = false,
                        coupleMissing = true,
                        myUid = meUid,
                        myUsername = meUser,
                        myName = meName,
                        myAvatarUid = meAvatar,
                        partner = null,
                        partnerName = "ta",
                        question = null,
                        replay = null,
                        questionStats = null,
                        events = emptyList(),
                        wishes = emptyList(),
                        wishesTotal = 0,
                        wishesDone = 0,
                        onThisDay = null,
                        recap = null,
                        error = null,
                        refreshingInBackground = false,
                    )
                }
                return@launch
            }

            // 已绑定：10 个独立模块并发加载，单项异常不拖垮整页
            val yr = _state.value.selectedYear
            val monthStr = currentMonth()
            val (qRes, stats, histRes, wRes, tplRes, eRes, tRes, otdRes, recapRes, yearRecapRes) = coroutineScope {
                val qDef = async { runCatching { repo.todayQuestion() }.getOrNull() }
                val statsDef = async { runCatching { repo.questionStats() }.getOrNull() }
                val histDef = async { runCatching { repo.history(limit = 20) }.getOrNull() }
                val wDef = async { runCatching { repo.wishes() }.getOrNull() }
                val tplDef = async { runCatching { repo.wishTemplates() }.getOrNull()?.items.orEmpty().ifEmpty { FALLBACK_TEMPLATES } }
                val eDef = async { runCatching { repo.events() }.getOrNull() }
                val tDef = async { runCatching { repo.together() }.getOrNull() }
                val otdDef = async { runCatching { repo.onThisDay() }.getOrNull() }
                val recapDef = async { runCatching { repo.recap(monthStr) }.getOrNull() }
                val yearDef = async { runCatching { repo.yearRecap(yr) }.getOrNull() }
                RitualsBatch(
                    qDef.await(),
                    statsDef.await(),
                    histDef.await(),
                    wDef.await(),
                    tplDef.await(),
                    eDef.await(),
                    tDef.await(),
                    otdDef.await(),
                    recapDef.await(),
                    yearDef.await(),
                )
            }
            val todayDay = qRes?.question?.day
            val pastQuestions = histRes?.items.orEmpty().filter { it.day != todayDay }.take(5)

            if (qRes == null && wRes == null && eRes == null && today == null) {
                _state.update {
                    it.copy(
                        loading = false,
                        refreshingInBackground = false,
                        error = if (it.bound && (it.events.isNotEmpty() || it.wishes.isNotEmpty())) null else "没加载出来，再试一次",
                        notice = if (it.bound && (it.events.isNotEmpty() || it.wishes.isNotEmpty())) "离线中，先看到的是上次的内容" else it.notice,
                    )
                }
                return@launch
            }

            // 与今天页英雄区同源：优先读 GET /api/v1/today 的 together.day_number，
            // 只有 /today 未返回时才回退到 GET /together。
            val days = today?.togetherDayNumber()?.takeIf { it > 0 } ?: when {
                tRes != null && tRes.dayNumber > 0 -> tRes.dayNumber
                tRes != null && tRes.days > 0 -> tRes.days + 1
                else -> 0
            }

            _state.update {
                it.copy(
                    loading = false,
                    bound = true,
                    coupleMissing = false,
                    myUid = meUid,
                    myUsername = meUser,
                    myName = meName,
                    myAvatarUid = meAvatar,
                    partner = partner,
                    partnerName = partnerName,
                    question = qRes?.question,
                    replay = qRes?.replay,
                    pastQuestions = pastQuestions,
                    questionStats = stats,
                    events = eRes?.items.orEmpty(),
                    togetherDays = days,
                    startDate = today?.togetherStartDate() ?: tRes?.startDate,
                    wishes = wRes?.items.orEmpty(),
                    wishesTotal = wRes?.total ?: wRes?.items?.size ?: 0,
                    wishesDone = wRes?.done ?: wRes?.items?.count { w -> w.done } ?: 0,
                    templates = tplRes,
                    onThisDay = otdRes,
                    recap = recapRes,
                    yearRecap = yearRecapRes ?: it.yearRecap,
                    error = null,
                    refreshingInBackground = false,
                )
            }
        }
    }

    fun openYearRecap() {
        _state.update { it.copy(showYearRecap = true) }
        loadYearRecap(_state.value.selectedYear)
    }

    fun closeYearRecap() {
        _state.update { it.copy(showYearRecap = false) }
    }

    fun selectYear(year: Int) {
        val clamped = year.coerceIn(2020, Calendar.getInstance().get(Calendar.YEAR))
        if (clamped == _state.value.selectedYear && _state.value.yearRecap != null) return
        loadYearRecap(clamped)
    }

    private fun loadYearRecap(year: Int) {
        viewModelScope.launch {
            _state.update { it.copy(selectedYear = year, yearRecapLoading = true, error = null) }
            runCatching { repo.yearRecap(year) }
                .onSuccess { data ->
                    _state.update {
                        it.copy(
                            selectedYear = year,
                            yearRecap = data,
                            yearRecapLoading = false,
                        )
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(
                            selectedYear = year,
                            yearRecapLoading = false,
                            error = err.toDisplayMessage("年度回顾没加载出来"),
                        )
                    }
                }
        }
    }

    fun answer(text: String) {
        val value = text.trim()
        if (value.isEmpty() || _state.value.answering) return
        viewModelScope.launch {
            _state.update { it.copy(answering = true, error = null) }
            runCatching {
                val res = repo.answer(value)
                val stats = runCatching { repo.questionStats() }.getOrNull()
                _state.update {
                    it.copy(
                        answering = false,
                        question = res.question,
                        questionStats = stats ?: it.questionStats,
                        notice = if (res.revealed) "双方都写完了，答案已揭晓" else "已提交，等${_state.value.partnerName}写完就一起揭晓",
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(answering = false, error = err.toDisplayMessage("没提交上，再试一次")) }
            }
        }
    }

    fun addWish(title: String, note: String?) {
        if (title.isBlank()) return
        viewModelScope.launch {
            runCatching {
                repo.createWish(title.trim(), note)
                val w = repo.wishes()
                _state.update {
                    it.copy(
                        wishes = w.items,
                        wishesTotal = w.total,
                        wishesDone = w.done,
                        notice = "已加入清单",
                    )
                }
            }.onFailure { err -> _state.update { it.copy(error = err.toDisplayMessage("没加上，再试一次")) } }
        }
    }

    fun completeWish(uid: String, content: String?) {
        viewModelScope.launch {
            runCatching {
                repo.completeWish(uid, content)
                val w = repo.wishes()
                _state.update {
                    it.copy(
                        wishes = w.items,
                        wishesTotal = w.total,
                        wishesDone = w.done,
                        notice = "完成了一件小事，已生成里程碑",
                    )
                }
            }.onFailure { err -> _state.update { it.copy(error = err.toDisplayMessage("没成功，再试一次")) } }
        }
    }

    fun deleteWish(uid: String) {
        viewModelScope.launch {
            runCatching {
                repo.deleteWish(uid)
                val w = repo.wishes()
                _state.update { it.copy(wishes = w.items, wishesTotal = w.total, wishesDone = w.done) }
            }.onFailure { err -> _state.update { it.copy(error = err.toDisplayMessage("没删掉，再试一次")) } }
        }
    }

    fun toggleTemplateLib() = _state.update { it.copy(showTemplateLib = !it.showTemplateLib) }

    fun selectTemplateCat(cat: String) = _state.update { it.copy(selectedTemplateCat = cat) }

    fun drawOne() {
        val st = _state.value
        val existing = st.wishes.map { it.title }.toSet()
        val pool = st.templates.filter { it.title !in existing && it.title != st.drawnTemplate?.title }
            .ifEmpty { st.templates.filter { it.title !in existing } }
        if (pool.isEmpty()) {
            _state.update { it.copy(notice = "模板里的都在你们的清单里了") }
            return
        }
        _state.update { it.copy(drawnTemplate = pool.random()) }
    }

    fun addTemplate(template: WishTemplate) {
        viewModelScope.launch {
            runCatching {
                repo.createWish(template.title, null)
                val w = repo.wishes()
                _state.update {
                    it.copy(
                        wishes = w.items,
                        wishesTotal = w.total,
                        wishesDone = w.done,
                        drawnTemplate = if (it.drawnTemplate?.title == template.title) null else it.drawnTemplate,
                        notice = "已加入清单",
                    )
                }
            }.onFailure { err -> _state.update { it.copy(error = err.toDisplayMessage("没加上，再试一次")) } }
        }
    }

    fun addTen() {
        val st = _state.value
        if (st.bulkBusy) return
        val existing = st.wishes.map { it.title }.toSet()
        val free = st.templates.filter { it.title !in existing }
        if (free.isEmpty()) {
            _state.update { it.copy(notice = "模板里的都在你们的清单里了") }
            return
        }
        val picks = free.shuffled().take(10)
        viewModelScope.launch {
            _state.update { it.copy(bulkBusy = true, error = null) }
            runCatching {
                val r = repo.batchWishes(picks.map { it.title })
                val w = repo.wishes()
                val n = r.items.size
                val msg = when {
                    n == 0 -> "清单里已有这些，或已经到 99 件上限"
                    r.skipped.isNotEmpty() -> "已加入 $n 件，${r.skipped.size} 件没加（已有或到上限）"
                    else -> "已加入 $n 件，不想要的可以随时删"
                }
                _state.update {
                    it.copy(
                        bulkBusy = false,
                        wishes = w.items,
                        wishesTotal = w.total,
                        wishesDone = w.done,
                        notice = msg,
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(bulkBusy = false, error = err.toDisplayMessage("没加上，再试一次")) }
            }
        }
    }

    fun addEvent(
        title: String,
        date: String,
        repeat: Boolean,
        lunar: Boolean = false,
        remind7: Boolean = true,
        remind1: Boolean = true,
    ) {
        if (title.isBlank() || date.isBlank()) return
        viewModelScope.launch {
            runCatching {
                repo.createEvent(title.trim(), date.trim(), repeat, lunar, remind7, remind1)
                val e = repo.events()
                _state.update { it.copy(events = e.items, notice = "纪念日已添加") }
            }.onFailure { err -> _state.update { it.copy(error = err.toDisplayMessage("没加上，再试一次")) } }
        }
    }

    fun updateEvent(
        uid: String,
        title: String,
        date: String,
        repeat: Boolean,
        lunar: Boolean = false,
        remind7: Boolean = true,
        remind1: Boolean = true,
    ) {
        if (title.isBlank() || date.isBlank()) return
        viewModelScope.launch {
            runCatching {
                repo.updateEvent(uid, title.trim(), date.trim(), repeat, lunar, remind7, remind1)
                val e = repo.events()
                _state.update { it.copy(events = e.items, notice = "纪念日已更新") }
            }.onFailure { err -> _state.update { it.copy(error = err.toDisplayMessage("没保存，再试一次")) } }
        }
    }

    fun deleteEvent(uid: String) {
        viewModelScope.launch {
            runCatching {
                repo.deleteEvent(uid)
                val e = repo.events()
                _state.update {
                    val nextMem = it.eventMemories - uid
                    it.copy(events = e.items, eventMemories = nextMem)
                }
            }.onFailure { err -> _state.update { it.copy(error = err.toDisplayMessage("没删掉，再试一次")) } }
        }
    }

    fun toggleEventMemories(uid: String) {
        val current = _state.value.eventMemories
        if (uid in current) {
            _state.update { it.copy(eventMemories = it.eventMemories - uid) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(eventMemories = it.eventMemories + (uid to null)) }
            runCatching { repo.eventMemories(uid) }
                .onSuccess { res -> _state.update { it.copy(eventMemories = it.eventMemories + (uid to res.years)) } }
                .onFailure { err ->
                    _state.update {
                        it.copy(
                            eventMemories = it.eventMemories - uid,
                            error = err.toDisplayMessage("往年记录没加载出来"),
                        )
                    }
                }
        }
    }

    fun flipRandom() {
        viewModelScope.launch {
            _state.update { it.copy(randomBusy = true, error = null) }
            runCatching { repo.randomEntry() }
                .onSuccess { entry ->
                    _state.update {
                        it.copy(
                            randomBusy = false,
                            randomEntry = entry,
                            notice = if (entry == null) "还没有可以翻的页" else null,
                        )
                    }
                }
                .onFailure { err -> _state.update { it.copy(randomBusy = false, error = err.toDisplayMessage("没翻到，再试一次")) } }
        }
    }

    private fun currentMonth(): String {
        val c = Calendar.getInstance()
        return "%04d-%02d".format(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1)
    }

    private data class RitualsBatch(
        val qRes: com.union.core.network.dto.QuestionResult?,
        val stats: QuestionStats?,
        val histRes: com.union.core.network.dto.QuestionHistory?,
        val wRes: com.union.core.network.dto.WishList?,
        val tplRes: List<WishTemplate>,
        val eRes: com.union.core.network.dto.EventList?,
        val tRes: com.union.core.network.dto.Together?,
        val otdRes: OnThisDay?,
        val recapRes: MonthlyRecap?,
        val yearRecapRes: YearRecap?,
    )
}
