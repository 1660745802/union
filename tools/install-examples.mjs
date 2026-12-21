/**
 * 把 examples/ 下的小应用装进实例（需要管理员账号）。
 * 用法: UNION_URL=http://127.0.0.1:3100 UNION_USER=admin UNION_PASSWORD=... node tools/install-examples.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
const BASE = process.env.UNION_URL ?? 'http://127.0.0.1:3100';
const USER = process.env.UNION_USER ?? '';
const PASS = process.env.UNION_PASSWORD ?? '';
if (!USER || !PASS) {
  console.error('需要 UNION_USER / UNION_PASSWORD');
  process.exit(1);
}
const root = path.resolve(import.meta.dirname, '..');
async function call(method, p, { body, token } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers,
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${json?.error?.message ?? ''}`);
  return json.data;
}
const login = await call('POST', '/auth/login', { body: { username: USER, password: PASS } });
const token = login.tokens.access_token;
const dir = path.join(root, 'dist-miniapps');
const ext = '.zip';
for (const slug of fs.readdirSync(dir)) {
  const folder = path.join(dir, slug);
  if (!fs.statSync(folder).isFile() || !slug.endsWith(ext)) continue;
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(folder)], { type: 'application/zip' }), slug);
  const data = await call('POST', '/miniapps/install', { body: form, token });
  console.log('已安装', data.app?.slug ?? slug, data.app?.version ?? '');
}
