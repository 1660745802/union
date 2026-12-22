package com.union.core.data

import com.union.core.network.dto.QuestionStats
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class CacheStoreTest {
    @Serializable
    private data class Snap(val name: String, val n: Int = 0)

    private fun tmp(): File = Files.createTempDirectory("union-swr-test").toFile()

    @Test
    fun roundTripAndTtl() {
        val dir = tmp()
        try {
            SnapshotFiles.write(dir, "me", Snap.serializer(), Snap("鱼", 3), now = 1_000)
            assertEquals(Snap("鱼", 3), SnapshotFiles.read(dir, "me", Snap.serializer(), now = 2_000))
            // 超过 30 天当作没有
            assertNull(SnapshotFiles.read(dir, "me", Snap.serializer(), now = 1_000 + SnapshotFiles.TTL_MS + 1))
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun corruptFileIsDroppedNotThrown() {
        val dir = tmp()
        try {
            File(dir, "today.json").writeText("{not json")
            assertNull(SnapshotFiles.read(dir, "today", Snap.serializer(), now = 0))
            assertFalse(File(dir, "today.json").exists())
            // 结构变了（旧版本快照）也一样
            File(dir, "me.json").writeText("""{"v":1,"at":0,"data":{"other":1}}""")
            assertNull(SnapshotFiles.read(dir, "me", Snap.serializer(), now = 0))
            File(dir, "me.json").writeText("""{"v":99,"at":0,"data":{"name":"x"}}""")
            assertNull(SnapshotFiles.read(dir, "me", Snap.serializer(), now = 0))
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun oversizeSnapshotIsSkipped() {
        val dir = tmp()
        try {
            val big = Snap("x".repeat(SnapshotFiles.MAX_FILE_BYTES + 10))
            SnapshotFiles.write(dir, "big", Snap.serializer(), big, now = 0)
            assertFalse(File(dir, "big.json").exists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun snapshotsAreIsolatedPerAccountAndClearedOnSwitch() = runBlocking {
        val root = tmp()
        try {
            var uid: String? = "u_a"
            var imagesCleared = 0
            val store = CacheStore(root, { uid }, { imagesCleared++ })
            store.write("qstats", QuestionStats.serializer(), QuestionStats())
            uid = "u_b"
            // 换号后读不到上一个账号的快照
            assertNull(store.read("qstats", QuestionStats.serializer()))
            store.clearOthers("u_b")
            assertFalse(File(root, "u_a").exists())
            assertEquals(1, imagesCleared)
            // uid 里带路径符号时不读不写
            uid = "../evil"
            store.write("qstats", QuestionStats.serializer(), QuestionStats())
            assertTrue(root.listFiles().orEmpty().none { it.name.contains("evil") })
        } finally {
            root.deleteRecursively()
        }
    }
}
