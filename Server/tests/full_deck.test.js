import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { ALL_CARDS, makeInstance } from '../engine/game_v.js';

// 压力测试：全量卡组每张卡都能被引擎正确装载并走通出牌流程
test('全量卡组：每张卡都能实例化', () => {
  assert.ok(ALL_CARDS.length >= 350, `卡表应有约380张，实际 ${ALL_CARDS.length}`);
  for (const c of ALL_CARDS) {
    const inst = makeInstance(c.id);
    assert.equal(inst.defId, c.id);
    assert.ok(inst.instanceId);
    assert.ok(c.name, `${c.id} 缺名称`);
    assert.ok(c.cost >= -1, `${c.id} 费用异常`);
  }
});

test('全量卡组：每张士兵牌都能出场且不崩溃', () => {
  const soldiers = ALL_CARDS.filter(c => c.type === 'soldier' || c.type === 'token');
  for (const c of soldiers) {
    const g = new GameV({ players:[{id:'p1'},{id:'p2'}], seed:1 });
    g.beginEvents(); g.start();
    const p = g.players[0];
    const inst = makeInstance(c.id);
    g._index.set(inst.instanceId, inst);
    p.soldiers.push(inst);
    inst.canAttackTurn = 1;
    // 尝试攻击（应不抛异常）
    assert.doesNotThrow(() => g.attack('p1', inst.instanceId, {type:'hero', playerId:'p2'}));
    // 尝试受伤（应不抛异常）
    assert.doesNotThrow(() => g.dealDamage({
      amount: 3, source:{type:'spell',playerId:'p2'},
      target:{type:'unit',instanceId:inst.instanceId}, tags:{}, fromSpell:true
    }));
  }
});

test('全量卡组：每张法术牌的效果推断不崩溃', () => {
  const spells = ALL_CARDS.filter(c => c.type === 'spell');
  for (const c of spells) {
    const g = new GameV({ players:[{id:'p1'},{id:'p2'}], seed:1 });
    g.beginEvents(); g.start();
    const p = g.players[0];
    const inst = makeInstance(c.id);
    g._index.set(inst.instanceId, inst);
    // 推断效果（含目标检查）
    assert.doesNotThrow(() => g.inferEffect(inst));
    // 模拟结算（无目标也应安全返回）
    const eff = g.inferEffect(inst);
    assert.doesNotThrow(() => g.resolveEffect(p, eff, null, null, 0, true));
  }
});

test('全量卡组：每张装备牌都能装备', () => {
  const equips = ALL_CARDS.filter(c => c.type === 'equipment');
  for (const c of equips) {
    const g = new GameV({ players:[{id:'p1'},{id:'p2'}], seed:1 });
    g.beginEvents(); g.start();
    const p = g.players[0];
    const inst = makeInstance(c.id);
    g._index.set(inst.instanceId, inst);
    assert.doesNotThrow(() => g.enterBattle(p, inst, 'placed'));
    assert.ok(Object.values(p.equipment).includes(inst) || p.soldiers.includes(inst));
  }
});

test('全量卡组：完整牌库开局与多轮推进稳定', () => {
  const g = new GameV({
    players:[{id:'p1'},{id:'p2'},{id:'p3'},{id:'p4'}], seed:42,
    config:{ deckCopies:1 }, // 全量355张单副本即可
  });
  g.beginEvents(); g.start();
  assert.ok(g.deck.length > 300);
  // 推进 8 轮，每轮每玩家结束回合
  for (let r = 0; r < 8; r++) {
    for (const p of g.players) {
      if (p.alive) assert.doesNotThrow(() => g.endTurn(p.id));
    }
  }
  assert.ok(g.round >= 8);
  // 第8轮结晶应封顶10
  for (const p of g.players) assert.ok(p.crystal <= 10 + p.appliedBonus);
});
