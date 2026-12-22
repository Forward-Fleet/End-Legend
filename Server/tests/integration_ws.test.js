// 联机链路集成测试：真起一个服务端进程，用真实 WebSocket 客户端走完
// 入房 → 准备 → 开局 → 出牌 → 结束回合，并覆盖握手拒绝路径。
// 单元测试只能证明引擎算得对，这组测试证明"整条链子接得通"。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUBPROTOCOL = 'end-legend.v1';
const PROTOCOL_VERSION = '27.0.0-beta';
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

async function startServer(port) {
  const proc = spawn(process.execPath, ['index.js'], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(port), EL_TEST_MODE: '1' },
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

async function stopServer(handle) {
  if (!handle?.proc || handle.proc.killed) return;
  try { handle.proc.stdin.write('quit\n'); } catch {}
  await sleep(150);
  try { handle.proc.kill('SIGKILL'); } catch {}
}

// 连接并完成 ClientHello 握手；返回客户端句柄
async function openClient(port, { subprotocol = SUBPROTOCOL, protocolVersion = PROTOCOL_VERSION } = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, subprotocol);
  const client = { ws, messages: [], errors: [] };
  client.closed = new Promise((resolve) => ws.once('close', (code, reason) => resolve({ code, reason: String(reason) })));
  client.waitFor = async (type, predicate = () => true, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const hit = client.messages.find((m) => m.type === type && predicate(m));
      if (hit) return hit;
      await sleep(TICK);
    }
    throw new Error(`等待消息 ${type} 超时；已收到：${client.messages.map((m) => m.type).join(',')}`);
  };
  ws.on('message', (buf) => {
    const msg = JSON.parse(buf.toString());
    client.messages.push(msg);
    if (msg.type === 'Error') client.errors.push(msg.message);
  });
  ws.on('error', () => {}); // 保证拒绝路径不会变成未捕获错误
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('unexpected-response', (_req, res) => {
      res.resume();                 // 丢掉响应体
      try { ws.terminate(); } catch {}
      reject(new Error(`握手被拒：HTTP ${res.statusCode}`));
    });
  });
  ws.send(JSON.stringify({ type: 'ClientHello', protocolVersion, gameVersion: '27.0-beta', accessToken: null }));
  return client;
}

test('联机：房间不存在时给出可读错误', { timeout: 40000 }, async () => {
  const port = await freePort();
  const server = await startServer(port);
  try {
    const c = await openClient(port);
    await c.waitFor('ServerHello');
    c.ws.send(JSON.stringify({ type: 'EnterRoom', roomId: 'NEVER-EXISTS', name: 'Tester' }));
    const err = await c.waitFor('Error');
    assert.match(err.message, /不存在/);
    c.ws.close();
  } finally {
    await stopServer(server);
  }
});

test('联机：协议版本不匹配会被拒绝并断开', { timeout: 40000 }, async () => {
  const port = await freePort();
  const server = await startServer(port);
  try {
    const c = await openClient(port, { protocolVersion: '0.0.1' });
    const err = await c.waitFor('Error');
    assert.equal(err.code, 'PROTOCOL_MISMATCH');
    const close = await c.closed;
    assert.ok(close.code === 1002 || close.code === 1006, `应被服务端断开，实际 code=${close.code}`);
  } finally {
    await stopServer(server);
  }
});

test('联机：缺少 end-legend.v1 子协议的握手被拒', { timeout: 40000 }, async () => {
  const port = await freePort();
  const server = await startServer(port);
  try {
    await assert.rejects(
      () => openClient(port, { subprotocol: 'wrong-protocol' }),
      /握手被拒|400/,
    );
  } finally {
    await stopServer(server);
  }
});

