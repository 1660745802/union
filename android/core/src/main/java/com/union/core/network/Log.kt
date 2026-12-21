package com.union.core.network

import android.util.Log

fun debugLog(tag: String, msg: String, t: Throwable? = null) {
    runCatching {
        if (t == null) Log.e(tag, msg) else Log.e(tag, msg, t)
    }
}
