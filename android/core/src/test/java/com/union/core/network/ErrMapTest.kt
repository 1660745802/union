package com.union.core.network

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

class ErrMapTest {
    private fun httpErr(code: Int, jsonBody: String = ""): HttpException =
        HttpException(Response.error<Any>(code, jsonBody.toResponseBody("application/json".toMediaType())))

    @Test
    fun isNotFoundError_detectsUnionApiAndRetrofit404() {
        assertTrue(UnionApiException("NOT_FOUND", "条目不存在").isNotFoundError())
        assertFalse(UnionApiException("FORBIDDEN", "无权访问").isNotFoundError())
        assertTrue(httpErr(404).isNotFoundError())
        assertFalse(httpErr(403).isNotFoundError())
        assertFalse(IllegalStateException("404").isNotFoundError())
    }

    @Test
    fun toDisplayMessage_prefersServerMessageAndFallsBackByStatus() {
        assertEquals("已被删除", UnionApiException("NOT_FOUND", "已被删除").toDisplayMessage())
        assertEquals(
            "不能修改系统条目",
            httpErr(400, """{"error":{"code":"VALIDATION","message":"不能修改系统条目"}}""").toDisplayMessage(),
        )
        assertEquals("登录已过期，请重新登录", httpErr(401).toDisplayMessage())
        assertEquals("没有权限", httpErr(403).toDisplayMessage())
        assertEquals("内容不存在或已被删除", httpErr(404).toDisplayMessage())
        assertEquals("状态已变化，请刷新后重试", httpErr(409).toDisplayMessage())
        assertEquals("没连上服务器，稍后再试", httpErr(500).toDisplayMessage())
        assertEquals("自定义错误", RuntimeException("自定义错误").toDisplayMessage("兜底"))
        assertEquals("兜底", RuntimeException("").toDisplayMessage("兜底"))
    }
}
