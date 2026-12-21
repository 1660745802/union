import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export interface StorageDriver {
  put(key: string, data: Buffer): string;
  read(key: string): Buffer;
  exists(key: string): boolean;
  remove(key: string): void;
}

/** key 必须是服务端生成的相对路径（如 uploads/2026/12/uid.jpg），禁止 .. 与绝对路径。 */
export function safeKeyPath(key: string): string {
  if (!key || path.isAbsolute(key) || key.split(/[\\/]+/).includes('..')) {
    throw new Error('非法存储路径');
  }
  const root = config().dataDir;
  const abs = path.resolve(root, key);
  if (!abs.startsWith(root + path.sep)) throw new Error('非法存储路径');
  return abs;
}

export const localDisk: StorageDriver = {
  put(key, data) {
    const abs = safeKeyPath(key);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
    return key;
  },
  read(key) {
    return fs.readFileSync(safeKeyPath(key));
  },
  exists(key) {
    return fs.existsSync(safeKeyPath(key));
  },
  remove(key) {
    try {
      fs.unlinkSync(safeKeyPath(key));
    } catch {
      /* ignore */
    }
  },
};
