package com.union.core.network

import com.union.core.network.dto.Tokens
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

class TokenRefreshCoordinatorTest {

    private class InMemorySession(
        initial: Session?,
        private val url: String = "http://127.0.0.1:3100/api/v1",
    ) : TokenSession {
        @Volatile
        private var cur: Session? = initial
        val clearCount = AtomicInteger(0)

        override suspend fun current(): Session? = cur
        override suspend fun baseUrl(): String = url

        override suspend fun save(tokens: TokensLike) {
            cur = Session(tokens.accessToken, tokens.refreshToken ?: cur?.refreshToken)
        }

        override suspend fun clear() {
            clearCount.incrementAndGet()
            cur = null
        }
    }

    @Test
    fun twoConcurrent401CallRefreshOnlyOnceAndKeepSession() = runBlocking {
        val session = InMemorySession(Session(accessToken = "expired-access", refreshToken = "refresh-1"))
        val refreshCalls = AtomicInteger(0)
        val coordinator = TokenRefreshCoordinator(session) { _, refreshToken ->
            assertEquals("refresh-1", refreshToken)
            refreshCalls.incrementAndGet()
            // 模拟网络延迟，确保第二个并发 401 在锁外等待
            delay(120)
            Tokens(accessToken = "fresh-access", refreshToken = "refresh-2", expiresIn = 900)
        }

        // 本地 TCP 假服务端：旧令牌返回 401，新令牌返回 200，走完整的 OkHttp Authenticator 链路
        val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val pool = Executors.newCachedThreadPool()
        val serverBase = "http://127.0.0.1:${server.localPort}"
        val acceptJob = pool.submit {
            while (!server.isClosed) {
                val socket = runCatching { server.accept() }.getOrNull() ?: break
                pool.execute {
                    socket.use { s ->
                        val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                        val lines = mutableListOf<String>()
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                            lines.add(line)
                        }
                        val authed = lines.any { it.equals("Authorization: Bearer fresh-access", ignoreCase = true) }
                        val body = if (authed) """{"ok":true}""" else """{"error":"expired"}"""
                        val status = if (authed) "200 OK" else "401 Unauthorized"
                        val resp = "HTTP/1.1 $status\r\nContent-Type: application/json\r\nContent-Length: ${body.toByteArray().size}\r\nConnection: close\r\n\r\n$body"
                        s.getOutputStream().write(resp.toByteArray())
                        s.getOutputStream().flush()
                    }
                }
            }
        }

        try {
            val client = OkHttpClient.Builder()
                .addInterceptor(AuthInterceptorBridge(session))
                .authenticator(TokenAuthenticator(coordinator))
                .build()

            val results = listOf(
                async(Dispatchers.IO) { client.newCall(Request.Builder().url("$serverBase/api/v1/me").build()).execute().use { it.code } },
                async(Dispatchers.IO) { client.newCall(Request.Builder().url("$serverBase/api/v1/today").build()).execute().use { it.code } },
            ).awaitAll()

            assertEquals(listOf(200, 200), results)
            assertEquals("两个并发 401 应只调用一次 /auth/refresh", 1, refreshCalls.get())
            assertEquals("会话不应被清空", 0, session.clearCount.get())
            val after = session.current()
            assertNotNull(after)
            assertEquals("fresh-access", after?.accessToken)
            assertEquals("refresh-2", after?.refreshToken)
        } finally {
            server.close()
            acceptJob.cancel(true)
            pool.shutdownNow()
        }
    }

    @Test
    fun concurrentDirectRefreshCoalescesOnMutex() = runBlocking {
        val session = InMemorySession(Session(accessToken = "expired-access", refreshToken = "refresh-1"))
        val refreshCalls = AtomicInteger(0)
        val issued = CopyOnWriteArrayList<String>()
        val coordinator = TokenRefreshCoordinator(session) { _, _ ->
            refreshCalls.incrementAndGet()
            delay(100)
            Tokens(accessToken = "fresh-access", refreshToken = "refresh-2")
        }

        val tokens = listOf(
            async(Dispatchers.Default) { coordinator.refresh("expired-access")?.also(issued::add) },
            async(Dispatchers.Default) { coordinator.refresh("expired-access")?.also(issued::add) },
        ).awaitAll()

        assertEquals(listOf("fresh-access", "fresh-access"), tokens)
        assertEquals(1, refreshCalls.get())
        assertEquals(0, session.clearCount.get())
        assertTrue(session.current()?.accessToken == "fresh-access")
    }

    @Test
    fun networkFailureDuringRefreshPreservesSession() = runBlocking {
        val session = InMemorySession(Session(accessToken = "expired-access", refreshToken = "refresh-1"))
        val coordinator = TokenRefreshCoordinator(session) { _, _ ->
            throw IOException("network offline")
        }

        val result = coordinator.refresh("expired-access")

        assertNull(result)
        assertEquals(0, session.clearCount.get())
        assertEquals("expired-access", session.current()?.accessToken)
        assertEquals("refresh-1", session.current()?.refreshToken)
    }

    @Test
    fun serverRejectionClearsSession() = runBlocking {
        val session = InMemorySession(Session(accessToken = "expired-access", refreshToken = "bad-refresh"))
        val coordinator = TokenRefreshCoordinator(session) { _, _ ->
            throw RefreshRejected()
        }

        val result = coordinator.refresh("expired-access")

        assertNull(result)
        assertEquals(1, session.clearCount.get())
        assertNull(session.current())
    }

    private class AuthInterceptorBridge(private val session: TokenSession) : okhttp3.Interceptor {
        override fun intercept(chain: okhttp3.Interceptor.Chain): okhttp3.Response {
            val token = runBlocking { session.current()?.accessToken }
            val req = if (token != null) {
                chain.request().newBuilder().header("Authorization", "Bearer $token").build()
            } else chain.request()
            return chain.proceed(req)
        }
    }
}
