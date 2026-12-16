import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../../engine/game_v.js';

export function scenario(seed = 1, seats = 2, populated = true) {
  const g = new GameV({ players: Array.from({ length: seats }, (_, i) => ({ id: `p${i + 1}` })), seed,
    config: { reshuffleThreshold: 0 } });
  g.beginEvents();
  g.start();
  for (const p of g.players) {
    p.crystal = 1000;
    p.hp = 25;
    if (populated) for (let i = 0; i < 3; i++) {
      const s = put(g, 'v_infantry', p);
      s.hp = 40; s.maxHp = 50; s.attack = s.baseAttack = 1;
    }
  }
  return g;
}

export function hand(g, id, p = g.players[0]) {
  const c = makeInstance(id);
  g._index.set(c.instanceId, c);
  p.hand.push(c.instanceId); p.handOrder.push(c.instanceId);
  return c;
}

export function put(g, id, p = g.players[0]) {
  const c = makeInstance(id);
  g._index.set(c.instanceId, c);
  g.enterBattle(p, c, 'summoned');
  return c;
}

export function settle(g, branch = 0) {
  for (let n = 0; n < 60; n++) {
    if (g.over) return;
    if (g.choice) {
      const c = g.choice;
      const t = c.targets?.[0];
      assert.ok(t, '目标选择缺少候选');
      assert.equal(g.confirmPlay(c.playerId, t).ok, true);
    } else if (g.pendingChoices.length) {
      const c = g.pendingChoices[0];
      const count = c.options?.length || c.cards?.length || c.count || 1;
      assert.equal(g.resolveChoice(c.playerId, branch % count).ok, true);
    } else if (g.pending?.type === 'block') {
      g.respondBlock(g.pending.defenderId, false);
    } else return;
  }
  assert.fail('选择流程超过60步，可能未能续演');
}

export function play(g, id, target = null) {
  const c = hand(g, id);
  const r = g.preparePlay('p1', c.instanceId);
  assert.equal(r.ok, true, `${id}: ${r.error}`);
  if (g.choice && target) assert.equal(g.confirmPlay('p1', target).ok, true);
  settle(g);
  return c;
}

export const unit = c => ({ type: 'unit', instanceId: c.instanceId });

export function assertZones(g) {
  const seen=new Set();
  const zones=[g.deck,g.discard,g.removed,...g.players.flatMap(p=>[p.hand.map(id=>g.cardInstance(id)),p.soldiers,p.buildings,Object.values(p.equipment).filter(Boolean)])];
  for(const zone of zones)for(const c of zone){
    assert.ok(c,'区域包含不存在的实例');
    assert.ok(!seen.has(c.instanceId),`${c.defId} 同一实例重复出现在多个区域`);seen.add(c.instanceId);
    for(const k of ['hp','maxHp','attack','armor','durability'])assert.ok(!Number.isNaN(c[k]),`${c.defId}.${k} 为 NaN`);
  }
}
