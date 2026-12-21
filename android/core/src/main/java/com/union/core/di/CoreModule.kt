package com.union.core.di

import android.content.Context
import androidx.room.Room
import com.union.core.data.EntryRepository
import com.union.core.data.UnionDatabase
import com.union.core.network.SessionStore
import com.union.core.network.TokenRefreshCoordinator
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import okhttp3.OkHttpClient
import javax.inject.Qualifier
import javax.inject.Singleton

@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class RawHttp

@Module
@InstallIn(SingletonComponent::class)
object CoreModule {

    @Provides
    @Singleton
    fun provideSessionStore(@ApplicationContext context: Context): SessionStore = SessionStore(context)

    @Provides
    @Singleton
    fun provideTokenRefreshCoordinator(session: SessionStore): TokenRefreshCoordinator =
        TokenRefreshCoordinator(session)

    @Provides
    @Singleton
    fun provideDatabase(@ApplicationContext context: Context): UnionDatabase =
        Room.databaseBuilder(context, UnionDatabase::class.java, "union.db")
            .addMigrations(com.union.core.data.MIGRATION_2_3, com.union.core.data.MIGRATION_3_4)
            .fallbackToDestructiveMigration()
            .build()

    /** 小应用实时通道与小组件图片下载用（不挂鉴权拦截器：令牌由调用方附加）。 */
    @Provides
    @Singleton
    @RawHttp
    fun provideRawOkHttp(): OkHttpClient = OkHttpClient.Builder().build()
}