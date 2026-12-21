const B = (process.env.UNION_API ?? 'http://127.0.0.1:3199/api/v1');
let pass = 0;
let fail = 0;

function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log('  ✓', name);
  } else {
    fail++;
    console.log('  ✗', name, extra);
  }
}

async function req(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(B + path, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, error: json.error };
}

const inv = process.argv.slice(2);

const a = await req('/auth/register', { method: 'POST', body: { username: 'alice', password: 'password123', nickname: 'Alice', invite_code: inv[0] } });
check('注册 alice', a.status < 300 && !!a.data?.tokens?.access_token, JSON.stringify(a));
const A = a.data.tokens.access_token;

const b = await req('/auth/register', { method: 'POST', body: { username: 'bob', password: 'password123', nickname: 'Bob', invite_code: inv[1] } });
check('注册 bob', b.status < 300 && !!b.data?.tokens?.access_token);
const Bt = b.data.tokens.access_token;

const c = await req('/auth/register', { method: 'POST', body: { username: 'carol', password: 'password123', nickname: 'Carol', invite_code: inv[2] } });
check('注册 carol', c.status < 300 && !!c.data?.tokens?.access_token);
const C = c.data.tokens.access_token;

const d = await req('/auth/register', { method: 'POST', body: { username: 'dave', password: 'password123', nickname: 'Dave', invite_code: 'BADCODE' } });
check('坏邀请码被拒', d.status === 400 && d.error?.code === 'INVITE_INVALID');

// 情侣绑定
const ask = await req('/couple/requests', { method: 'POST', body: { username: 'bob' }, token: A });
check('alice 请求绑定 bob', ask.status < 300, JSON.stringify(ask));
const pendA = await req('/couple', { token: A });
check('请求后状态 pending', pendA.data?.status === 'pending');
const acc = await req(`/couple/requests/${pendA.data.couple.uid}/accept`, { method: 'POST', token: Bt });
check('bob 接受绑定', acc.status === 200, JSON.stringify(acc));
const act = await req('/couple', { token: A });
check('绑定后 active 且 partner=bob', act.data?.status === 'active' && act.data.couple.partner.username === 'bob');
const again = await req('/couple/requests', { method: 'POST', body: { username: 'carol' }, token: A });
check('已绑定不能再请求', again.status === 409 || again.status === 400, JSON.stringify(again));

// 五级可见性
const levels = ['public', 'registered', 'friends', 'couple', 'private'];
const uids = {};
for (const v of levels) {
  const r = await req('/entries', { method: 'POST', body: { content: `${v} 内容 #测试`, visibility: v }, token: A });
  check(`alice 发 ${v}`, r.status < 300, JSON.stringify(r));
  uids[v] = r.data?.uid;
}

const scopeOf = async (token, name) => {
  const r = await req('/timeline', { token });
  return { items: r.data?.items ?? [] };
};

const anon = await fetch(B + '/feed?scope=public&limit=50').then((r) => r.json());
const anonUids = (anon.data?.items ?? []).map((e) => e.uid);
check('匿名只见 public', anonUids.includes(uids.public) && !anonUids.includes(uids.registered), JSON.stringify(anonUids));

const carolSearch = await req('/search?q=' + encodeURIComponent('内容'), { token: C });
const carolUids = (carolSearch.data?.items ?? []).map((e) => e.uid).filter((u) => Object.values(uids).includes(u));
check('carol 只见 public+registered', carolUids.includes(uids.public) && carolUids.includes(uids.registered) && !carolUids.includes(uids.friends) && !carolUids.includes(uids.couple), JSON.stringify(carolUids));

for (const [name, token, expect] of [
  ['bob(情侣)', Bt, ['public', 'registered', 'friends', 'couple']],
]) {
  const { items } = await scopeOf(token);
  const got = items.map((e) => e.uid).filter((u) => Object.values(uids).includes(u));
  const want = expect.map((k) => uids[k]);
  check(`${name} 时间轴 = ${expect}`, want.every((u) => got.includes(u)) && !got.includes(uids.private), JSON.stringify(got));
}

// 单条访问
for (const [label, token, expect] of [
  ['carol 读 couple 级 → 404', C, 'couple'],
  ['carol 读 friends 级 → 404', C, 'friends'],
  ['bob 读 couple 级 → 200', Bt, 'couple'],
  ['bob 读 private 级 → 404', Bt, 'private'],
]) {
  const r = await req(`/entries/${uids[expect]}`, { token });
  const ok = label.includes('404') ? r.status === 404 : r.status === 200;
  check(label, ok, `${r.status}`);
}

