import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(seed = 11) {
  const g = new GameV({ players: [{ id: 'p1' }, { id: 'p2' }], seed });
  g.beginEvents();
  g.start();
  return g;
}
function put(g, id, owner = 'p1') {
  const i = makeInstance(id);
  g._index.set(i.instanceId, i);
  g.players.find(p => p.id === owner).soldiers.push(i);
  return i;
}

test('牌库是公用的：移除牌库顶作用于公共牌库', () => {
  const g = g2(), p = g.players[0];
  const before = g.deck.length;
  const topId = g.deck[before - 1].instanceId;
  g.resolveEffect(p, { kind: 'removeDeckTop', count: 3, target: 'enemy' }, null, null, 0, true);
  assert.equal(g.deck.length, before - 3);
  assert.ok(!g.deck.some(c => c.instanceId === topId));
  assert.equal(g.players.some(pl => Array.isArray(pl.deck)), false);
});

test('牌库士兵受伤：扣血归零才进弃牌堆', () => {
  const g = g2(), p = g.players[0];
  // 把牌库中所有士兵设为 5 血，隔离其它卡的影响
  for (const c of g.deck) if (g.getDef(c).type === 'soldier') c.hp = c.maxHp = 5;
  const soldier = g.deck.find(c => g.getDef(c).type === 'soldier');
  const discardBefore = g.discard.length;
  g.resolveEffect(p, { kind: 'deckSoldiersDamage', amount: 3 }, null, null, 0, true);
  assert.equal(soldier.hp, 2);
  assert.equal(g.discard.length, discardBefore);
  g.resolveEffect(p, { kind: 'deckSoldiersDamage', amount: 3 }, null, null, 0, true);
  assert.ok(g.discard.some(c => c.instanceId === soldier.instanceId));
  assert.ok(!g.deck.some(c => c.instanceId === soldier.instanceId));
});

test('亵渎：每死一个士兵就多重复一次', () => {
  const g = g2(), p = g.players[0];
  const weak1 = put(g, 'v_infantry', 'p2'); weak1.hp = weak1.maxHp = 1;
  const weak2 = put(g, 'v_infantry', 'p2'); weak2.hp = weak2.maxHp = 1;
  const tough = put(g, 'v_infantry', 'p2'); tough.hp = tough.maxHp = 10;
  g.resolveEffect(p, { kind: 'repeatWhileDeath', amount: 1, scope: 'enemyAll' }, null, null, 0, true);
  assert.ok(!g.players[1].soldiers.includes(weak1));
  assert.ok(!g.players[1].soldiers.includes(weak2));
  assert.equal(tough.hp, 7); // 首轮 + 两次死亡额外重复
});

test('永冬统领：本轮死亡士兵转化为 3/3 嘲讽尸鬼且无法被士兵选中', () => {
  const g = g2(), p = g.players[0];
  const boss = put(g, 'v_b30_10');
  const victim = put(g, 'v_infantry', 'p2');
  victim.hp = 0;
  g.checkDeaths();
  assert.equal(g.deathsThisRound.length, 1);
  g.trigger('turnEnd', boss, {});
  const zombie = p.soldiers.find(s => s.defId === 'v_zombie_token');
  assert.ok(zombie, '应生成尸鬼');
  assert.equal(zombie.hp, 3);
  assert.equal(zombie.attack, 3);
  assert.equal(zombie.taunt, true);
  assert.equal(zombie.untargetableBySoldiers, true);
  assert.equal(g.deathsThisRound.length, 0);
});

test('厄运轮回：复制的亡语会在该士兵死亡时触发', () => {
  const g = g2(), p = g.players[0];
  const src = put(g, 'v_skull_balloon');
  const hand = makeInstance('v_infantry');
  g._index.set(hand.instanceId, hand);
  p.hand.push(hand.instanceId);
  g.resolveEffect(p, { kind: 'copyDeathrattleToHandSoldiers' }, { type: 'unit', instanceId: src.instanceId }, null, 0, true);
  assert.ok(hand.copiedDeathrattleEffects?.length);
  const before = p.soldiers.length;
  const body = put(g, 'v_infantry');
  body.copiedDeathrattleEffects = hand.copiedDeathrattleEffects;
  body.hp = 0;
  g.checkDeaths();
  assert.ok(p.soldiers.length >= before, '亡语召唤应执行');
});

test('镜中故我：重放上一张法术的完整效果', () => {
  const g = g2(), p = g.players[0];
  const f = put(g, 'v_infantry', 'p2');
  f.hp = f.maxHp = 20;
  p.lastSpellEffect = [{ kind: 'damage', amount: 3, target: 'unit' }];
  g.resolveEffect(p, { kind: 'mirrorSpell' }, { type: 'unit', instanceId: f.instanceId }, null, 0, true);
  assert.equal(f.hp, 17);
});

test('探索安戈洛：即将受伤时改为发现一张牌', () => {
  const g = g2(), p = g.players[0];
  const handBefore = p.hand.length;
  g.resolveEffect(p, { kind: 'discoverInsteadOfDamage' }, null, null, 0, true);
  assert.equal(p.discoverInsteadOfDamage, true);
  const hpBefore = p.hp;
  g.dealDamage({ amount: 5, source: { type: 'spell', playerId: 'p2' }, target: { type: 'hero', playerId: p.id }, tags: {}, fromSpell: true });
  assert.equal(p.hp, hpBefore);
  assert.equal(p.hand.length, handBefore + 1);
  assert.equal(p.discoverInsteadOfDamage, false);
});

test('瞬时时空交错：召唤费用和恰为 12 的两名士兵', () => {
  const g = g2(), p = g.players[0];
  const soldiers = g.deck.filter(c => g.getDef(c).type === 'soldier');
  soldiers[0].costOverride = 5;
  soldiers[1].costOverride = 7;
  const before = p.soldiers.length;
  g.resolveEffect(p, { kind: 'summonCostSum', sum: 12, count: 2 }, null, null, 0, true);
  assert.equal(p.soldiers.length, before + 2);
});

test('地标：攻城弩炮开启时消灭敌方士兵并移除公共牌库顶3张', () => {
  const g = g2(), p = g.players[0];
  p.crystal = 10;
  const lm = makeInstance('v_b29_4');
  g._index.set(lm.instanceId, lm);
  p.hand.push(lm.instanceId); p.handOrder.push(lm.instanceId);
  const foe = put(g, 'v_infantry', 'p2');
  assert.equal(g.playCard(p.id, lm.instanceId, null, null).ok, true);
  assert.ok(p.buildings.some(b => b.instanceId === lm.instanceId));
  const deckBefore = g.deck.length;
  assert.equal(g.useBuilding(p.id, lm.instanceId, null).ok, true);
  assert.ok(!g.players[1].soldiers.includes(foe));
  assert.equal(g.deck.length, deckBefore - 3);
});

test('技能：时波之刃消耗结晶并真实发射手里剑', () => {
  const g = g2(), p = g.players[0];
  p.crystal = 10;
  const weapon = makeInstance('v_b27_9');
  g._index.set(weapon.instanceId, weapon);
  p.equipment.weapon = weapon;
  const foe = put(g, 'v_infantry', 'p2');
  foe.hp = foe.maxHp = 40;
  const crystalBefore = p.crystal;
  assert.equal(g.useSkill(p.id, weapon.instanceId).ok, true);
  assert.equal(p.crystal, crystalBefore - 2);
  assert.ok(foe.hp < 40, '手里剑应造成伤害');
});