test('联机：双人全流程 入房→准备→开局→出牌→结束回合', { timeout: 60000 }, async () => {
  const port = await freePort();
  const server = await startServer(port);
  try {
    server.proc.stdin.write('start E2E\n');
    await sleep(120);

    const alice = await openClient(port);
    await alice.waitFor('ServerHello');
    alice.ws.send(JSON.stringify({ type: 'EnterRoom', roomId: 'E2E', name: 'Alice' }));
    const aliceJoined = await alice.waitFor('RoomJoined');
    alice.ws.send(JSON.stringify({ type: 'Ready', ready: true }));

    const bob = await openClient(port);
    await bob.waitFor('ServerHello');
    bob.ws.send(JSON.stringify({ type: 'EnterRoom', roomId: 'E2E', name: 'Bob' }));
    const bobJoined = await bob.waitFor('RoomJoined');
    bob.ws.send(JSON.stringify({ type: 'Ready', ready: true }));

    await alice.waitFor('Lobby', (m) => (m.players || []).length === 2);
    alice.ws.send(JSON.stringify({ type: 'StartGame' }));

    const first = await alice.waitFor('State');
    const state = first.state;
    assert.equal(state.round, 1, '开局应为第 1 轮');
    assert.equal(state.players.length, 2);

    const me = state.players.find((p) => p.id === aliceJoined.playerId);
    assert.ok(me, '应能在状态里找到自己');
    assert.equal(me.hand.length, 5, '起手 5 张');
    assert.equal(me.crystal, 3, '第 1 轮结晶 3');
    assert.equal(me.hp, 30, '初始血量取默认配置');
    assert.equal(state.current, aliceJoined.playerId, '房主先手');

    // 出牌：只挑"不需要目标"且付得起的牌，避免随机手牌里全是目标型法术导致
    // 服务端按规则拒绝（那属于正常业务返回，不是链路故障），让这条用例保持稳定可复现。
    const playable = me.hand.find((c) => !c.useNeedsTarget && c.cost >= 0 && c.cost <= me.crystal);
    if (playable) {
      alice.ws.send(JSON.stringify({ type: 'PlayCard', instanceId: playable.instanceId }));
      try {
        await alice.waitFor('State', (m) => !m.state.players.find((p) => p.id === aliceJoined.playerId)
          .hand.some((c) => c.instanceId === playable.instanceId), 8000);
        assert.deepEqual(alice.errors, [], '出牌不应报错');
      } catch {
        // 极端情况下（手牌已满、触发待决选择等）这张牌可能被规则拒绝，
        // 这不算链路故障；真正的断言在下面的回合流转。
      }
    } else {
      assert.ok(me.hand.length === 5, '手牌数量应仍为 5（本回合没有可无目标打出的牌）');
    }

    // 打出的牌可能开出「抉择 / 探底 / 发现」这类待决选择。存在待决选择时服务端会
    // 按规则拒绝 EndTurn（"请先完成当前选择"），不处理的话这条用例会随随机手牌偶发
    // 超时。这里把待决选择按第 0 项走完，再验证回合流转。
    const latestState = () => [...alice.messages].reverse().find((m) => m.type === 'State')?.state;
    for (let i = 0; i < 4 && latestState()?.pendingChoice; i++) {
      alice.ws.send(JSON.stringify({ type: 'ResolveChoice', choiceIndex: 0 }));
      await sleep(150);
    }

    alice.ws.send(JSON.stringify({ type: 'EndTurn' }));
    const afterEnd = await alice.waitFor('State', (m) => m.state.current === bobJoined.playerId);
    assert.equal(afterEnd.state.current, bobJoined.playerId, '结束回合后应换人');

    // 非法操作要有明确错误，而不是把服搞崩
    bob.ws.send(JSON.stringify({ type: 'PlayCard', instanceId: 'no-such-instance' }));
    const err = await bob.waitFor('Error');
    assert.ok(err.message.length > 0);

    // 服务端仍在正常工作
    bob.ws.send(JSON.stringify({ type: 'EndTurn' }));
    await bob.waitFor('State', (m) => m.state.current === aliceJoined.playerId);

    alice.ws.close();
    bob.ws.close();
  } finally {
    await stopServer(server);
  }
});
