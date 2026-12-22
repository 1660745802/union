import { apiBlob } from '../api/client.js';
import { formatDayKeyWd } from './time.js';

export interface RecapQuote {
  name: string;
  text: string;
}

export interface YearRecapPosterData {
  year: number | string;
  together_days?: number | null;
  months: Array<{ month: number; count: number }>;
  entry_count: number;
  photo_count: number;
  question_days: number;
  wishes_done: number;
  quote_a?: RecapQuote | null;
  quote_b?: RecapQuote | null;
  events?: Array<{ title: string; date: string }>;
}

export interface MonthRecapPosterData {
  month?: string;
  entry_count?: number;
  photo_count?: number;
  days_written?: number;
  question_days?: number;
  pinned_text?: string | null;
  poster_quote?: RecapQuote | null;
  photos?: string[];
}

interface PosterPalette {
  bg: string;
  card: string;
  sunken: string;
  ink: string;
  ink2: string;
  accent: string;
  line: string;
}

/** 与 web/src/styles.css 浅/深色令牌保持一致 */
function getPalette(isDark: boolean): PosterPalette {
  if (isDark) {
    return {
      bg: '#17161A',
      card: '#201F24',
      sunken: '#2A292F',
      ink: '#EDE7DC',
      ink2: '#AEA69B',
      accent: '#E07A52',
      line: '#35333B',
    };
  }
  return {
    bg: '#F6F1E7',
    card: '#FFFDF8',
    sunken: '#EFE9DD',
    ink: '#26231F',
    ink2: '#6B6359',
    accent: '#AE4824',
    line: '#DDD5C7',
  };
}

/** 中文禁则：这些标点不能落在行首 */
const NO_LINE_START = new Set('，。、；：？！）」』》…·—～、,.!?;:)]}');

