#!/usr/bin/env node
/** 把 examples/<slug> 打包成可上传的小应用 zip（manifest.json + index.html）。 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const exDir = path.join(root, 'examples');
const outDir = path.join(root, 'dist-miniapps');
fs.mkdirSync(outDir, { recursive: true });
for (const slug of fs.readdirSync(exDir)) {
  const dir = path.join(exDir, slug);
  if (!fs.statSync(dir).isDirectory()) continue;
  const out = path.join(outDir, `${slug}.zip`);
  execFileSync('zip', ['-q', '-r', out, '.'], { cwd: dir });
  console.log(`${slug} → ${path.relative(root, out)} (${(fs.statSync(out).size / 1024).toFixed(1)}KB)`);
}
