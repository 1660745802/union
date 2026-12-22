/**
 * P-C6 通知：只做三类（伴侣新内容 / 纪念日临近 / 胶囊解锁），全部可关。
 * 默认只开「伴侣新内容」。推送正文不含条目内容，只说「ta 发了一条新内容」，
 * 避免把私密内容交给第三方推送服务。没有配置 NTFY_URL 时什么都不发。
 */
import { randomBytes } from 'node:crypto';
import { getDb } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { config } from '../../config.js';
import { effectiveActiveCoupleOf, isBlockedEitherWay } from '../../kernel/access/index.js';
import { AppError } from '../../kernel/errors.js';
import { dayKey, hourIn, siteTz } from '../../kernel/calendar.js';
import { dueReminders } from '../rituals/service.js';
import { pickCopy } from '../ai/copy.js';
import { on } from '../../kernel/events.js';

export type NotifyKind = 'partner' | 'event' | 'capsule' | 'test';

export interface PushMessage {
  topic: string;
  title: string;
  body: string;
  tags?: string[];
  click?: string;
}

type Sender = (msg: PushMessage) => Promise<void>;

/** 默认发送器：POST {NTFY_URL}/{topic}，5 秒超时，失败只记日志。 */
const ntfySender: Sender = async (msg) => {
  const cfg = config();
  if (!cfg.ntfyUrl) return;
  const headers: Record<string, string> = {
    Title: encodeHeader(msg.title),
    'Content-Type': 'text/plain; charset=utf-8',
  };
  if (msg.tags?.length) headers.Tags = msg.tags.join(',');
  if (msg.click) headers.Click = msg.click;
  if (cfg.ntfyToken) headers.Authorization = `Bearer ${cfg.ntfyToken}`;
  const res = await fetch(`${cfg.ntfyUrl}/${encodeURIComponent(msg.topic)}`, {
    method: 'POST',
    headers,
    body: msg.body,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`ntfy HTTP ${res.status}`);
};

/** ntfy 的 Title 头支持 RFC 2047；中文用 UTF-8 base64 编码。 */
function encodeHeader(v: string): string {
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, 'utf8').toString('base64')}?=`;
}

let sender: Sender = ntfySender;
/** 测试注入。传 null 恢复默认。 */
export function setNotifySender(fn: Sender | null): void {
  sender = fn ?? ntfySender;
}

export interface NotifySettings {
  /** 服务端是否配置了推送（没配置时客户端应提示「此站点未开启推送」） */
  available: boolean;
  ntfy_url: string | null;
  topic: string;
  partner: boolean;
  event: boolean;
  capsule: boolean;
}

interface SettingsRow {
  user_id: number;
  notify_partner: number;
  notify_event: number;
  notify_capsule: number;
  ntfy_topic: string;
}

function newTopic(): string {
  // 主题名即订阅凭据：足够长的随机串，猜不到
  return `union-${randomBytes(12).toString('hex')}`;
}

function ensureRow(userId: number): SettingsRow {
  const conn = getDb();
  let row = conn.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId) as SettingsRow | undefined;
  if (!row || !row.ntfy_topic) {
    const topic = newTopic();
    conn
      .prepare(
        `INSERT INTO user_settings (user_id, ntfy_topic, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET ntfy_topic = excluded.ntfy_topic, updated_at = excluded.updated_at`,
      )
      .run(userId, topic, nowSec());
    row = conn.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId) as SettingsRow;
  }
  return row;
}

function view(row: SettingsRow): NotifySettings {
  const cfg = config();
  return {
    available: !!cfg.ntfyUrl,
    ntfy_url: cfg.ntfyUrl || null,
    topic: row.ntfy_topic,
    partner: row.notify_partner === 1,
    event: row.notify_event === 1,
    capsule: row.notify_capsule === 1,
  };
}

export function getSettings(userId: number): NotifySettings {
  return view(ensureRow(userId));
}

export function updateSettings(userId: number, input: { partner?: boolean; event?: boolean; capsule?: boolean }): NotifySettings {
  const row = ensureRow(userId);
  const b = (v: boolean | undefined, old: number) => (v === undefined ? old : v ? 1 : 0);
  getDb()
    .prepare('UPDATE user_settings SET notify_partner = ?, notify_event = ?, notify_capsule = ?, updated_at = ? WHERE user_id = ?')
    .run(b(input.partner, row.notify_partner), b(input.event, row.notify_event), b(input.capsule, row.notify_capsule), nowSec(), userId);
  return getSettings(userId);
}

/** 换一个主题（怀疑泄露时用），旧订阅立即失效。 */
export function rotateTopic(userId: number): NotifySettings {
  ensureRow(userId);
  getDb().prepare('UPDATE user_settings SET ntfy_topic = ?, updated_at = ? WHERE user_id = ?').run(newTopic(), nowSec(), userId);
  return getSettings(userId);
}

/** 用户是否开着这一类；默认值与表默认一致（只开 partner）。 */
function enabled(userId: number, kind: NotifyKind): SettingsRow | null {
  const row = ensureRow(userId);
  const status = getDb().prepare('SELECT status FROM users WHERE id = ?').get(userId) as { status: string } | undefined;
  if (status?.status !== 'active') return null;
  if (kind === 'partner' && !row.notify_partner) return null;
  if (kind === 'event' && !row.notify_event) return null;
  if (kind === 'capsule' && !row.notify_capsule) return null;
  return row;
}

/** 记一次发送；key 已存在说明发过了，返回 false。 */
function claim(key: string, userId: number, kind: NotifyKind): boolean {
  const r = getDb()
    .prepare('INSERT OR IGNORE INTO notify_log (key, user_id, kind, sent_at) VALUES (?, ?, ?, ?)')
    .run(key, userId, kind, nowSec());
  return r.changes > 0;
}

function link(path: string): string | undefined {
  const base = config().siteUrl;
  return base ? `${base}${path}` : undefined;
}

async function deliver(userId: number, kind: NotifyKind, key: string | null, msg: Omit<PushMessage, 'topic'>): Promise<boolean> {
  if (!config().ntfyUrl && sender === ntfySender) return false;
  const row = kind === 'test' ? ensureRow(userId) : enabled(userId, kind);
  if (!row) return false;
  if (key && !claim(key, userId, kind)) return false;
  try {
    await sender({ ...msg, topic: row.ntfy_topic });
    return true;
  } catch (e) {
    // 瞬时网络故障时回滚去重记录，避免重要纪念日/胶囊提醒永久丢失
    if (key) {
      try {
        getDb().prepare('DELETE FROM notify_log WHERE key = ?').run(key);
      } catch {
        /* ignore */
      }
    }
    console.warn(`[notify] 推送失败 (${kind}): ${(e as Error).message}`);
    return false;
  }
}

/** 测试推送每用户每分钟 3 次。 */
const testWindows = new Map<number, { startMin: number; n: number }>();

export async function sendTest(userId: number): Promise<{ sent: boolean }> {
  const nowMin = Math.floor(nowSec() / 60);
  const w = testWindows.get(userId);
  if (w && w.startMin === nowMin && w.n >= 3) throw new AppError('RATE_LIMITED', '试得太频繁了，等一分钟再试');
  testWindows.set(userId, { startMin: nowMin, n: (w && w.startMin === nowMin ? w.n : 0) + 1 });
  if (!config().ntfyUrl && sender === ntfySender) throw new AppError('CONFLICT', '此站点没有配置推送服务（NTFY_URL）');
  const sent = await deliver(userId, 'test', null, { title: '并集', body: '推送已接通。之后只会在你打开的几类事情上提醒你。', tags: ['white_check_mark'] });
  return { sent };
}

// 订阅条目事件（entries/service 在事务提交后 emit；系统生成的仪式条目和批量导入旧照片不推）
on('entry:created', ({ authorId, entry }) => {
  if (entry.source === 'system' || entry.source === 'import') return;
  onPartnerContent(authorId, entry, 'created');
});
on('entry:updated', ({ authorId, entry }) => {
  if (entry.source === 'system' || entry.source === 'import') return;
  onPartnerContent(authorId, entry, 'updated');
});

/**
 * 伴侣新内容：作者发布 / 修改「情侣可见」条目或安排时通知伴侣。
 * 同一条目 10 分钟内只推一次，避免连续编辑刷屏。正文不带内容。
 */
export function onPartnerContent(authorId: number, entry: { uid: string; visibility: string; kind: string; is_plan?: boolean }, action: 'created' | 'updated'): void {
  if (entry.visibility !== 'couple' || entry.kind === 'comment') return;
  if (action === 'updated' && !entry.is_plan) return; // 普通条目只在新建时提醒；安排改时间也提醒（P-C2）
  const couple = effectiveActiveCoupleOf(getDb(), authorId);
  if (!couple) return;
  const author = getDb().prepare('SELECT nickname, username FROM users WHERE id = ?').get(authorId) as { nickname: string | null; username: string };
  const name = author.nickname || author.username;
  const bucket = Math.floor(nowSec() / 600);
  const what = entry.is_plan ? (action === 'created' ? '加了一个安排' : '改了一个安排') : entry.kind === 'capsule' ? '封存了一个时空胶囊' : '写了一页新的';
  // 预生成的温和文案（库里有才用），没有就是固定文案
  const variant = pickCopy(entry.is_plan ? 'notify_plan' : 'notify_page', { name });
  void deliver(couple.partner_id, 'partner', `partner:${entry.uid}:${action}:${bucket}`, {
    title: variant && entry.kind !== 'capsule' ? variant : `${name}${what}`,
    body: '打开并集看看',
    tags: ['heart'],
    click: link(entry.is_plan ? '/calendar' : `/e/${entry.uid}`),
  });
}

/**
 * 每小时跑一次：纪念日提醒（提前 7 天 / 1 天 / 当天，早上 9 点后才发）与胶囊解锁。
 * 去重靠 notify_log，所以重复跑、重启都不会重复推。
 */
export async function runNotifyTick(now: number = nowSec()): Promise<{ events: number; capsules: number }> {
  let events = 0;
  let capsules = 0;
  const today = dayKey(now);
  const hour = hourIn(siteTz(), now);
  const conn = getDb();
  if (hour >= 9 && hour < 23) {
    for (const { couple_id, event } of dueReminders(today)) {
      const c = conn.prepare("SELECT user_a_id, user_b_id FROM couples WHERE id = ? AND status = 'active'").get(couple_id) as
        | { user_a_id: number; user_b_id: number }
        | undefined;
      if (!c || isBlockedEitherWay(conn, c.user_a_id, c.user_b_id)) continue;
      const title =
        event.reminder_due === 'today' ? (pickCopy('notify_remind', { name: event.title }) ?? `今天是${event.title}`) : `${event.title}还有 ${event.days_left} 天`;
      for (const uid of [c.user_a_id, c.user_b_id]) {
        const ok = await deliver(uid, 'event', `event:${event.uid}:${event.next_date}:${event.reminder_due}:${uid}`, {
          title,
          body: event.lunar_label ? `${event.next_date}（${event.lunar_label}）` : `${event.next_date}`,
          tags: ['calendar'],
          click: link('/rituals'),
        });
        if (ok) events++;
      }
    }
  }
  // 最近 7 天内到期的胶囊（覆盖服务停机的空档），作者与伴侣都提醒
  const rows = conn
    .prepare(
      `SELECT uid, author_id, couple_id, visibility FROM entries
        WHERE kind = 'capsule' AND deleted_at IS NULL AND state = 'normal' AND locked_until IS NOT NULL
          AND locked_until <= ? AND locked_until > ?`,
    )
    .all(now, now - 7 * 86400) as { uid: string; author_id: number; couple_id: number | null; visibility: string }[];
  for (const r of rows) {
    const targets = [r.author_id];
    if (r.visibility === 'couple' && r.couple_id) {
      const c = effectiveActiveCoupleOf(conn, r.author_id);
      if (c && c.id === r.couple_id) targets.push(c.partner_id);
    }
    for (const uid of targets) {
      const ok = await deliver(uid, 'capsule', `capsule:${r.uid}:${uid}`, {
        title: pickCopy('notify_remind', { name: '时空胶囊' }) ?? '一个时空胶囊可以打开了',
        body: uid === r.author_id ? '你当时写给未来的话，到时间了' : 'ta 留给你们的胶囊，到时间了',
        tags: ['hourglass'],
        click: link(`/e/${r.uid}`),
      });
      if (ok) capsules++;
    }
  }
  return { events, capsules };
}
