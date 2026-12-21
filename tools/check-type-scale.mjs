#!/usr/bin/env node
// 排版刻度守门：web/src/**/*.vue 里不允许出现裸 px 的字号与间距，一律用 styles.css 的 --fs-* / --sp-*。
// 用法：node tools/check-type-scale.mjs（仓库根目录）；出错退出码 1。
// 例外：含 calc( 或 env( 的声明（安全区、合成高度）不在刻度内，跳过。

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'web', 'src');

const FILES = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.vue')) FILES.push(p);
  }
};
walk(src);

const RULES = [
  { name: 'font-size', re: /font-size:\s*\d+(?:\.\d+)?px/g, hint: '用 --fs-*（如 var(--fs-body-s)）' },
  {
    name: 'gap/padding/margin',
    re: /(?:^|[;{\s])(?:row-|column-)?(?:gap|padding|margin)(?:-(?:top|bottom|left|right|inline|block)(?:-(?:start|end))?)?:\s*[^;{}]*?\b\d+px/g,
    hint: '用 --sp-*（如 var(--sp-8)）',
    // 例外：calc()/env()（安全区、合成高度）与负值（出血/叠压效果）不在刻度内
    skip: (m) => m.includes('calc(') || m.includes('env(') || /-\d+px/.test(m),
  },
];

let bad = 0;
for (const file of FILES.sort()) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      for (const m of line.matchAll(rule.re)) {
        if (rule.skip?.(m[0])) continue;
        bad++;
        console.error(`${relative(root, file)}:${i + 1}  [${rule.name}] ${m[0].trim()}  → ${rule.hint}`);
      }
    }
  });
}

if (bad) {
  console.error(`\n${bad} 处裸 px，未通过。`);
  process.exit(1);
}
console.log(`Web 排版刻度检查通过（${FILES.length} 个 .vue）。`);

// ---- Android：Kotlin 里同样不允许裸 .sp 与裸 .dp 小间距（定义处 Theme.kt 除外）----
const KT = [];
const walkKt = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'build') continue;
      walkKt(p);
    } else if (name.endsWith('.kt') && name !== 'Theme.kt') {
      KT.push(p);
    }
  }
};
walkKt(join(root, 'android'));
const KT_RULES = [
  { name: 'fontSize/lineHeight', re: /\b(?:fontSize|lineHeight)\s*=\s*\d+(?:\.\d+)?\.sp/g, hint: '用 UnionType.*' },
  { name: 'spacedBy/padding', re: /\b(?:spacedBy|padding)\(\d+\.dp\)/g, hint: '用 UnionSpacing.x*' },
];
let ktBad = 0;
for (const file of KT.sort()) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const rule of KT_RULES) {
      for (const m of line.matchAll(rule.re)) {
        ktBad++;
        console.error(`${relative(root, file)}:${i + 1}  [${rule.name}] ${m[0].trim()}  → ${rule.hint}`);
      }
    }
  });
}
if (ktBad) {
  console.error(`\nAndroid：${ktBad} 处裸 .sp/.dp，未通过。`);
  process.exit(1);
}
console.log(`Android 排版刻度检查通过（${KT.length} 个 .kt）。`);
