/**
 * 演示实例灌数据：只走公开 HTTP API（不碰数据库）。
 *
 *   1) 起实例： PORT=3200 DATA_DIR=/tmp/union-demo/data WEB_DIR=<web构建> ALLOW_REGISTRATION=open \
 *               SITE_URL=http://localhost:3200 server/node_modules/.bin/tsx server/src/index.ts
 *   2) 灌数据： UNION_URL=http://localhost:3200 node tools/seed-demo.mjs --password <密码>
 *
 * 幂等：同一实例重复跑不会重复写入。已存在 xiaoyu 就只校验已有数据并把缺的补齐，
 *       所以想重来一遍请用 --reset（删 data 目录 + 重启服务 + 重新灌）。
 *
 * 参数：
 *   --password <p>   两位用户的密码（必填，或环境变量 UNION_DEMO_PASSWORD）
 *   --reset          清空 DATA_DIR 后重建（会杀掉占用该端口的服务并重启，需 DATA_DIR/WEB_DIR 环境变量）
 *   --check          只校验现有数据，不写入
 *
 * 账号：小鱼 xiaoyu / 阿哲 azhe
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const BASE = process.env.UNION_URL ?? 'http://localhost:3200';
const PORT = new URL(BASE).port || '80';
const PW = opt('--password') ?? process.env.UNION_DEMO_PASSWORD ?? '';
const RESET = flag('--reset');
const CHECK_ONLY = flag('--check');
if (!PW && !CHECK_ONLY) {
  console.error('请用 --password <密码> 或环境变量 UNION_DEMO_PASSWORD 指定两位用户的密码（脚本不内置密码）');
  process.exit(1);
}
const root = path.resolve(import.meta.dirname, '..');
const ASSETS = path.join(root, 'tools/demo-assets');
const day = 86400;
const now = Math.floor(Date.now() / 1000);
const ago = (d, h = 20) => {
  const dt = new Date((now - d * day) * 1000);
  dt.setHours(h, Math.floor(Math.random() * 50), 0, 0);
  return Math.floor(dt.getTime() / 1000);
};
const dateStr = (d) => new Date((now + d * day) * 1000).toISOString().slice(0, 10);

async function call(method, p, { body, token } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}/api/v1${p}`, { method, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${JSON.stringify(json?.error ?? json)}`);
  return json.data;
}

/** --reset：删数据目录、杀掉占用端口的服务、按同样的环境变量重启一个 */
async function resetInstance() {
  const dataDir = process.env.DATA_DIR;
  const webDir = process.env.WEB_DIR;
  if (!dataDir) throw new Error('--reset 需要环境变量 DATA_DIR（要清空的目录）');
  const { execSync, spawn } = await import('node:child_process');
  console.log('清空数据目录', dataDir);
  execSync(`rm -rf ${JSON.stringify(dataDir)} && mkdir -p ${JSON.stringify(dataDir)}`);
  try {
    const pid = execSync(`ss -ltnp 2>/dev/null | grep ':${PORT} ' | grep -oP 'pid=\\K[0-9]+' | head -1`, { shell: '/bin/bash' }).toString().trim();
    if (pid) { console.log('停掉旧服务', pid); process.kill(Number(pid)); await new Promise((r) => setTimeout(r, 1500)); }
  } catch { /* 端口没占用 */ }
  if (!webDir) throw new Error('--reset 需要环境变量 WEB_DIR（web 构建目录）');
  const child = spawn('./node_modules/.bin/tsx', ['src/index.ts'], {
    cwd: path.join(root, 'server'),
    env: { ...process.env, PORT, DATA_DIR: dataDir, WEB_DIR: webDir, ALLOW_REGISTRATION: 'open', SITE_URL: BASE },
    detached: true,
    stdio: ['ignore', fs.openSync(path.join(dataDir, '../server.log'), 'a'), fs.openSync(path.join(dataDir, '../server.log'), 'a')],
  });
  child.unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { await call('GET', '/setup/status'); console.log('服务已重启'); return; } catch { /* 还没起来 */ }
  }
  throw new Error('服务重启超时');
}