/** 按宽度换行；标点不落行首（挂到上一行末尾），超出 maxLines 截断并补「…」 */
function wrapQuote(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = '';
  let overflow = false;
  for (const ch of text) {
    if (cur && ctx.measureText(cur + ch).width > maxW) {
      if (NO_LINE_START.has(ch)) {
        lines.push(cur + ch);
        cur = '';
      } else {
        lines.push(cur);
        cur = ch;
      }
      if (lines.length >= maxLines) {
        overflow = true;
        break;
      }
    } else {
      cur += ch;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  const out = lines.slice(0, maxLines);
  if (overflow || out.join('').length < text.length) {
    const last = out.length - 1;
    let s = out[last] ?? '';
    while (s && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    out[last] = s + '…';
  }
  return out;
}

/** 等比裁切填满目标框（不拉伸） */
function drawCover(
  ctx: CanvasRenderingContext2D,
  bmp: ImageBitmap,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  const scale = Math.max(dw / bmp.width, dh / bmp.height);
  const sw = dw / scale;
  const sh = dh / scale;
  ctx.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, dx, dy, dw, dh);
}

/** 异步编码 PNG 并触发下载，避免同步 toDataURL 阻塞主线程 */
async function downloadCanvasPng(cv: HTMLCanvasElement, filename: string): Promise<void> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    cv.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('导出图片失败'));
    }, 'image/png');
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.download = filename;
  a.href = url;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function exportYearPoster(
  r: YearRecapPosterData,
  photoUids: string[],
  opts: { showWatermark: boolean; isDark: boolean },
): Promise<void> {
  const W = 1080;
  const H = 1920;
  const M = 72;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持画布渲染');
  const pal = getPalette(opts.isDark);

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);

  // 封面
  ctx.fillStyle = pal.accent;
  ctx.font = 'bold 96px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(String(r.year), W / 2, 130);
  ctx.fillStyle = pal.ink2;
  ctx.font = '30px sans-serif';
  const cover = r.together_days != null ? `${r.year} 年里一起走过 ${Math.min(r.together_days, 365)} 天` : '我们的一年';
  ctx.fillText(cover, W / 2, 182);

  // 12 个月柱状图
  const chartY = 214;
  const chartH = 120;
  const chartW = W - M * 2;
  const barW = chartW / 12 - 8;
  const maxCount = Math.max(1, ...r.months.map((m) => m.count));
  ctx.textAlign = 'center';
  for (let i = 0; i < Math.min(12, r.months.length); i++) {
    const m = r.months[i]!;
    const h = Math.max(4, (m.count / maxCount) * chartH);
    const x = M + i * (barW + 8);
    ctx.fillStyle = pal.accent;
    ctx.fillRect(x, chartY + chartH - h, barW, h);
    ctx.fillStyle = pal.ink2;
    ctx.font = '22px sans-serif';
    ctx.fillText(`${m.month}`, x + barW / 2, chartY + chartH + 32);
  }

  // 数字卡
  const statsY = 390;
  const stats = [
    { n: r.entry_count, label: '记录条数' },
    { n: r.photo_count, label: '照片张数' },
    { n: r.question_days, label: '答题天数' },
    { n: r.wishes_done, label: '完成小事' },
  ];
  const cardW = (W - M * 2 - 24 * 3) / 4;
  const cardH = 104;
  const gapS = 24;
  let cx = M;
  for (const s of stats) {
    ctx.fillStyle = pal.card;
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx, statsY, cardW, cardH, 14);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.accent;
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(s.n), cx + cardW / 2, statsY + 52);
    ctx.fillStyle = pal.ink2;
    ctx.font = '22px sans-serif';
    ctx.fillText(s.label, cx + cardW / 2, statsY + 86);
    cx += cardW + gapS;
  }

  // 两人各一句（自动换行，最多 2 行）
  let quoteY = statsY + cardH + 46;
  const quotes = [r.quote_a, r.quote_b].filter((q): q is RecapQuote => Boolean(q));
  const maxTextW = W - M * 2;
  for (const q of quotes) {
    ctx.fillStyle = pal.ink2;
    ctx.font = '24px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${q.name}：`, M, quoteY);
    ctx.fillStyle = pal.ink;
    ctx.font = 'italic 28px sans-serif';
    const lines = wrapQuote(ctx, `「${q.text}」`, maxTextW, 2);
    for (let li = 0; li < lines.length; li++) {
      ctx.fillText(lines[li]!, M, quoteY + 32 + li * 32);
    }
    quoteY += 32 + lines.length * 32 + 10;
  }

  // 纪念日（最多 4 行列表）
  if (r.events?.length) {
    ctx.fillStyle = pal.ink2;
    ctx.font = '24px sans-serif';
    ctx.textAlign = 'left';
    const evs = r.events.slice(0, 4);
    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i]!;
      ctx.fillText(`${ev.title}  ${formatDayKeyWd(ev.date)}`, M, quoteY + 2 + i * 28);
    }
    quoteY += 2 + evs.length * 28 + 6;
  }

  // 照片墙（3×3）：宽度对齐数字卡（同 72px 边距），等比裁切避免拉伸
  const wallTop = quoteY + 14;
  const wallSize = W - M * 2;
  const gapW = 24;
  const cell = (wallSize - gapW * 2) / 3;
  const uids = photoUids.slice(0, 9);
  for (let idx = 0; idx < 9; idx++) {
    const row = Math.floor(idx / 3);
    const col = idx % 3;
    const px = (W - wallSize) / 2 + col * (cell + gapW);
    const py = wallTop + row * (cell + gapW);
    ctx.fillStyle = pal.sunken;
    ctx.beginPath();
    ctx.roundRect(px, py, cell, cell, 8);
    ctx.fill();
    const uid = uids[idx];
    if (!uid) continue;
    try {
      const blob = await apiBlob(`/attachments/${uid}`);
      const bmp = await createImageBitmap(blob);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(px, py, cell, cell, 8);
      ctx.clip();
      drawCover(ctx, bmp, px, py, cell, cell);
      ctx.restore();
      bmp.close();
    } catch {
      /* 单张图片拉取或解码失败不影响整张分享图 */
    }
  }

  if (opts.showWatermark) {
    ctx.fillStyle = pal.ink2;
    ctx.font = '24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('并集 Union', W / 2, H - 20);
  }

  await downloadCanvasPng(cv, `union-${r.year}.png`);
}

