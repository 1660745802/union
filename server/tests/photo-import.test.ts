import { afterEach, describe, expect, it } from 'vitest';
import { makeApp, req, setupAdmin, type TestCtx } from './helpers.js';
import { readExifCapturedAt } from '../src/modules/media/exif.js';

let ctx: TestCtx | null = null;
afterEach(async () => {
  await ctx?.close();
  ctx = null;
});

/** 构造一张带 DateTimeOriginal 的最小 JPEG（足够通过魔数校验与 EXIF 解析） */
function jpegWithDate(dateStr: string): Buffer {
  const ascii = Buffer.from(dateStr + '\0', 'latin1'); // 20 字节
  const tiff = Buffer.alloc(44 + ascii.length);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  // IFD0：1 项，ExifIFD 指针 -> 26
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8769, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);
  // Exif IFD：1 项 DateTimeOriginal (0x9003) -> 44
  tiff.writeUInt16LE(1, 26);
  tiff.writeUInt16LE(0x9003, 28);
  tiff.writeUInt16LE(2, 30);
  tiff.writeUInt32LE(ascii.length, 32);
  tiff.writeUInt32LE(44, 36);
  tiff.writeUInt32LE(0, 40);
  ascii.copy(tiff, 44);

  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, payload, Buffer.from([0xff, 0xd9])]);
}

function multipart(filename: string, data: Buffer) {
  const boundary = '----union' + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/jpeg\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, data, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

describe('EXIF 拍摄时间与旧照片导入', () => {
  it('解析 JPEG EXIF DateTimeOriginal', () => {
    const ts = readExifCapturedAt(jpegWithDate('2023:05:01 10:20:30'));
    expect(ts).not.toBeNull();
    const d = new Date(ts! * 1000);
    // 按本地时区理解（无 OffsetTime 时）
    expect(d.getFullYear()).toBe(2023);
    expect(d.getMonth()).toBe(4);
    expect(d.getDate()).toBe(1);
    expect(d.getHours()).toBe(10);
    expect(d.getMinutes()).toBe(20);
  });

  it('非 JPEG / 畸形数据返回 null', () => {
    expect(readExifCapturedAt(Buffer.from('not an image'))).toBeNull();
    expect(readExifCapturedAt(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00]))).toBeNull();
  });

  it('上传读 EXIF，导入按拍摄日期一天一条，重复提交幂等', async () => {
    ctx = await makeApp();
    const app = ctx.app;
    const token = (await setupAdmin(app)).token;

    async function upload(data: Buffer) {
      const m = multipart('old.jpg', data);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/attachments',
        payload: m.payload,
        headers: { authorization: `Bearer ${token}`, 'content-type': m.contentType },
      });
      expect(res.statusCode).toBe(201);
      return res.json().data as { uid: string; captured_at: number | null };
    }

    const a = await upload(jpegWithDate('2023:05:01 10:20:30'));
    const b = await upload(jpegWithDate('2023:05:01 18:00:00'));
    const c = await upload(jpegWithDate('2023:06:02 08:00:00'));
    // 无 EXIF 的 JPEG：captured_at 为 null，由客户端 captured_at 兜底
    const plain = await upload(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xd9]), Buffer.alloc(16)]));
    expect(a.captured_at).not.toBeNull();
    expect(plain.captured_at).toBeNull();

    const tz = -480; // UTC+8
    const res = await req(app, 'POST', '/api/v1/photos/import', {
      token,
      body: {
        tz_offset_minutes: tz,
        items: [
          { attachment_uid: a.uid },
          { attachment_uid: b.uid },
          { attachment_uid: c.uid },
          { attachment_uid: plain.uid, captured_at: Math.floor(Date.UTC(2022, 0, 15, 4, 0, 0) / 1000) },
        ],
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.days).toBe(3);
    expect(res.body.data.imported).toBe(4);
    expect(res.body.data.entries).toHaveLength(3);
    // 2023-05-01 那一条带两张照片，occurred_at 是当天最早那张
    const may = res.body.data.entries.find((e: { occurred_at: number }) => e.occurred_at === a.captured_at);
    expect(may.attachments).toHaveLength(2);
    expect(may.visibility).toBe('private'); // 未绑定情侣，默认落到私有
    const dates = res.body.data.entries.map((e: { refs: { imported_photos: { date: string } } }) => e.refs.imported_photos.date).sort();
    expect(dates).toEqual(['2022-01-15', '2023-05-01', '2023-06-02']);

    // 重复导入同一批：已归档附件被跳过，不会重复建条目
    const again = await req(app, 'POST', '/api/v1/photos/import', {
      token,
      body: { tz_offset_minutes: tz, items: [{ attachment_uid: a.uid }, { attachment_uid: b.uid }] },
    });
    expect(again.status).toBe(400);
  });
});
