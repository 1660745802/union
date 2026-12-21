package com.union.core.di

import com.union.core.network.DataExporter
import com.union.core.network.SessionStore
import com.union.core.network.TokenRefreshCoordinator
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton

/** 让用户在设置里填一次服务器地址（例如 https://union.example.com）。 */
@Singleton
class ServerSettings @Inject constructor(private val store: SessionStore) {
    suspend fun baseUrl(): String = store.baseUrl()

    suspend fun setBaseUrl(url: String) {
        store.setBaseUrl(url)
    }
}

@Module
@InstallIn(SingletonComponent::class)
object ExportModule {
    @Provides
    @Singleton
    fun provideDataExporter(
        session: SessionStore,
        coordinator: TokenRefreshCoordinator,
    ): DataExporter = DataExporter(session, coordinator)
}
