package com.union.core.network

import android.util.Log
import com.union.core.BuildConfig

fun debugLog(tag: String, msg: String, t: Throwable? = null) {
    if (!BuildConfig.DEBUG) return
    runCatching {
        if (t == null) Log.d(tag, msg) else Log.d(tag, msg, t)
    }
}
