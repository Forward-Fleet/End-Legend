import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import GameV, { DEFAULT_CONFIG, ALL_CARDS } from './engine/game_v.js';
const CARDS = ALL_CARDS;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROTOCOL_VERSION = '27.0.0-beta';
const GAME_VERSION = '27.0-beta';
const WS_SUBPROTOCOL = 'end-legend.v1';
const PUBLIC_DIR = path.join(__dirname, '..', 'Costumer', 'public');

// 允许的 Origin（逗号分隔，环境变量覆盖）。默认只允许本机与无 Origin（桌面客户端）
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map(s => s.trim()).filter(Boolean);

// ---------- 运行时配置（环境变量给初值，终端命令可热修改） ----------
const config = { ...DEFAULT_CONFIG };
if (process.env.INITIAL_HP) config.initialHp = Number(process.env.INITIAL_HP);
if (process.env.PORT) config.port = Number(process.env.PORT);
const PORT = Number(process.env.PORT || 25565);

const rooms = new Map();
function getRoom(id) { return rooms.get(String(id)); }
function createRoom(id) {
  id = String(id);
  if (rooms.has(id)) return { room: rooms.get(id), created: false };
  const room = { id, players: new Map(), game: null, started: false, config: { ...config } };
  rooms.set(id, room);
  return { room, created: true };
}

function send(ws, obj) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}

function roomPlayerList(room) {
  return [...room.players.entries()].map(([id, m]) => ({ id, name: m.name, spectator: m.spectator, ready: !!m.ready }));
}

function broadcastLobby(room) {
  for (const [, m] of room.players) send(m.ws, { type: 'Lobby', roomId: room.id, players: roomPlayerList(room), started: room.started });
}

// 房间内聊天广播（玩家与观战者都收得到）
function broadcastChat(room, name, text, playerId) {
  for (const [id, member] of room.players) {
    send(member.ws, { type: 'Chat', from: playerId, name, text, self: id === playerId });
  }
}

function broadcastRoom(room) {
  if (!room.game) return broadcastLobby(room);
  for (const [playerId, member] of room.players) {
    if (member.spectator || !room.game.players.find(p => p.id === playerId)) {
      send(member.ws, { type: 'State', state: room.game.viewFor(playerId, true) });
    } else {
      send(member.ws, { type: 'State', state: room.game.viewFor(playerId, false) });
    }
  }
}

// ---------- HTTP 服务器 ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const json = (obj, code = 200) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

  if (url.pathname === '/health') {
    // 诊断用：列出每个房间的成员（不含连接凭证）
    const detail = [...rooms.values()].map(r => ({
      id: r.id,
      started: r.started,
      players: [...r.players.entries()].map(([id, m]) => ({ id, name: m.name, spectator: m.spectator, ready: !!m.ready })),
    }));
    return json({ ok: true, rooms: rooms.size, config, detail });
  }

  // 静态文件
  let filePath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
  const full = path.join(PUBLIC_DIR, filePath);
  if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end(); return; }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(full);
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------- 连接防护 ----------
// 1) 子协议协商：客户端必须声明 end-legend.v1，否则拒绝握手
// 2) Origin 校验：浏览器来源必须在白名单内；桌面客户端无 Origin 放行
// 3) 简单的连接频率限制：同一 IP 每分钟最多 N 次新建连接
const CONN_RATE_LIMIT = Number(process.env.CONN_RATE_LIMIT || 30);
const connLog = new Map(); // ip -> [timestamps]

function checkOrigin(req) {
  const origin = req.headers.origin;
  // 桌面客户端（Electron file://）无 Origin 或发 "null"，命令行工具也无 Origin
  if (!origin || origin === 'null' || origin === 'file://') return true;
  if (ALLOWED_ORIGINS.length === 0) {
    // 未配置白名单时，只允许与本机同源（localhost/127.0.0.1）
    try {
      const u = new URL(origin);
      return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    } catch { return false; }
  }
  return ALLOWED_ORIGINS.includes(origin);
}