export async function exportMonthPoster(
  r: MonthRecapPosterData,
  opts: { showWatermark: boolean; isDark: boolean },
): Promise<void> {
  const W = 1080;
  const H = 1920;
  const M = 72;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持画布渲染');
  const pal = getPalette(opts.isDark);

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);
  const [yy, mm] = String(r.month ?? '').split('-');

  const pq = r.poster_quote ?? null;
  const quoteSrc = pq?.text ?? r.pinned_text ?? '';
  const quote = quoteSrc.length > 31 ? `${quoteSrc.slice(0, 30)}…` : quoteSrc;
  const quoteWho = pq?.name ?? '';
  ctx.font = 'italic 34px sans-serif';
  const quoteLines = quote ? wrapQuote(ctx, `「${quote}」`, W - M * 2, 2) : [];

  const statsY = 250;
  const cardH = 120;
  const gapS = 24;
  const quoteY0 = statsY + cardH + 70;
  const quoteBlock = quoteLines.length ? quoteLines.length * 42 + (quoteWho ? 34 : 10) : 0;
  const gapW = 24;
  const cellW = (W - M * 2 - gapW * 2) / 3;
  const uids = [...new Set(r.photos ?? [])].slice(0, 9);
  const bottom = H - 60;
  const wallTop0 = quoteY0 + quoteBlock + 24;
  const leftover = bottom - (wallTop0 + cellW * 3 + gapW * 2);
  const fill = uids.length > 0 && leftover > 40;
  const cellH = fill ? (bottom - wallTop0 - gapW * 2) / 3 : cellW;
  const offset = fill ? 0 : Math.max(0, leftover / 2);

  ctx.fillStyle = pal.accent;
  ctx.font = 'bold 88px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${yy ?? ''} 年 ${Number(mm ?? 0)} 月`, W / 2, 140 + offset);
  ctx.fillStyle = pal.ink2;
  ctx.font = '30px sans-serif';
  ctx.fillText(`这个月一起写了 ${r.entry_count ?? 0} 条`, W / 2, 196 + offset);

  const stats = [
    { n: r.entry_count ?? 0, label: '记录条数' },
    { n: r.photo_count ?? 0, label: '照片张数' },
    { n: r.days_written ?? 0, label: '写过天数' },
    { n: r.question_days ?? 0, label: '答题天数' },
  ];
  const cardW = (W - M * 2 - gapS * 3) / 4;
  let cx = M;
  for (const st of stats) {
    const y = statsY + offset;
    ctx.fillStyle = pal.card;
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx, y, cardW, cardH, 14);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.accent;
    ctx.font = 'bold 48px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(st.n), cx + cardW / 2, y + 58);
    ctx.fillStyle = pal.ink2;
    ctx.font = '22px sans-serif';
    ctx.fillText(st.label, cx + cardW / 2, y + 96);
    cx += cardW + gapS;
  }

  const quoteY = quoteY0 + offset;
  if (quoteLines.length) {
    ctx.fillStyle = pal.ink;
    ctx.font = 'italic 34px sans-serif';
    ctx.textAlign = 'left';
    for (let li = 0; li < quoteLines.length; li++) ctx.fillText(quoteLines[li]!, M, quoteY + li * 42);
    if (quoteWho) {
      ctx.fillStyle = pal.ink2;
      ctx.font = '24px sans-serif';
      ctx.fillText(`—— ${quoteWho}`, M, quoteY + quoteLines.length * 42 + 16);
    }
  }

  const wallTop = fill ? wallTop0 : quoteY0 + offset + quoteBlock + 24;
  for (let idx = 0; idx < 9; idx++) {
    const row = Math.floor(idx / 3);
    const col = idx % 3;
    const px = M + col * (cellW + gapW);
    const py = wallTop + row * (cellH + gapW);
    ctx.fillStyle = pal.sunken;
    ctx.beginPath();
    ctx.roundRect(px, py, cellW, cellH, 10);
    ctx.fill();
    const uid = uids[idx];
    if (!uid) continue;
    try {
      const bmp = await createImageBitmap(await apiBlob(`/attachments/${uid}`));
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(px, py, cellW, cellH, 10);
      ctx.clip();
      drawCover(ctx, bmp, px, py, cellW, cellH);
      ctx.restore();
      bmp.close();
    } catch {
      /* 单张失败不影响整张海报 */
    }
  }

  if (opts.showWatermark) {
    ctx.fillStyle = pal.ink2;
    ctx.font = '24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('并集 Union', W / 2, H - 20);
  }

  const monthTag = r.month ? `union-${r.month}.png` : 'month-poster-image.png';
  await downloadCanvasPng(cv, monthTag);
}