/** 只读校验：演示实例应有的数据是否齐 */
async function verify(tokens) {
  const A = tokens.xiaoyu;
  const [me, couple, timeline, events, wishes, apps, q, together] = await Promise.all([
    call('GET', '/me', { token: A }),
    call('GET', '/couple', { token: A }),
    call('GET', '/timeline?limit=100', { token: A }),
    call('GET', '/events', { token: A }),
    call('GET', '/wishes', { token: A }),
    call('GET', '/miniapps', { token: A }),
    call('GET', '/questions/today', { token: A }),
    call('GET', '/together', { token: A }),
  ]);
  const items = timeline.items ?? [];
  const kinds = items.reduce((acc, e) => ((acc[e.kind] = (acc[e.kind] ?? 0) + 1), acc), {});
  const report = {
    '账号': `${me.nickname}（${me.username}，${me.role}）`,
    '情侣': `${couple.couple?.partner?.nickname ?? '未绑定'} · 起始 ${couple.couple?.start_date ?? '-'}`,
    '在一起天数': `${together.days} 天（第 ${together.day_number} 天）`,
    '时间轴条目': items.length,
    '条目类型': JSON.stringify(kinds),
    '带图条目': items.filter((e) => (e.attachments ?? []).length).length,
    '纯图条目': items.filter((e) => !e.content && (e.attachments ?? []).length).length,
    '胶囊': kinds.capsule ?? 0,
    '今日一问': q.question?.revealed ? '已揭晓' : q.question?.answered ? '我答了，等 ta' : '未答',
    '纪念日': (events.items ?? []).length,
    '小事': `${wishes.done}/${wishes.total}`,
    '小应用': (apps.items ?? []).map((a) => a.slug).join('、'),
  };
  console.log('—— 演示数据校验 ——');
  for (const [k, v] of Object.entries(report)) console.log(`${k}: ${v}`);
  return { ok: items.length >= 20 && (wishes.done ?? 0) >= 10, report };
}

async function login(username, password) {
  return call('POST', '/auth/login', { body: { username, password } });
}

/** 首次初始化用 setup（管理员），已存在则直接登录 */
async function firstUser(username, password, nickname) {
  const status = await call('GET', '/setup/status');
  if (status.needs_setup) {
    const r = await call('POST', '/setup', { body: { username, password, nickname } });
    return r.tokens?.access_token ?? r.access_token;
  }
  return (await login(username, password)).tokens.access_token;
}

async function upload(token, name, file) {
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(file)], { type: 'image/jpeg' }), path.basename(file));
  return call('POST', '/attachments', { body: form, token });
}

/** 已存在就登录，不存在就注册/初始化；返回 {token, created} */
async function ensureUser(username, password, nickname) {
  const status = await call('GET', '/setup/status');
  if (status.needs_setup) {
    if (CHECK_ONLY) return { token: null, created: false };
    const r = await call('POST', '/setup', { body: { username, password, nickname } });
    console.log('初始化管理员', nickname);
    return { token: r.tokens?.access_token ?? r.access_token, created: true };
  }
  try {
    const r = await login(username, password);
    console.log('已存在，直接登录', nickname);
    return { token: r.tokens.access_token, created: false };
  } catch (err) {
    if (CHECK_ONLY) return { token: null, created: false };
    const r = await call('POST', '/auth/register', { body: { username, password, nickname } });
    console.log('注册', nickname);
    return { token: r.tokens.access_token, created: true };
  }
}

/** 已有条目数（用来判断是不是重复跑） */
async function entryCount(token) {
  const t = await call('GET', '/timeline?limit=100', { token });
  return (t.items ?? []).length;
}

