// 把桌面客户端页面同步进 Capacitor 的 www/（单一来源：Costumer/public）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, '..', 'Costumer', 'public');
const dst = path.join(root, 'www');
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });
for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dst, f));
console.log('www synced from Costumer/public:', fs.readdirSync(dst).join(', '));
