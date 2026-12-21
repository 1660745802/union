import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { loadConfig, setConfig } from '../src/config.js';
import { initDb, closeDb, getDb } from '../src/kernel/db/index.js';
import { buildApp } from '../src/app.js';

export interface TestCtx {
  app: FastifyInstance;
  dir: string;
  close(): Promise<void>;
}

export async function makeApp(env: Record<string, string> = {}): Promise<TestCtx> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'union-test-'));
  const cfg = loadConfig({
    NODE_ENV: 'test',
    DATA_DIR: dir,
    JWT_SECRET: 'test-secret-test-secret-test-secret-1234',
    ALLOW_REGISTRATION: 'invite',
    ...env,
  });
  setConfig(cfg);
  initDb(path.join(dir, 'union.db'));
  fs.mkdirSync(cfg.uploadsDir, { recursive: true });
  const app = await buildApp();
  await app.ready();
  return {
    app,
    dir,
    async close() {
      await app.close();
      closeDb();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function req(
  app: FastifyInstance,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  opts: { token?: string; body?: unknown } = {},
): Promise<{ status: number; body: any; headers: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const res = await app.inject({ method, url, headers, payload: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let json: any = null;
  try {
    json = res.body ? JSON.parse(res.body) : null;
  } catch {
    json = res.rawPayload ?? res.body;
  }
  return { status: res.statusCode, body: json, headers: res.headers as Record<string, unknown> };
}

export interface TestUser {
  uid: string;
  username: string;
  token: string;
}

export async function setupAdmin(app: FastifyInstance, username = 'admin'): Promise<TestUser> {
  const r = await req(app, 'POST', '/api/v1/setup', { body: { username, password: 'password123', nickname: '管理员' } });
  if (r.status !== 201) throw new Error(`setup failed: ${JSON.stringify(r.body)}`);
  return { uid: r.body.data.user.uid, username, token: r.body.data.tokens.access_token };
}

export async function inviteAndRegister(app: FastifyInstance, adminToken: string, username: string, nickname = username): Promise<TestUser> {
  const inv = await req(app, 'POST', '/api/v1/admin/invites', { token: adminToken, body: {} });
  if (inv.status !== 201) throw new Error(`invite failed: ${JSON.stringify(inv.body)}`);
  const r = await req(app, 'POST', '/api/v1/auth/register', {
    body: { username, password: 'password123', nickname, invite_code: inv.body.data.code },
  });
  if (r.status !== 201) throw new Error(`register failed: ${JSON.stringify(r.body)}`);
  return { uid: r.body.data.user.uid, username, token: r.body.data.tokens.access_token };
}

export async function registerDirect(app: FastifyInstance, username: string, nickname = username): Promise<TestUser> {
  const r = await req(app, 'POST', '/api/v1/auth/register', { body: { username, password: 'password123', nickname } });
  if (r.status !== 201) throw new Error(`register failed: ${JSON.stringify(r.body)}`);
  return { uid: r.body.data.user.uid, username, token: r.body.data.tokens.access_token };
}

export async function makeCouple(app: FastifyInstance, requester: TestUser, target: TestUser, startDate?: string): Promise<string> {
  const r = await req(app, 'POST', '/api/v1/couple/requests', { token: requester.token, body: { username: target.username } });
  if (r.status !== 201) throw new Error(`couple request failed: ${JSON.stringify(r.body)}`);
  const uid = r.body.data.couple.uid as string;
  const a = await req(app, 'POST', `/api/v1/couple/requests/${uid}/accept`, { token: target.token, body: startDate ? { start_date: startDate } : {} });
  if (a.status !== 200) throw new Error(`accept failed: ${JSON.stringify(a.body)}`);
  return uid;
}

export function userIdByUsername(username: string): number {
  const row = getDb().prepare('SELECT id FROM users WHERE username = ?').get(username) as { id: number };
  return row.id;
}