async function main() {
  if (RESET) await resetInstance();
  console.log('目标实例', BASE);
  const a = await ensureUser('xiaoyu', PW, '小鱼');
  const b = await ensureUser('azhe', PW, '阿哲');
  if (CHECK_ONLY) {
    if (!a.token) { console.error('实例里还没有 xiaoyu，先跑一次 --reset'); process.exit(1); }
    await verify({ xiaoyu: a.token, azhe: b.token ?? a.token });
    return;
  }
  const A = a.token;
  const B = b.token;
  const tokens = { xiaoyu: A, azhe: B };
  const already = !a.created;
  if (already) {
    const n = await entryCount(A);
    if (n >= 20) {
      console.log(`实例里已有 ${n} 条时间轴条目，跳过灌数据（要重来请用 --reset）`);
      await verify(tokens);
      return;
    }
    console.log(`已有用户但时间轴只有 ${n} 条，继续补齐`);
  }

  // 头像（已有头像就不重复上传）
  const avatars = { xiaoyu: 'picnic.jpg', azhe: 'rain.jpg' };
  for (const [who, file] of Object.entries(avatars)) {
    const me = await call('GET', '/me', { token: tokens[who] });
    const body = { nickname: who === 'xiaoyu' ? '小鱼' : '阿哲', bio: who === 'xiaoyu' ? '今天也要好好吃饭' : '拍照的人' };
    if (!me.avatar_attachment_uid) body.avatar_attachment_uid = (await upload(tokens[who], who, path.join(ASSETS, file))).uid;
    await call('PATCH', '/me', { body, token: tokens[who] });
  }

  // 情侣绑定：在一起 365 天（已绑定就不重复请求）
  const startDate = dateStr(-365);
  let couple = await call('GET', '/couple', { token: A });
  if (couple.status !== 'active') {
    const req = await call('POST', '/couple/requests', { body: { username: 'azhe' }, token: A });
    const coupleUid = req.couple?.uid ?? req.uid;
    await call('POST', `/couple/requests/${coupleUid}/accept`, { body: { start_date: startDate }, token: B });
    couple = await call('GET', '/couple', { token: A });
  }
  console.log('情侣状态', couple.status, '起始日期', couple.couple?.start_date);

  // 照片：每个条目作者只能挂自己上传的附件，所以两人各传一份（补齐场景会重复上传，可接受）
  const photos = { xiaoyu: {}, azhe: {} };
  for (const f of fs.readdirSync(ASSETS).filter((f) => f.endsWith('.jpg'))) {
    for (const who of ['xiaoyu', 'azhe']) {
      const att = await upload(tokens[who], f, path.join(ASSETS, f));
      const uid = att.attachment?.uid ?? att.uid;
      if (!uid) throw new Error('上传返回没有 uid: ' + JSON.stringify(att));
      photos[who][f.replace('.jpg', '')] = uid;
    }
  }
  const P = (who, n) => {
    const uid = photos[who][n];
    if (!uid) throw new Error(`缺照片 ${n}（${who}）`);
    return uid;
  };
  console.log('已上传照片', Object.keys(photos.xiaoyu).length * 2, '份');

  // 时间轴：25 条，覆盖文字/带图/纯图/心情/地点与五档可见性
  const memos = [
    { by: 'xiaoyu', d: 365, content: '第一次见面，你在书店门口等了半小时，手里拿着两杯热可可。', visibility: 'couple', mood: '心动', location: { name: '城市书屋', lat: 31.23, lng: 121.47 } },
    { by: 'azhe', d: 352, content: '今天下第一场雪，我们在楼下站了很久，你说雪落在睫毛上很好看。', visibility: 'couple', mood: '开心' },
    { by: 'xiaoyu', d: 340, content: '搬家的第一天，纸箱堆满客厅，我们在中间吃泡面。', visibility: 'couple', att: ['desk'], mood: '忙碌' },
    { by: 'azhe', d: 320, content: '', visibility: 'couple', att: ['sunset'] },
    { by: 'xiaoyu', d: 300, content: '一起养了第一盆薄荷，希望它能活过这个冬天。', visibility: 'couple', att: ['flowers'] },
    { by: 'azhe', d: 280, content: '深夜的面馆，老板认得我们了，多加了一勺牛肉。', visibility: 'couple', att: ['noodles'], location: { name: '老陈面馆' } },
    { by: 'xiaoyu', d: 262, content: '猫今天第一次主动趴在我腿上，你拍了二十张照片。', visibility: 'couple', att: ['cat'], mood: '被需要' },
    { by: 'azhe', d: 240, content: '偷偷学做你爱吃的菜，第三次才成功，锅还糊了。', visibility: 'couple', mood: '得意' },
    { by: 'xiaoyu', d: 215, content: '下雨的傍晚，我们在窗边看街上的灯，谁也没说话。', visibility: 'couple', att: ['rain'], mood: '平静' },
    { by: 'azhe', d: 190, content: '第一次一起坐火车去看海，你一路都在数隧道。', visibility: 'couple', att: ['train', 'seaside'], location: { name: '海边小镇' } },
    { by: 'xiaoyu', d: 170, content: '野餐，草莓被猫叼走了两颗。', visibility: 'couple', att: ['picnic'], mood: '好笑' },
    { by: 'azhe', d: 150, content: '今天吵架了，晚上你先说对不起，我抱了你很久。', visibility: 'couple', mood: '难过' },
    { by: 'xiaoyu', d: 132, content: '一起去了趟超市，为了一袋薯片口味争论了十分钟。', visibility: 'couple', mood: '日常' },
    { by: 'azhe', d: 120, content: '', visibility: 'couple', att: ['cake'] },
    { by: 'xiaoyu', d: 110, content: '你的生日，蛋糕上的蜡烛是我偷偷数好插的。', visibility: 'couple', att: ['cake'], mood: '幸福', pinned: true },
    { by: 'azhe', d: 96, content: '早上六点的日出，你说以后要常来。', visibility: 'couple', mood: '满足', location: { name: '江边' } },
    { by: 'xiaoyu', d: 84, content: '今天很累，回家看到灯亮着，突然就不累了。', visibility: 'couple', mood: '温暖' },
    { by: 'azhe', d: 72, content: '陪你去看牙医，出来吃了两碗冰。', visibility: 'couple', mood: '放松' },
    { by: 'xiaoyu', d: 60, content: '一个人看完了那本书，最后一页夹着你的书签。', visibility: 'friends', mood: '想念' },
    { by: 'azhe', d: 50, content: '今天把冰箱塞满了，像真的在过日子。', visibility: 'friends', mood: '踏实' },
    { by: 'xiaoyu', d: 40, content: '只给自己看的碎碎念：其实我有点怕黑，但没说。', visibility: 'private' },
    { by: 'azhe', d: 32, content: '今天记录一下：猫学会开柜子了。', visibility: 'registered', att: ['cat'], mood: '无语' },
    { by: 'xiaoyu', d: 24, content: '把这个也公开存档，算是给以后的我们。', visibility: 'public', att: ['sunset'] },
    { by: 'azhe', d: 14, content: '计划下个月再去一次海边，订了靠窗的位置。', visibility: 'couple', is_plan: true, location: { name: '海边小镇' } },
    { by: 'xiaoyu', d: 3, content: '', visibility: 'couple', att: ['desk'] },
  ];
  for (const m of memos) {
    const body = {
      kind: 'memo',
      content: m.content,
      occurred_at: ago(m.d, m.d % 3 === 0 ? 21 : 18),
      visibility: m.visibility,
      attachment_uids: m.att ? m.att.map((n) => P(m.by, n)) : undefined,
    };
    if (m.mood) body.mood = m.mood;
    if (m.location) body.location = m.location;
    if (m.pinned) body.pinned = true;
    if (m.is_plan) body.is_plan = true;
    try { await call('POST', '/entries', { body, token: tokens[m.by] }); } catch (e) { console.log('条目失败', m.d, m.by, m.content.slice(0,20), '→', e.message); }
  }
  console.log('已写入时间轴', memos.length, '条');

  // 胶囊：一条锁着（今天锁、30 天后开），一条已解锁
  await call('POST', '/entries', {
    body: {
      kind: 'capsule', title: '给三年后的我们', visibility: 'couple', mood: '期待',
      content: '等你们打开这封信的时候，希望还一起吃面、一起看海，猫还活着。',
      locked_until: now + 30 * day,
    },
    token: A,
  });
  // 已解锁的旧胶囊：创建接口只接受未来的 locked_until，所以直接以普通「回忆」条目呈现
  await call('POST', '/entries', {
    body: {
      kind: 'memo', title: '去年今天写的（胶囊已开启）', visibility: 'couple', mood: '感动',
      content: '去年我说想去海边，今年我们已经去过了。下一步：一起养一盆不死的薄荷。',
      occurred_at: ago(200),
    },
    token: B,
  });
  console.log('已写入胶囊 2 条');

  // 一问一答（今天的问题，两人都答）
  const today = await call('GET', '/questions/today', { token: A });
  const q = today.question?.question ?? today.question;
  if (q?.text) console.log('今日一问：', q.text);
  await call('POST', '/questions/today/answer', { body: { answer: '想和你一起把阳台种满薄荷。' }, token: A });
  await call('POST', '/questions/today/answer', { body: { answer: '想在下一场雪的时候再走一次那条路。' }, token: B });

  // 历史问答：直接以 question 条目补几天，让「一问一答」看起来是连续的
  const qa = [
    ['最近一次因为什么事笑出声？', '猫把你拖鞋叼走的时候。', '你学猫叫叫错了，然后自己先笑了。'],
    ['如果有一天不用上班，你想怎么过？', '睡到自然醒，然后去菜市场。', '给你做一顿很慢的饭。'],
    ['对方做的哪件小事让你记住很久？', '下雨天你绕路来接我。', '我感冒时你半夜下楼买药。'],
    ['这周最想一起做的一件事？', '去看一次日出。', '把阳台收拾出来。'],
    ['你觉得我们最像哪部电影里的哪一段？', '《时空恋旅人》的婚礼。', '《爱在黎明破晓前》的散步。'],
  ];
  for (const [i, [qt, a1, a2]] of qa.entries()) {
    const e = await call('POST', '/entries', {
      body: { kind: 'question', content: `问：${qt}\n\n我：${a1}`, visibility: 'couple', occurred_at: ago(i + 1, 22) },
      token: A,
    });
    await call('POST', `/entries/${e.entry?.uid ?? e.uid}/comments`, { body: { content: `我：${a2}` }, token: B });
  }
  console.log('已写入一问一答', qa.length, '组');

  // 纪念日与倒数
  const events = [
    { by: 'xiaoyu', title: '在一起纪念日', date: startDate, kind: 'anniversary', repeat: true, remind_days: 7, calendar: 'solar' },
    { by: 'azhe', title: '小鱼的生日', date: dateStr(23), kind: 'anniversary', repeat: true, remind_days: 3, calendar: 'solar' },
    { by: 'azhe', title: '阿哲的生日', date: dateStr(71), kind: 'anniversary', repeat: true, remind_days: 3, calendar: 'solar' },
    { by: 'xiaoyu', title: '一起去看海', date: dateStr(18), kind: 'custom', remind_days: 3, note: '已经订好靠窗的位置' },
    { by: 'xiaoyu', title: '搬新家', date: dateStr(46), kind: 'custom', remind_days: 7, calendar: 'solar' },
    { by: 'azhe', title: '第一次一起做饭', date: dateStr(-180), kind: 'custom', repeat: true, calendar: 'lunar', note: '农历，每年都记着' },
  ];
  for (const ev of events) await call('POST', '/events', { body: (({ by, ...rest }) => rest)(ev), token: tokens[ev.by] });
  console.log('已写入纪念日', events.length, '条');

  // 99 件小事：12 件完成（完成时会写入一条时间轴）
  const wishes = [
    ['一起去看一次日出', '凌晨四点起床，值得'],
    ['养一盆薄荷', '已经活过一个冬天了'],
    ['一起坐一次长途火车', '靠窗的位置留给对方'],
    ['给对方做一顿饭', '第三次才成功'],
    ['一起去看海', '还没去，先写上'],
    ['一起淋一场雨', '故意不带伞'],
    ['拍一张合照贴在冰箱上', '已经贴了'],
    ['一起看一场跨年电影', null],
    ['一起逛一次深夜书店', '在门口等了半小时'],
    ['一起养一只猫', '它已经学会开柜子了'],
    ['一起过一次生日', '蜡烛是偷偷数好的'],
    ['一起搬家', '纸箱堆满客厅的那天'],
    ['一起去看一场雪', null],
    ['一起骑自行车绕城一圈', null],
    ['一起看一场演唱会', null],
    ['一起做一次志愿者', null],
    ['一起给对方写一封手写信', null],
    ['一起去一次对方的老家', null],
    ['一起学做一道新菜', null],
    ['一起在阳台看一次流星', null],
  ];
  const doneIdx = new Set([0, 1, 2, 3, 6, 8, 9, 10, 11, 13, 16, 18]);
  for (const [i, [title, note]] of wishes.entries()) {
    const w = await call('POST', '/wishes', { body: { title, note: note ?? undefined }, token: i % 2 ? B : A });
    const uid = w.wish?.uid ?? w.uid;
    if (doneIdx.has(i)) {
      await call('POST', `/wishes/${uid}/complete`, { body: { content: note ?? '完成' }, token: i % 2 ? B : A });
    }
  }
  console.log('已写入小事', wishes.length, '件，完成', doneIdx.size, '件');

  // 小应用：只装 3 个现有示例
  const dir = path.join(root, 'dist-miniapps');
  for (const slug of ['lucky-wheel', 'gomoku', 'memory-flip']) {
    const zip = path.join(dir, `${slug}.zip`);
    if (!fs.existsSync(zip)) { console.log('跳过（缺包）', slug); continue; }
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(zip)], { type: 'application/zip' }), `${slug}.zip`);
    const r = await call('POST', '/miniapps/install', { body: form, token: A });
    console.log('已安装小应用', r.app?.slug ?? slug);
  }

  // 分数榜（memory-flip，示例已安装）
  for (const who of ['xiaoyu', 'azhe']) {
    await call('POST', '/miniapps/memory-flip/grants', { body: { capability: 'scores' }, token: tokens[who] });
    for (const score of who === 'xiaoyu' ? [612, 704, 774] : [530, 688]) {
      try {
        await call('POST', '/miniapps/memory-flip/scores', { body: { score, meta: { moves: Math.round(1000 - score) / 12 } }, token: tokens[who] });
      } catch (err) {
        console.log('分数跳过（限流）', who, score);
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  }
  console.log('分数已写入');

  // 可选：灌完就把两个账号换成另一个密码（演示口令不留在脚本输出/文档里）
  const newPw = opt('--new-password');
  if (newPw) {
    for (const who of ['xiaoyu', 'azhe']) {
      try {
        await call('POST', '/me/password', { body: { current_password: PW, new_password: newPw }, token: tokens[who] });
        console.log(who, '密码已轮换');
      } catch (err) {
        console.log(who, '密码轮换失败：', err.message.slice(0, 80));
      }
    }
  }

  await verify(tokens);
  console.log('完成。账号 xiaoyu / azhe');
}

main().catch((err) => {
  console.error('灌数据失败：', err.message);
  process.exit(1);
});
