package com.union.core.network

import retrofit2.HttpException

/** 把任意异常转成可展示的中文文案：优先用服务端 {error:{message}}，否则按 HTTP 状态兜底。 */
fun Throwable.toDisplayMessage(fallback: String = "操作失败"): String = when (this) {
    is UnionApiException -> message
    is HttpException -> {
        val body = runCatching { response()?.errorBody()?.string() }.getOrNull().orEmpty()
        val msg = Regex("\"message\"\\s*:\\s*\"([^\"]*)\"").find(body)?.groupValues?.get(1)
        msg?.takeIf { it.isNotBlank() } ?: when (code()) {
            401 -> "登录已过期，请重新登录"
            403 -> "没有权限"
            404 -> "内容不存在或已被删除"
            409 -> "状态已变化，请刷新后重试"
            else -> "请求失败（HTTP ${code()}）"
        }
    }
    else -> message?.takeIf { it.isNotBlank() } ?: fallback
}
