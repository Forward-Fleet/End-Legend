// 本地私有配置（不提交 git）：token / 上报开关 / 白名单 / 黑名单
// 文件不存在时自动创建，字段缺失时给默认值 —— 别人 clone 后无需手动建文件
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, 'local-data.json');

const DEFAULT_DATA = {
  achievement: { enabled: false, online: false, whitelist: false, serverToken: '', endpoint: '' },
  whitelist: { names: [], uuids: [] },
  blacklist: { entries: [] }, // [{ name, uuid }]
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function load() {
  const data = clone(DEFAULT_DATA);
  // 测试模式：完全隔离本地私有配置（避免服主本机 online/token 污染集成测试）
  if (process.env.EL_TEST_MODE === '1') return data;
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (raw.achievement) {
        Object.assign(data.achievement, {
          enabled: typeof raw.achievement.enabled === 'boolean' ? raw.achievement.enabled : data.achievement.enabled,
          serverToken: typeof raw.achievement.serverToken === 'string' ? raw.achievement.serverToken : '',
          endpoint: typeof raw.achievement.endpoint === 'string' ? raw.achievement.endpoint : '',
          online: typeof raw.achievement.online === 'boolean' ? raw.achievement.online : data.achievement.online,
          whitelist: typeof raw.achievement.whitelist === 'boolean' ? raw.achievement.whitelist : data.achievement.whitelist,
        });
      }
      if (raw.whitelist) {
        data.whitelist.names = Array.isArray(raw.whitelist.names) ? raw.whitelist.names : [];
        data.whitelist.uuids = Array.isArray(raw.whitelist.uuids) ? raw.whitelist.uuids : [];
      }
      if (raw.blacklist) {
        let entries = Array.isArray(raw.blacklist.entries) ? raw.blacklist.entries : [];
        // 兼容旧 { names, uuids } 格式
        if (!entries.length && (raw.blacklist.names?.length || raw.blacklist.uuids?.length)) {
          entries = [];
          for (const n of raw.blacklist.names || []) entries.push({ name: n, uuid: null });
          for (const u of raw.blacklist.uuids || []) {
            const hit = entries.find(e => e.uuid === u);
            if (hit) hit.uuid = u; else entries.push({ name: null, uuid: u });
          }
        }
        data.blacklist.entries = entries;
      }
      // 迁移旧 whitelist.json（若存在且新文件尚无名单）
      const old = path.join(__dirname, 'whitelist.json');
      if (fs.existsSync(old) && !data.whitelist.names.length && !data.whitelist.uuids.length && !data.blacklist.entries.length) {
        try {
          const w = JSON.parse(fs.readFileSync(old, 'utf8'));
          data.whitelist.names = Array.isArray(w.names) ? w.names : [];
          data.whitelist.uuids = Array.isArray(w.uuids) ? w.uuids : [];
          let entries = Array.isArray(w.blacklist?.entries) ? w.blacklist.entries : [];
          if (!entries.length && w.blacklist) {
            entries = [];
            for (const n of w.blacklist.names || []) entries.push({ name: n, uuid: null });
            for (const u of w.blacklist.uuids || []) {
              const hit = entries.find(e => e.uuid === u);
              if (hit) hit.uuid = u; else entries.push({ name: null, uuid: u });
            }
          }
          data.blacklist.entries = entries;
        } catch (e) { /* 忽略旧文件损坏 */ }
      }
    } else {
      // 文件不存在：自动创建（保证别人没有文件时命令也能用）
      save(data);
    }
  } catch (e) {
    console.log('[本地配置] 读取失败：', e.message);
  }
  return data;
}

function save(data) {
  if (process.env.EL_TEST_MODE === '1') return true;
  try {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, DATA_FILE); // 原子写入，避免半截文件
    return true;
  } catch (e) { console.log('[本地配置] 写入失败：', e.message); return false; }
}

export { DATA_FILE, load, save, clone, DEFAULT_DATA };
