/**
 * 最小化的 EXIF 拍摄时间读取：只解析 JPEG 的 APP1/Exif 段里的
 * DateTimeOriginal / DateTimeDigitized / DateTime，外加 OffsetTimeOriginal。
 * 不依赖第三方库（自部署环境保持零额外依赖）；遇到任何畸形数据都返回 null，绝不抛错。
 */

type TiffReader = {
  buf: Buffer;
  base: number;
  le: boolean;
  u16: (off: number) => number;
  u32: (off: number) => number;
};

function makeReader(buf: Buffer, base: number): TiffReader | null {
  if (base + 8 > buf.length) return null;
  const order = buf.toString('latin1', base, base + 2);
  let le: boolean;
  if (order === 'II') le = true;
  else if (order === 'MM') le = false;
  else return null;
  const u16 = (off: number) => (le ? buf.readUInt16LE(off) : buf.readUInt16BE(off));
  const u32 = (off: number) => (le ? buf.readUInt32LE(off) : buf.readUInt32BE(off));
  if (u16(base + 2) !== 42) return null;
  return { buf, base, le, u16, u32 };
}

type IfdEntry = { tag: number; type: number; count: number; valueField: number };

function readIfd(r: TiffReader, ifdOff: number): Map<number, IfdEntry> {
  const out = new Map<number, IfdEntry>();
  const start = r.base + ifdOff;
  if (start + 2 > r.buf.length) return out;
  const n = r.u16(start);
  // 一个正常照片的 IFD 不会超过 512 项；超过视为畸形
  if (n > 512) return out;
  for (let i = 0; i < n; i++) {
    const p = start + 2 + i * 12;
    if (p + 12 > r.buf.length) break;
    const tag = r.u16(p);
    const type = r.u16(p + 2);
    const count = r.u32(p + 4);
    const valueField = p + 8;
    out.set(tag, { tag, type, count, valueField });
  }
  return out;
}

function readAscii(r: TiffReader, e: IfdEntry | undefined): string | null {
  if (!e || e.type !== 2) return null;
  if (e.count < 1 || e.count > 64) return null;
  const off = e.count <= 4 ? e.valueField : r.base + r.u32(e.valueField);
  if (off < 0 || off + e.count > r.buf.length) return null;
  // ASCII 0 结尾
  let end = off;
  while (end < off + e.count && r.buf[end] !== 0) end++;
  return r.buf.toString('latin1', off, end).trim();
}

function readLong(r: TiffReader, e: IfdEntry | undefined): number | null {
  if (!e || e.count !== 1) return null;
  if (e.type === 4) return r.u32(e.valueField);
  if (e.type === 3) return r.u16(e.valueField);
  return null;
}

function parseExifDateTime(value: string | null, offset: string | null): number | null {
  if (!value) return null;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null;
  // OffsetTimeOriginal 形如 "+08:00"；缺失时按服务器本地时区理解（EXIF 本身不带时区）
  let zone = '';
  if (offset && /^[+-]\d{2}:\d{2}$/.test(offset)) zone = offset;
  const iso = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:${String(se).padStart(2, '0')}${zone}`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const sec = Math.floor(ms / 1000);
  // 拒绝明显不合理的未来时间（相机时钟错乱）
  if (sec > Math.floor(Date.now() / 1000) + 86400) return null;
  return sec;
}

/** 从 JPEG 数据里取拍摄时间（Unix 秒）；不是 JPEG / 无 EXIF / 解析失败返回 null。 */
export function readExifCapturedAt(data: Buffer): number | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let pos = 2;
  // 限制扫描段数，避免畸形文件把 CPU 拖住
  for (let seg = 0; seg < 64 && pos + 4 <= data.length; seg++) {
    if (data[pos] !== 0xff) return null;
    let marker = data[pos + 1]!;
    // 跳过填充的 0xFF
    while (marker === 0xff && pos + 2 < data.length) {
      pos++;
      marker = data[pos + 1]!;
    }
    pos += 2;
    // SOS(0xDA) / EOI(0xD9)：元数据已经结束了
    if (marker === 0xda || marker === 0xd9) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // 无长度的独立标记
    if (pos + 2 > data.length) return null;
    const len = data.readUInt16BE(pos);
    if (len < 2 || pos + len > data.length) return null;
    if (marker === 0xe1 && len >= 8 && data.toString('latin1', pos + 2, pos + 8) === 'Exif\0\0') {
      const r = makeReader(data, pos + 8);
      if (!r) return null;
      const ifd0Off = r.u32(r.base + 4);
      if (ifd0Off <= 0) return null;
      const ifd0 = readIfd(r, ifd0Off);
      const exifIfdOff = readLong(r, ifd0.get(0x8769));
      const exifIfd = exifIfdOff !== null && exifIfdOff > 0 ? readIfd(r, exifIfdOff) : new Map<number, IfdEntry>();
      const offset = readAscii(r, exifIfd.get(0x9011)) ?? readAscii(r, exifIfd.get(0x9012));
      const candidates = [
        readAscii(r, exifIfd.get(0x9003)),
        readAscii(r, exifIfd.get(0x9004)),
        readAscii(r, ifd0.get(0x0132)),
      ];
      for (const c of candidates) {
        const ts = parseExifDateTime(c, offset);
        if (ts !== null) return ts;
      }
      return null;
    }
    pos += len;
  }
  return null;
}
