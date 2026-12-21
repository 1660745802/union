package com.union.core.designsystem

import com.union.core.network.dto.UserBrief

/** 站里的小助手发的公开短帖：站标头像、名字后「小助手」、可盖章、不可评论、无可见性标记。 */
const val HELPER_NAME = "站里的小助手"

/** 优先看服务端下发的 is_bot；字段缺失（旧服务端）时退回按固定昵称判断。 */
fun isHelperAuthor(user: UserBrief?): Boolean {
    if (user == null) return false
    user.isBot?.let { return it }
    return user.nickname == HELPER_NAME
}
