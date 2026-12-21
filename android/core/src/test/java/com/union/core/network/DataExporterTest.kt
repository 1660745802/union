package com.union.core.network

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class DataExporterTest {

    private class FakeSession(
        initial: Session?,
        private val url: String,
    ) : TokenSession {
        @Volatile
        private var cur: Session? = initial

        override suspend fun current(): Session? = cur
        override suspend fun baseUrl(): String = url
        override suspend fun save(tokens: TokensLike) {
            cur = Session(tokens.accessToken, tokens.refreshToken ?: cur?.refreshToken)
        }
        override suspend fun clear() { cur = null }
    }

    @Test
    fun streamsZipAndReportsProgress() = runBlocking {
        val payload = ByteArray(48 * 1024) { (it % 251).toByte() }
        val seenAuth = CopyOnWriteArrayList<String>()

        val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val pool = Executors.newCachedThreadPool()
        val writeDone = pool.submit {
            server.accept().use { s ->
                val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    if (line.startsWith("Authorization:", ignoreCase = true)) {
                        seenAuth.add(line.substringAfter(':').trim())
                    }
                }
                val headers = "HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n"
                s.getOutputStream().write(headers.toByteArray())
                s.getOutputStream().write(payload)
                s.getOutputStream().flush()
            }
        }

        try {
            val session = FakeSession(
                Session(accessToken = "tok-1", refreshToken = "ref-1"),
                "http://127.0.0.1:${server.localPort}/api/v1",
            )
            val exporter = DataExporter(session, TokenRefreshCoordinator(session), OkHttpClient())

            val out = ByteArrayOutputStream()
            val progressEvents = mutableListOf<Pair<Long, Long>>()
            val written = exporter.exportTo(out) { w, t -> progressEvents += w to t }
            writeDone.get(5, TimeUnit.SECONDS)

            assertEquals(listOf("Bearer tok-1"), seenAuth)
            assertEquals(payload.size.toLong(), written)
            assertArrayEquals(payload, out.toByteArray())
            assertTrue(progressEvents.isNotEmpty())
            assertEquals(payload.size.toLong() to payload.size.toLong(), progressEvents.last())
        } finally {
            server.close()
            pool.shutdownNow()
        }
    }

    @Test
    fun maps429ToRateLimitException() = runBlocking {
        val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val pool = Executors.newCachedThreadPool()
        val acceptJob = pool.submit {
            runCatching {
                while (!server.isClosed) {
                    val socket = server.accept()
                    pool.execute {
                        socket.use { s ->
                            val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                            while (true) {
                                val line = reader.readLine() ?: break
                                if (line.isEmpty()) break
                            }
                            val body = """{"error":{"code":"RATE_LIMITED","message":"导出过于频繁，请 10 分钟后再试"}}"""
                            val bytes = body.toByteArray()
                            val resp = "HTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
                            s.getOutputStream().write(resp.toByteArray())
                            s.getOutputStream().write(bytes)
                            s.getOutputStream().flush()
                        }
                    }
                }
            }
        }

        try {
            val session = FakeSession(
                Session(accessToken = "tok-1", refreshToken = "ref-1"),
                "http://127.0.0.1:${server.localPort}/api/v1",
            )
            val exporter = DataExporter(session, TokenRefreshCoordinator(session), OkHttpClient())

            try {
                exporter.exportTo(ByteArrayOutputStream())
                fail("expected UnionApiException")
            } catch (e: UnionApiException) {
                assertEquals("RATE_LIMITED", e.code)
                assertTrue(e.message.contains("10 分钟"))
            }
        } finally {
            server.close()
            pool.shutdownNow()
            acceptJob.cancel(true)
        }
    }
}