function checkRate(ip) {
  const now = Date.now();
  const win = 60_000;
  const arr = (connLog.get(ip) || []).filter(t => now - t < win);
  if (arr.length >= CONN_RATE_LIMIT) { connLog.set(ip, arr); return false; }
  arr.push(now);
  connLog.set(ip, arr);
  return true;
}

const wss = new WebSocketServer({
  server,
  // 声明支持的子协议；客户端需在 Sec-WebSocket-Protocol 中带上它
  handleProtocols: (protocols) => {
    for (const p of protocols) if (p === WS_SUBPROTOCOL) return p;
    return false; // 声明了但不匹配 → 拒绝
  },
  verifyClient: (info, done) => {
    const ip = info.req.socket.remoteAddress || 'unknown';
    if (!checkRate(ip)) return done(false, 429, 'Too Many Requests');
    if (!checkOrigin(info.req)) return done(false, 403, 'Forbidden Origin');
    // 强制要求携带子协议（防止未声明协议的裸连接）
    const sp = info.req.headers['sec-websocket-protocol'] || '';
    if (!sp.split(',').map(s => s.trim()).includes(WS_SUBPROTOCOL)) {
      return done(false, 400, 'Missing required subprotocol');
    }
    done(true);
  },
});

wss.on('connection', (ws) => {
  let hello = false;
  let room = null;
  let playerId = null;
  let spectator = false;
  let left = false;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'Error', message: '无效 JSON' }); }

    if (!hello) {
      if (msg.type !== 'ClientHello') return send(ws, { type: 'Error', message: '需要先发送 ClientHello' });
      // 协议版本强校验：不匹配直接拒绝并断开
      if (msg.protocolVersion !== PROTOCOL_VERSION) {
        send(ws, {
          type: 'Error',
          code: 'PROTOCOL_MISMATCH',
          message: `协议版本不兼容：服务端 ${PROTOCOL_VERSION}，客户端 ${msg.protocolVersion || '(未提供)'}。请更新客户端或服务端。`,
        });
        try { ws.close(1002, 'protocol mismatch'); } catch {}
        return;
      }
      hello = true;
      return send(ws, {
        type: 'ServerHello', protocolVersion: PROTOCOL_VERSION, gameVersion: GAME_VERSION,
        brewData: CARDS, initialHp: config.initialHp, config: { ...config },
      });
    }

    if (msg.type === 'EnterRoom') {
      room = getRoom(String(msg.roomId || '1'));
      const peer = ws._socket?.remoteAddress || 'unknown';
      const joinName = String(msg.name || (msg.spectator ? '观战者' : '玩家')).slice(0, 24);
      console.log(`[入房] 名字=${joinName} 房间=${msg.roomId || '1'} 来源=${peer} 结果=${room ? '成功' : '房间不存在'}`);
      if (!room) return send(ws, { type: 'Error', message: `房间 ${msg.roomId || '1'} 不存在，请让服主先用 start 命令创建` });
      // 断线重连：同名且处于宽限期内的席位直接接管
      const resume = [...room.players.entries()].find(([id, m]) => m.disconnectedAt && m.name === joinName);
      if (resume) {
        playerId = resume[0]; spectator = resume[1].spectator;
        ws._playerName = resume[1].name;
        resume[1].ws = ws; resume[1].disconnectedAt = null;
        clearTimeout(resume[1].disconnectTimer); left = false;
        console.log(`[重连] ${joinName} 已恢复席位（房间 ${room.id}）`);
        send(ws, { type: 'RoomJoined', roomId: room.id, playerId, spectator, players: roomPlayerList(room), started: room.started, resumed: true });
        if (room.started && room.game) send(ws, { type: 'State', state: room.game.viewFor(playerId, spectator) });
        else broadcastLobby(room);
        return;
      }
      if (room.players.size >= 4 && !room.started) return send(ws, { type: 'Error', message: '房间已满（最多4人）' });
      const isSpec = room.started || !!msg.spectator;
      spectator = isSpec;
      playerId = `${isSpec ? 'spec_' : 'p'}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      ws._playerName = joinName;   // 缓存名字到连接：close 时房间表可能已清空，仍能正确回显
      room.players.set(playerId, { ws, name: joinName, spectator: isSpec, ready: false });
      send(ws, { type: 'RoomJoined', roomId: room.id, playerId, spectator: isSpec, players: roomPlayerList(room), started: room.started });
      if (room.started && room.game) send(ws, { type: 'State', state: room.game.viewFor(playerId, true) });
      else broadcastLobby(room);
      return;
    }

    if (!room || !playerId) return send(ws, { type: 'Error', message: '请先进入房间' });

    if (msg.type === 'Chat') {
      const me = room.players.get(playerId);
      const text = String(msg.text || '').slice(0, 300).trim();
      if (text && me) broadcastChat(room, me.name, text, playerId);
      return;
    }

    if (msg.type === 'Ready') {
      if (spectator) return send(ws, { type: 'Error', message: '观战者无需准备' });
      const me = room.players.get(playerId);
      if (me) me.ready = !!msg.ready;
      console.log(`[准备] ${me?.name || playerId} ${msg.ready ? '已准备' : '取消准备'}（房间 ${room.id}）`);
      broadcastLobby(room);
      return;
    }

    if (msg.type === 'StartGame') {
      if (spectator) return send(ws, { type: 'Error', message: '观战者不能开始游戏' });
      if (room.started) return send(ws, { type: 'Error', message: '对局已经开始' });
      const members = [...room.players.entries()].filter(([, m]) => !m.spectator);
      if (members.length < 2) return send(ws, { type: 'Error', message: '至少需要2名玩家' });
      if (!members.every(([, m]) => m.ready)) return send(ws, { type: 'Error', message: '需要所有玩家准备后才能开始' });
      console.log(`[开局] 房间 ${room.id} 开始对局，玩家：${members.map(([, m]) => m.name).join('、')}`);
      room.game = new GameV({ config: room.config, players: members.map(([id, m]) => ({ id, name: m.name })) });
      // 关键事件回显到终端（玩家出局 / 对局结束）
      room.game.onEvent = (type, data) => {
        if (type === 'playerOut') console.log(`[出局] ${data.name} 已出局（房间 ${room.id}）`);
        else if (type === 'gameOver') {
          const wid = data.winnerId;
          const wname = room.game?.players.find(x => x.id === wid)?.name || (wid ? wid : '无');
          console.log(`[对局结束] 房间 ${room.id} 获胜者：${wname}${wid ? '' : '（平局/无人存活）'}`);
        }
      };
      room.game.beginEvents();
      room.game.start();
      room.started = true;
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'Leave') return handleLeave(true);

    if (!room.game) return send(ws, { type: 'Error', message: '游戏尚未开始' });

    room.game.beginEvents();
    let result;
    switch (msg.type) {
      case 'PreparePlay': result = room.game.preparePlay(playerId, msg.instanceId); break;
      case 'ConfirmPlay': result = room.game.confirmPlay(playerId, msg.target || null, msg.choice ?? null); break;
      case 'CancelPlay': result = room.game.cancelPlay(playerId); break;
      case 'PlayCard': result = room.game.playCard(playerId, msg.instanceId, msg.target || null, msg.choice ?? null); break;
      case 'Attack': result = room.game.attack(playerId, msg.attackerId, msg.target); break;
      case 'HeroAttack': result = room.game.heroAttack(playerId, msg.target); break;
      case 'Rewind': result = room.game.rewindUnit(playerId, msg.instanceId); break;
      case 'ParticleBlade': result = room.game.particleBlade(playerId, msg.instanceId, msg.target); break;
      case 'UseBuilding': result = room.game.useBuilding(playerId, msg.instanceId, msg.target || null); break;
      case 'UseSkill': result = room.game.useSkill(playerId, msg.instanceId, msg.target || null); break;
      case 'Block': room.game.resolveBlock(!!msg.accept); result = { ok: true }; break;
      case 'ResolveChoice': result = room.game.resolveChoice(playerId, msg.choiceIndex); break;
      case 'EndTurn': result = room.game.endTurn(playerId); break;
      case 'DeathChoice': result = { ok: true, message: '当前版本自动处理死亡选择' }; break;
      case 'ConfirmVictory': {
        const m = room.players.get(playerId);
        if (m) m.victoryConfirmed = true;
        // 所有仍在房内的玩家（含观战）都确认后回大厅
        const all = [...room.players.values()].filter(x => !x.spectator);
        if (all.length > 0 && all.every(x => x.victoryConfirmed)) {
          room.game = null; room.started = false;
          for (const mm of room.players.values()) { mm.ready = false; mm.victoryConfirmed = false; }
          broadcastLobby(room);
        } else broadcastRoom(room);
        return;
      }
      default: return send(ws, { type: 'Error', message: `未知消息: ${msg.type}` });
    }
    if (result && result.error) send(ws, { type: 'Error', message: result.error });
    broadcastRoom(room);
  });

  function handleLeave(explicit = false) {
    if (left) return;
    left = true;
    if (!room || !playerId) return;
    const me = room.players.get(playerId);

    if (!explicit && room.game && me && !me.spectator) {
      // 断线（关标签页）：保留席位 30 秒，同名重连可恢复；超时才判出局
      me.disconnectedAt = Date.now();
      console.log(`[断线宽限] ${me.name} 席位保留 30 秒（房间 ${room.id}）`);
      me.disconnectTimer = setTimeout(() => {
        if (!room.players.has(playerId)) return;
        if (me.disconnectedAt && room.game) {
          room.game.beginEvents();
          room.game.playerLeave(playerId);
          room.players.delete(playerId);
          broadcastRoom(room);
          console.log(`[断线超时] ${me.name} 已出局（房间 ${room.id}）`);
        }
      }, 30000);
      broadcastRoom(room);
      return;
    }

    // 主动离开 / 非对局中：立即离开
    send(ws, { type: 'Left' });
    if (me?.disconnectTimer) clearTimeout(me.disconnectTimer);
    if (room.game && me && !me.spectator) {
      room.game.beginEvents();
      room.game.playerLeave(playerId);
      console.log(`[离开] ${me.name} 主动离开对局（房间 ${room.id}）`);
    }
    room.players.delete(playerId);
    if (room.game) broadcastRoom(room); else broadcastLobby(room);
  }

  ws.on('close', () => {
    if (playerId && room) {
      const m = room.players.get(playerId);
      const name = ws._playerName || m?.name || '未知玩家';
      console.log(`[离房] ${name} (${playerId}) 断开（房间 ${room.id}）`);
    }
    handleLeave();
  });
});

// 格挡响应超时
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const g = room.game;
    if (!g?.pending || g.pending.type !== 'block') continue;
    const window = room.config.blockWindowMs || 10_000;
    if (!g.pending.deadline) g.pending.deadline = now + window;
    if (now >= g.pending.deadline) { g.resolveBlock(false); broadcastRoom(room); }
  }
}, 500);

// ---------- 服主终端控制台（只有能接触开服终端的人可用，杜绝网络越权） ----------
function startRoom(roomId) {
  const { room, created } = createRoom(roomId);
  if (!created) { console.log(`[控制台] 房间 ${roomId} 已存在。`); return; }
  console.log(`[控制台] 房间 ${roomId} 已创建。玩家现在可以进入。`);
}

function stopRoom(roomId) {
  const room = rooms.get(String(roomId));
  if (!room) { console.log(`[控制台] 房间 ${roomId} 不存在。`); return; }
  if (!room.started) { console.log(`[控制台] 房间 ${roomId} 当前没有进行中的对局。`); return; }
  room.game = null; room.started = false;
  for (const m of room.players.values()) m.ready = false;
  broadcastLobby(room);
  console.log(`[控制台] 房间 ${roomId} 的对局已终止，所有玩家已回到大厅。`);
}

function closeRoom(roomId) {
  const room = rooms.get(String(roomId));
  if (!room) { console.log(`[控制台] 房间 ${roomId} 不存在。`); return; }
  const ids = [...room.players.keys()];
  // 通知所有房内玩家：房间被服主关闭，回到连接页
  for (const [id, m] of room.players) {
    if (m.disconnectTimer) clearTimeout(m.disconnectTimer);
    send(m.ws, { type: 'RoomClosed', roomId: room.id, reason: '房间已被服主关闭' });
  }
  rooms.delete(String(roomId));
  console.log(`[控制台] 房间 ${roomId} 已关闭（${ids.length} 名玩家已收到通知）。`);
}

function setConfig(key, raw) {
  const v = Number(raw);
  if (!(key in DEFAULT_CONFIG) || !Number.isFinite(v) || v <= 0) {
    console.log(`[控制台] 无效设置。可设置项：${Object.keys(DEFAULT_CONFIG).join(', ')}`);
    return;
  }
  config[key] = v;
  console.log(`[控制台] ${key} = ${v}（新开的房间/对局生效，进行中的对局不受影响）`);
}

function printConsoleHelp() {
  console.log('\n=== 服主控制台命令 ===');
  console.log('  help                     显示本帮助');
  console.log('  rooms                    列出所有房间及状态');
  console.log('  config                   查看当前默认配置');
  console.log('  set <项> <值>            修改默认配置，如 set initialHp 40');
  console.log('  start <房间号>           创建房间，如 start 1');
  console.log('  stop <房间号>            终止指定房间的对局（不关服务器）');
  console.log('  stopall                  终止所有房间的对局');
  console.log('  close <房间号>           关闭房间并踢出所有玩家，如 close 1');
  console.log('  quit                     关闭服务器');
  console.log(`  可设置项: ${Object.keys(DEFAULT_CONFIG).join(', ')}`);
  console.log('===========================\n');
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  for (const line of String(chunk).split(/\r?\n/)) {
    const cmd = line.trim();
    if (!cmd) continue;
    const [op, a, b] = cmd.split(/\s+/);
    switch (op.toLowerCase()) {
      case 'help': printConsoleHelp(); break;
      case 'rooms':
        console.log('房间列表：');
        for (const r of rooms.values()) console.log(`  #${r.id}: ${r.started ? '对局中' : '大厅'}，${r.players.size}人`);
        break;
      case 'config': console.log('当前默认配置：', config); break;
      case 'set': setConfig(a, b); break;
      case 'start': startRoom(a); break;
      case 'stop': stopRoom(a); break;
      case 'stopall': for (const r of rooms.values()) stopRoom(r.id); break;
      case 'close': closeRoom(a); break;
      case 'quit': console.log('服务器关闭中...'); server.close(() => process.exit(0)); break;
      default: console.log(`[控制台] 未知命令: ${op}（输入 help 查看命令）`);
    }
  }
});

function lanAddresses() {
  const out = [];
  for (const [name, ifaces] of Object.entries(os.networkInterfaces())) {
    for (const i of ifaces || []) {
      if (i.family === 'IPv4' && !i.internal) out.push({ name, address: i.address });
    }
  }
  return out;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════╗');
  console.log('║   终末传说 Online 27.0 Beta 已启动          ║');
  console.log('╚══════════════════════════════════════════════╝');
  console.log(`  本机地址： localhost:${PORT}`);
  const addrs = lanAddresses();
  if (addrs.length) {
    console.log('  局域网地址（让朋友填这个）：');
    for (const a of addrs) console.log(`    ${a.address}:${PORT}   [${a.name}]`);
  } else {
    console.log('  （未检测到局域网 IPv4 地址）');
  }
  console.log(`  协议版本：${PROTOCOL_VERSION}，初始HP：${config.initialHp}`);
  printConsoleHelp();
});
