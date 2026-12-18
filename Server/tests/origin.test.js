import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const NODE_BIN = process.execPath; // 用当前测试的 node 可执行文件
const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// 验证 Electron file:// 客户端（Origin: null）能连上服务端
test('Origin=null（Electron file:// 客户端）可连接', async () => {
  const srv = spawn(NODE_BIN, ['index.js'], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: '25566', ALLOWED_ORIGINS: 'https://example.com', EL_TEST_MODE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  await new Promise(r => setTimeout(r, 800));
  const tryConnect = (origin) => new Promise(res => {
    const opts = origin !== undefined ? { origin } : {};
    const ws = new WebSocket('ws://127.0.0.1:25566', 'end-legend.v1', opts);
    ws.on('open', () => { ws.close(); res(true); });
    ws.on('error', () => res(false));
    setTimeout(() => { try { ws.close(); } catch {} res(false); }, 1500);
  });
  try {
    assert.equal(await tryConnect('null'), true, 'Origin:null 应被放行（Electron 客户端）');
    assert.equal(await tryConnect('file://'), true, 'Origin:file:// 应被放行');
    assert.equal(await tryConnect(undefined), true, '无 Origin 应被放行');
    assert.equal(await tryConnect('https://evil.com'), false, '恶意 Origin 应被拒绝');
    assert.equal(await tryConnect('https://example.com'), true, '白名单 Origin 应被放行');
  } finally {
    srv.stdin.write('quit\n');
    setTimeout(() => srv.kill(), 300);
  }
});
