// 全卡路径审计。此报告只证明所列场景执行情况，不将“不崩溃”冒充语义验证。
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALL_CARDS, getCardDef } from '../engine/game_v.js';
import { scenario, hand, put, settle, unit, assertZones } from '../tests/helpers/card_scenario.js';
import { auditRemainingChecks } from './remaining_card_checks.js';

const rows = [];
for (const card of ALL_CARDS) {
  const d = getCardDef(card.id);
  const row = { id: card.id, name: card.name, text: card.text, runs: 0, blocked: [], errors: [], deferred: [], paths: [] };
  function run(path, seed, branch, fn) {
    row.runs++;
    try { fn(); } catch (e) {
      const result={path,seed,branch,error:e.message};
      if(card.id==='v_iaigiri'&&path==='主动技能'&&e.message==='不是你的单位')row.deferred.push({...result,reason:'2026-12-16用户裁定：居合斩暂且保留现状，法术/装备技能数据矛盾尚未修正。'});
      else row.errors.push(result);
    }
    if (!row.paths.includes(path)) row.paths.push(path);
  }
  for (const seed of [1, 9, 42]) for (const branch of [0, 1, 2, 3]) {
    for (const populated of [false, true]) run(`出牌/${populated ? '有兵' : '空场'}`, seed, branch, () => {
      const g = scenario(seed, branch % 2 ? 4 : 2, populated);
      if (card.type === 'token' || card.cost < 0) {
        put(g, card.id); return;
      }
      const c = hand(g, card.id);
      const r = g.preparePlay('p1', c.instanceId);
      if (!r.ok) { row.blocked.push({ seed, branch, populated, reason: r.error }); return; }
      settle(g, branch);
      for (let turn = 0; turn < 8 && !g.over; turn++) {
        settle(g, branch);
        const end = g.endTurn(g.currentPlayer.id);
        if (!end.ok) throw new Error(end.error);
        settle(g, branch);
      }
      for (const p of g.players) g.viewFor(p.id);
      assertZones(g);
    });
    // 触发器单独执行以暴露死分支异常；这不能证明真实事件已经正确接线。
    for (const trigger of Object.keys(d.triggers || {})) run(`隔离触发/${trigger}`, seed, branch, () => {
      const g = scenario(seed);
      const c = put(g, card.id);
      g.trigger(trigger, c, { player: g.players[0], target: unit(g.players[1].soldiers[1]), damage: 1 });
      settle(g, branch);
    });
    if (d.skill) run('主动技能', seed, branch, () => {
      const g = scenario(seed); const c = put(g, card.id);
      const r = g.useSkill('p1', c.instanceId, unit(g.players[1].soldiers[1]));
      if (!r.ok) throw new Error(r.error);
      settle(g, branch);
    });
    if (['building', 'landmark'].includes(card.type)) run('开启建筑', seed, branch, () => {
      const g = scenario(seed); const c = put(g, card.id);
      const r = g.useBuilding('p1', c.instanceId, unit(g.players[1].soldiers[1]));
      if (!r.ok) throw new Error(r.error);
      settle(g, branch);
    });
    if (['soldier', 'token', 'equipment'].includes(card.type)) run('攻击与受击', seed, branch, () => {
      const g = scenario(seed); const c = put(g, card.id);
      c.canAttackTurn = g.round;
      if (card.type === 'equipment') g.heroAttack('p1', unit(g.players[1].soldiers[1]));
      else g.attack('p1', c.instanceId, unit(g.players[1].soldiers[1]));
      settle(g, branch);
      if (g.ownerOf(c) && !g.over) g.dealDamage({ amount: 3, source: { type: 'spell', playerId: 'p2' }, target: unit(c), tags: {}, fromSpell: true });
      settle(g, branch);
    });
  }
  rows.push(row);
}
const result = { cardCount: rows.length, runs: rows.reduce((n, r) => n + r.runs, 0),
  failedCards: rows.filter(r => r.errors.length).length,
  deferredScenarios: rows.reduce((n,r)=>n+r.deferred.length,0),
  note: '路径测试不等于卡面语义通过。语义回归见 card_semantics.test.js；遗留问题见全卡审计说明.md。',
  remainingChecks:auditRemainingChecks(), rows };
const dest = fileURLToPath(new URL('../../Docs/全卡路径审计.json', import.meta.url));
fs.writeFileSync(dest, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ ...result, rows: rows.filter(r => r.errors.length).map(r => ({ id: r.id, name: r.name, errors: [...new Set(r.errors.map(e => `${e.path}: ${e.error}`))] })) }, null, 2));
if (result.failedCards || result.remainingChecks.some(c=>c.status==='unresolved')) process.exitCode = 1;
