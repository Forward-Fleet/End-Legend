// EndLegend 成就判定 Edge Function
// 接收 match_summary + server_token，校验后按成就定义逐条判定并写库
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-server-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type Summary = {
  winnerId: string | null;
  initialHp: number;
  rounds: number;
  turns: number;
  roomId: string | null;
  players: Array<{
    id: string; name: string; seatIndex: number; hp: number; alive: boolean; won: boolean; uuid: string | null;
    stat: { damageDealt:number; damageTaken:number; cardsPlayed:number; summons:number;
            resonanceUses:Record<string,number>; maxCrystal:number; maxCrystalBox:number; playsThisTurn:number };
  }>;
  events: Array<Record<string, any> & { type: string }>;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const token = req.headers.get('x-server-token') || '';
  // 校验 server_token（查表失败时返回具体错误，便于排查）
  if (!token) return json({ error: 'missing server_token' }, 401);
  const { data: srv, error: srvErr } = await db.from('game_servers').select('*').eq('token', token).eq('active', true).maybeSingle();
  if (srvErr) return json({ error: 'db_error', detail: srvErr.message, code: srvErr.code }, 500);
  if (!srv) return json({ error: 'invalid server_token', hint: '表 public.game_servers 中没有匹配的 active=true 记录；token 长度=' + token.length }, 401);

  let summary: Summary;
  try { summary = await req.json(); } catch { return json({ error: 'invalid json' }, 400); }
  if (!summary?.players || !Array.isArray(summary.events)) return json({ error: 'invalid summary' }, 400);
  // 只接受在线模式（正版认证）的对局摘要；离线摘要一律拒绝
  if (!summary.online) return json({ error: 'offline matches are not eligible for achievements' }, 403);

  const unlocked: string[] = [];
  for (const p of summary.players) {
    if (!p.uuid) continue; // 只有在线模式（有官方 UUID）的玩家才上报成就
    for (const id of await evaluate(p, summary, srv)) {
      const { error } = await db.from('achievement_events').upsert(
        { user_id: p.uuid, achievement_id: id, match_summary: summary },
        { onConflict: 'user_id,achievement_id', ignoreDuplicates: true }
      );
      if (!error) unlocked.push(`${p.uuid}:${id}`);
    }
  }
  // 房间对局计数（服务器蛀虫）
  if (summary.roomId) {
    try {
      const { error } = await db.rpc('increment_room_matches', { p_room_key: `${srv.name}:${summary.roomId}` });
      if (error) console.warn('room count failed:', error.message);
    } catch (e) { console.warn('room count error:', String(e)); }
  }
  return json({ ok: true, unlocked });
});

async function evaluate(p: Summary['players'][number], s: Summary, srv: any): Promise<string[]> {
  const out: string[] = [];
  const ev = s.events;
  const mine = (e: any, idKey = 'sourcePlayerId') => e[idKey] === p.id;
  const has = (t: string) => ev.filter(e => e.type === t);

  // 首次造成伤害：优先看 damage 事件；事件流若因断线/离开被清空，用累计统计兜底
  if (has('damage').some(e => mine(e)) || (p.stat?.damageDealt || 0) > 0) out.push('first_blood');
  if (has('damage').some(e => mine(e) && e.trueDamage && e.amount > 10)) out.push('divine_punishment');
  if (has('shieldBreak').some(e => mine(e) && e.targetFinalHp <= 0)) out.push('flash_step');
  if (has('immuneBypass').some(e => mine(e))) out.push('no_such_thing');
  if (has('counter').filter(e => mine(e, 'from') || true).length >= 10) out.push('vengeance');
  if (p.seatIndex > 0 && s.rounds <= 2 && p.stat.cardsPlayed >= 2) out.push('late_comer');
  if (p.stat.maxCrystal >= 10) out.push('vault_full');
  if (p.stat.maxCrystalBox > 15) out.push('rich_spend');
  if (p.stat.playsThisTurn >= 5) out.push('five_strikes');
  if (Object.values(p.stat.resonanceUses).some(n => n >= 2)) out.push('one_more');
  if (has('choiceResolved').some(e => e.playerId === p.id && e.kind === 'bottomPick') &&
      has('play').some(e => mine(e))) out.push('learn_by_do');
  if (has('undyingKill').some(e => mine(e))) out.push('i_refuse');
  if (has('secretReveal').some(e => e.playerId === p.id && (e.countered || e.reason === 'heroAttacked'))) out.push('forecast');
  if (has('rewind').some(e => e.playerId === p.id)) out.push('time_rewind');
  if (p.won) {
    out.push('game_winner');
    if (p.hp >= s.initialHp) out.push('untouched');
    if (s.players.length >= 4) out.push('four_kings');
  }
  if (s.rounds <= 1 && s.players.length >= 2) out.push('first_room');
  if (s.roomId && has('Chat').some(e => e.from === p.id)) out.push('spectator_chat');
  if (has('emptyCitySurvive').some(e => e.playerId === p.id)) out.push('empty_city');
  if (Object.values(p.stat.resonanceUses).some(n => n >= 3)) out.push('classic');
  if (p.stat.maxCrystalBox > 15 && !p.won) out.push('greedy_end');
  if (has('kill').some(e => mine(e) && (e.overkill > 10 || e.method === 'instantKill' || e.method === 'removeFromGame'))) out.push('polite');
  if (has('play').some(e => mine(e)) && srv && srv.name) out.push('just_visiting');
  return [...new Set(out)];
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
