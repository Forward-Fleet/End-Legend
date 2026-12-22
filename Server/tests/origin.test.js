// Origin 准入的回归测试。
// 结论先行：这层不是身份认证（任何脚本不发 Origin 即可绕过），它挡的是"路人网页
// 让每个访客浏览器都来连、从而绕过按 IP 限流"，以及陌生站点直接盗用你的带宽。
// 因此判定规则只有一条必须稳定：桌面端（无 Origin）与移动端（原生壳 localhost 来源）
// 表现一致，都不需要服主登记；域名部署时才由服主把站点自己加进 ALLOWED_ORIGINS。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { parseAllowedOrigins, isOriginAllowed, NATIVE_SHELL_ORIGINS } from '../security/origin.js';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TICK = 25;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// 起一个服务端，并把 ALLOWED_ORIGINS 钉成外部域名，用来证明原生壳不走白名单
async function startServer(port, allowedOrigins) {
  const proc = spawn(process.execPath, ['index.js'], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(port), ALLOWED_ORIGINS: allowedOrigins, EL_TEST_MODE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  proc.stdout.on('data', (d) => { out += d.toString(); });
  proc.stderr.on('data', (d) => { out += d.toString(); });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (out.includes('已启动')) return { proc, raw: () => out };
    await sleep(TICK);
  }
  proc.kill('SIGKILL');
  throw new Error(`服务端未在 15 秒内启动：\n${out.slice(-800)}`);
}

test('Origin：桌面端与原生壳放行，陌生来源拒绝（已配置白名单）', async () => {
  const port = await freePort();
  const { proc } = await startServer(port, 'https://example.com');
  const tryConnect = (origin) => new Promise((resolve) => {
    const opts = origin !== undefined ? { origin } : {};
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, 'end-legend.v1', opts);
    const done = (ok) => { try { ws.terminate(); } catch {} resolve(ok); };
    ws.on('open', () => done(true));
    ws.on('error', () => done(false));
    setTimeout(() => done(false), 2000);
  });
  try {
    assert.equal(await tryConnect('null'), true, 'Origin:null 应被放行（Electron 客户端）');
    assert.equal(await tryConnect('file://'), true, 'Origin:file:// 应被放行');
    assert.equal(await tryConnect(undefined), true, '无 Origin 应被放行');
    assert.equal(await tryConnect('https://evil.com'), false, '陌生 Origin 应被拒绝');
    assert.equal(await tryConnect('https://example.com'), true, '白名单 Origin 应被放行');

    // 配了白名单也必须能连：否则同一份服务端在手机和电脑上行为不一致
    for (const shell of NATIVE_SHELL_ORIGINS) {
      assert.equal(await tryConnect(shell), true, `${shell} 是原生 App 壳来源，应被放行`);
    }
    // 带端口 / 伪装后缀不算原生壳
    assert.equal(await tryConnect('http://localhost:5173'), false, '带端口的本地开发页不属于壳来源');
  } finally {
    proc.kill('SIGKILL');
  }
});

test('Origin：判定规则的纯函数分支', () => {
  const whitelist = ['https://playel.celestivast.com'];
  // 桌面端 / 命令行
  for (const o of [undefined, null, '', 'null', 'file://']) {
    assert.equal(isOriginAllowed(o, whitelist), true, `${o} 应放行`);
  }
  // 原生壳
  for (const o of ['http://localhost', 'https://localhost', 'capacitor://localhost', 'ionic://localhost']) {
    assert.equal(isOriginAllowed(o, whitelist), true, `${o} 应被视为原生客户端`);
  }
  // 陌生浏览器来源
  for (const o of ['https://evil.example.com', 'http://localhost:5173', 'https://playel.celestivast.com.evil.com']) {
    assert.equal(isOriginAllowed(o, whitelist), false, `${o} 应被拒`);
  }
  // 白名单精确匹配（协议不同不算同源）
  assert.equal(isOriginAllowed('https://playel.celestivast.com', whitelist), true);
  assert.equal(isOriginAllowed('http://playel.celestivast.com', whitelist), false);
  // 未配置白名单：只放行本机来源
  for (const o of ['http://localhost:25565', 'http://127.0.0.1:25565', 'http://[::1]:25565']) {
    assert.equal(isOriginAllowed(o, []), true, `${o} 是本机来源，应放行`);
  }
  assert.equal(isOriginAllowed('https://playel.celestivast.com', []), false, '未配置白名单时外部域名应被拒');
  assert.equal(isOriginAllowed('not-a-url', []), false, '解析失败应拒绝而不是抛错');
  // 环境变量解析
  assert.deepEqual(parseAllowedOrigins(''), []);
  assert.deepEqual(parseAllowedOrigins(undefined), []);
  assert.deepEqual(
    parseAllowedOrigins(' https://a.example.com , , https://b.example.com '),
    ['https://a.example.com', 'https://b.example.com'],
  );
});
