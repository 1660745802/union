package com.union.core.data

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Transaction
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

/** 本地只读缓存：条目正文以服务端为准，Room 负责"打开即有内容"。 */
@Entity(tableName = "entries")
data class EntryEntity(
    @PrimaryKey val uid: String,
    val kind: String,
    val authorUid: String,
    val authorName: String,
    val visibility: String,
    val state: String,
    val pinned: Boolean,
    val occurredAt: Long,
    val createdAt: Long,
    val locked: Boolean,
    val lockedUntil: Long?,
    val parentUid: String?,
    val viewerCanEdit: Boolean,
    val title: String?,
    val content: String?,
    val tags: String,
    val raw: String,
    val cachedAt: Long,
)

@Dao
interface EntryDao {
    @Query("SELECT * FROM entries WHERE parentUid IS NULL ORDER BY pinned DESC, occurredAt DESC LIMIT :limit")
    fun observeTimeline(limit: Int = 60): Flow<List<EntryEntity>>

    @Query("SELECT * FROM entries WHERE uid = :uid")
    fun observeOne(uid: String): Flow<EntryEntity?>

    @Upsert
    suspend fun upsertAll(items: List<EntryEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(item: EntryEntity)

    @Query("DELETE FROM entries WHERE uid = :uid")
    suspend fun delete(uid: String)

    @Query("DELETE FROM entries")
    suspend fun clear()

    @Transaction
    suspend fun replaceTimeline(items: List<EntryEntity>) {
        clear()
        upsertAll(items)
    }
}

@Database(entities = [EntryEntity::class, PendingOpEntity::class], version = 4, exportSchema = false)
abstract class UnionDatabase : RoomDatabase() {
    abstract fun entryDao(): EntryDao
    abstract fun pendingDao(): PendingDao
}

/** 断网时暂存的写操作：联网后按 client_id 幂等补发。 */
@Entity(tableName = "pending_ops")
data class PendingOpEntity(
    @PrimaryKey val clientId: String,
    val kind: String, // entry | comment
    val payload: String, // NewEntry 的 JSON
    val targetUid: String? = null, // 评论挂在哪条条目下
    val createdAt: Long,
    val attempts: Int = 0,
    /** 非空 = 永久失败（服务端明确拒绝），等用户重试或丢弃。 */
    val lastError: String? = null,
    /** 瞬时失败（5xx/限流/超时）后的下次重试时间（毫秒），0 = 立即可发。 */
    @androidx.room.ColumnInfo(defaultValue = "0") val nextAttemptAt: Long = 0,
    /** 最近一次瞬时失败的原因，仅用于展示。 */
    val retryNote: String? = null,
    /** 这条待发内容属于哪个账号；空串 = 升级前遗留，没有归属，启动时丢弃。 */
    @androidx.room.ColumnInfo(defaultValue = "") val ownerUid: String = "",
)

@Dao
interface PendingDao {
    @Query("SELECT * FROM pending_ops WHERE ownerUid = :owner ORDER BY createdAt ASC")
    fun observeAll(owner: String): Flow<List<PendingOpEntity>>

    @Query("SELECT * FROM pending_ops WHERE ownerUid = :owner ORDER BY createdAt ASC")
    suspend fun all(owner: String): List<PendingOpEntity>

    /** 升级前遗留、没有账号归属的行。 */
    @Query("SELECT * FROM pending_ops WHERE ownerUid = ''")
    suspend fun unowned(): List<PendingOpEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(op: PendingOpEntity)

    @Query("UPDATE pending_ops SET attempts = attempts + 1, lastError = :err WHERE clientId = :clientId")
    suspend fun markFailed(clientId: String, err: String)

    @Query("UPDATE pending_ops SET attempts = attempts + 1, nextAttemptAt = :nextAt, retryNote = :note WHERE clientId = :clientId")
    suspend fun markRetry(clientId: String, nextAt: Long, note: String)

    @Query("DELETE FROM pending_ops WHERE clientId = :clientId")
    suspend fun remove(clientId: String)

    @Query("SELECT COUNT(*) FROM pending_ops WHERE ownerUid = :owner")
    suspend fun count(owner: String): Int
}

/** v2 → v3：pending_ops 增加退避字段。用真实迁移而不是 destructive，避免升级时丢掉还没发出去的内容。 */
val MIGRATION_2_3 = object : androidx.room.migration.Migration(2, 3) {
    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE pending_ops ADD COLUMN nextAttemptAt INTEGER NOT NULL DEFAULT 0")
        db.execSQL("ALTER TABLE pending_ops ADD COLUMN retryNote TEXT")
    }
}

/** v3 → v4：pending_ops 增加账号归属，待发内容不再跨账号可见。旧行归属为空，启动时连同本地图片一起丢弃。 */
val MIGRATION_3_4 = object : androidx.room.migration.Migration(3, 4) {
    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE pending_ops ADD COLUMN ownerUid TEXT NOT NULL DEFAULT ''")
    }
}
