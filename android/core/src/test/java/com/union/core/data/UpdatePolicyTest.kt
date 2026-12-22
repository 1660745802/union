package com.union.core.data

import com.union.core.network.dto.AppRelease
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class UpdatePolicyTest {
    @Test fun onlyStrictlyHigherCodeIsNewer() {
        assertTrue(UpdatePolicy.isNewer(26122112, 26122111))
        assertFalse(UpdatePolicy.isNewer(26122111, 26122111))
        assertFalse(UpdatePolicy.isNewer(1, 26122111))
    }

    @Test fun checkThrottledToSixHours() {
        val h = 60L * 60 * 1000
        val last = 1_000_000_000L
        assertTrue(UpdatePolicy.shouldCheck(0, last)) // 没查过
        assertFalse(UpdatePolicy.shouldCheck(last, last + 5 * h + 59 * 60_000))
        assertTrue(UpdatePolicy.shouldCheck(last, last + 6 * h))
        assertTrue(UpdatePolicy.shouldCheck(last, last - 1)) // 时钟被往回拨
    }

    @Test fun resolveUrlJoinsRelativePathToServerRoot() {
        assertEquals(
            "http://192.168.31.181:3200/api/v1/app/releases/5.apk",
            UpdatePolicy.resolveUrl("http://192.168.31.181:3200/api/v1", "/api/v1/app/releases/5.apk"),
        )
        assertEquals(
            "https://u.example.com/api/v1/app/releases/5.apk",
            UpdatePolicy.resolveUrl("https://u.example.com/api/v1/", "/api/v1/app/releases/5.apk"),
        )
    }

    @Test fun resolveUrlAcceptsOnlySameOriginAbsoluteUrls() {
        val base = "http://host:3200/api/v1"
        assertEquals("http://HOST:3200/x.apk", UpdatePolicy.resolveUrl(base, "http://HOST:3200/x.apk")) // 同源判断忽略大小写，地址原样返回
        assertNull(UpdatePolicy.resolveUrl(base, "http://evil.example.com/x.apk"))
        assertNull(UpdatePolicy.resolveUrl(base, "http://host:3201/x.apk"))
        assertNull(UpdatePolicy.resolveUrl(base, "relative/x.apk"))
        assertNull(UpdatePolicy.resolveUrl("not a url", "/x.apk"))
    }

    @Test fun sha256MatchIsCaseInsensitiveAndRejectsBlank() {
        assertTrue(UpdatePolicy.sha256Matches("ABCDEF", "abcdef"))
        assertFalse(UpdatePolicy.sha256Matches("", ""))
        assertFalse(UpdatePolicy.sha256Matches("abc", "abd"))
    }

    @Test fun fileVerificationChecksSizeAndDigest() {
        val f = File.createTempFile("union-update", ".apk")
        try {
            f.writeText("hello")
            // sha256("hello")
            val digest = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
            assertEquals(digest, UpdatePolicy.sha256Hex(f))
            val ok = AppRelease(versionCode = 2, size = 5, sha256 = digest)
            assertTrue(UpdatePolicy.isVerified(f, ok))
            assertFalse(UpdatePolicy.isVerified(f, ok.copy(size = 6)))
            assertFalse(UpdatePolicy.isVerified(f, ok.copy(sha256 = "00")))
            assertFalse(UpdatePolicy.isVerified(File(f.path + ".missing"), ok))
        } finally {
            f.delete()
        }
    }

    @Test fun apkFileNameOnlyDependsOnVersionCode() {
        assertEquals("union-26122111.apk", UpdatePolicy.apkFileName(26122111))
    }
}
