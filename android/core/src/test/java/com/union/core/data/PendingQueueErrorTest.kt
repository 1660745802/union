package com.union.core.data

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

class PendingQueueErrorTest {
    private fun httpError(code: Int): HttpException =
        HttpException(Response.error<Any>(code, "{\"error\":{\"message\":\"bad\"}}".toResponseBody("application/json".toMediaType())))

    @Test
    fun unauthorizedWithActiveSessionIsTransientAndNeverMarksFailed() {
        val failure = classifySendError(httpError(401), hasSession = true)
        assertTrue(failure is SendFailure.Transient)
        assertFalse((failure as SendFailure.Transient).message.contains("401"))
    }

    @Test
    fun unauthorizedWithoutSessionStaysPermanent() {
        assertTrue(classifySendError(httpError(401), hasSession = false) is SendFailure.Permanent)
    }

    @Test
    fun serverErrorsAreTransientWithoutStatusCodeInCopy() {
        val failure = classifySendError(httpError(503), hasSession = true)
        assertEquals("暂时连不上，稍后再试", (failure as SendFailure.Transient).message)
        assertFalse(failure.message.contains("503"))
    }

    @Test
    fun clientErrorsArePermanent() {
        assertTrue(classifySendError(httpError(400), hasSession = true) is SendFailure.Permanent)
        assertTrue(classifySendError(httpError(404), hasSession = true) is SendFailure.Permanent)
    }
}