// 好友
const fr = await req('/friends/requests', { method: 'POST', body: { uid: c.data.user.uid }, token: A });
check('alice 加 carol 好友', fr.status < 300, JSON.stringify(fr));
const accF = await req(`/friends/${a.data.user.uid}/accept`, { method: 'POST', token: C });
check('carol 通过好友', accF.status < 300, JSON.stringify(accF));
const carolFriends = await req('/feed?scope=friends', { token: C });
const cfUids = (carolFriends.data?.items ?? []).map((e) => e.uid);
check('carol 好友流可见 friends 级', cfUids.includes(uids.friends) && !cfUids.includes(uids.couple), JSON.stringify(cfUids));
const carolOne = await req(`/entries/${uids.friends}`, { token: C });
check('carol 单条读 friends 级 → 200', carolOne.status === 200);

// 评论继承可见性
const cm = await req(`/entries/${uids.couple}/comments`, { method: 'POST', body: { content: '一起看呀' }, token: Bt });
check('bob 评论 couple 级', cm.status < 300, JSON.stringify(cm));
const cmList = await req(`/entries/${uids.couple}/comments`, { token: A });
check('alice 看到 1 条评论', cmList.data?.items?.length === 1, JSON.stringify(cmList.data));
const cmC = await req(`/entries/${uids.couple}/comments`, { token: C });
check('carol 读评论 → 404', cmC.status === 404);

// 搜索
const s1 = await req('/search?q=couple', { token: Bt });
check('bob 搜到 couple 级', (s1.data?.items ?? []).some((e) => e.uid === uids.couple), JSON.stringify(s1.data?.items?.length));
const s2 = await req('/search?q=couple', { token: C });
check('carol 搜不到 couple 级', !(s2.data?.items ?? []).some((e) => e.uid === uids.couple));
const s3 = await req('/search?q=' + encodeURIComponent('#测试'), { token: A });
check('按 #标签 搜索', (s3.data?.items ?? []).length >= 5, JSON.stringify(s3.data?.items?.length));

// 删除 → 回收站 → 恢复 → 彻底删除
const del = await req(`/entries/${uids.private}`, { method: 'DELETE', token: A });
check('删除 private', del.status === 200);
const gone = await req(`/entries/${uids.private}`, { token: A });
check('删除后 404', gone.status === 404);
const tr = await req('/trash', { token: A });
check('回收站里有 1 条', tr.data?.items?.length === 1, JSON.stringify(tr.data?.items?.length));
const otherRestore = await req(`/entries/${uids.private}/restore`, { method: 'POST', token: Bt });
check('伴侣不能恢复（非作者）', otherRestore.status === 403 || otherRestore.status === 404, String(otherRestore.status));
const res = await req(`/entries/${uids.private}/restore`, { method: 'POST', token: A });
check('恢复成功', res.status === 200);
const back = await req(`/entries/${uids.private}`, { token: A });
check('恢复后可读', back.status === 200);
const del2 = await req(`/entries/${uids.private}`, { method: 'DELETE', token: A });
const purge = await req(`/trash/${uids.private}`, { method: 'DELETE', token: A });
check('彻底删除', purge.status === 200, JSON.stringify(purge));
const tr2 = await req('/trash', { token: A });
check('回收站清空', tr2.data?.items?.length === 0);

// 锁定胶囊
const future = Math.floor(Date.now() / 1000) + 86400;
const cap = await req('/entries', {
  method: 'POST',
  body: { content: '一年后打开', visibility: 'couple', kind: 'capsule', locked_until: future },
  token: A,
});
check('创建锁定胶囊', cap.status < 300 && cap.data.locked === false, JSON.stringify(cap.data?.locked));
const capBob = await req(`/entries/${cap.data.uid}`, { token: Bt });
check('伴侣看到封存信封无正文', capBob.status === 200 && capBob.data.locked === true && !capBob.data.content, JSON.stringify(capBob.data?.content));
const capC = await req(`/entries/${cap.data.uid}`, { token: C });
check('无关用户 404', capC.status === 404);

// 停用用户后内容隐藏
console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
