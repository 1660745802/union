package com.union.core.network

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import javax.inject.Inject
import javax.inject.Singleton

/** 服务器地址可变：按当前 baseUrl 懒建 Retrofit，地址变了就重建。 */
@Singleton
class ApiProvider @Inject constructor(
    private val store: SessionStore,
    private val coordinator: TokenRefreshCoordinator,
) {
    private val mutex = Mutex()
    @Volatile private var cached: Pair<String, UnionApi>? = null

    suspend fun api(): UnionApi {
        val url = store.baseUrl()
        cached?.let { if (it.first == url) return it.second }
        return mutex.withLock {
            cached?.let { if (it.first == url) return@withLock it.second }
            val fresh = ApiFactory.create(store, url, coordinator)
            cached = url to fresh
            fresh
        }
    }

    fun reset() {
        cached = null
    }
}
