import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../engine/game.js';

function newGame() {
  const g = new Game({ players: [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }], seed: 1 });
  g.start();
  return g;
}

test('玩家中途离开：出局且卡牌移出对战', () => {
  const g = newGame();
  const p1 = g.players[0];
  const handCard = g.cardInstance(p1.hand[0]);
  const before = g.removed.length;
  const r = g.playerLeave('p1');
  assert.equal(r.ok, true);
  assert.equal(p1.alive, false);
  assert.equal(g.removed.length, before + 5); // 不屈：整手5张进移出对战
  assert.ok(g.events.some(e=>e.type==='leave'));
  assert.ok(g.events.some(e=>e.type==='gameOver'));
  assert.equal(g.over, true);
  assert.equal(g.winner, 'p2');
});

test('起手5张、魔能3点', () => {
  const g = newGame();
  assert.equal(g.players[0].hand.length, 5);
  assert.equal(g.players[0].mana, 3);
  assert.equal(g.players[0].manaBox, 10);
});

test('首轮不额外摸牌，第2轮起每回合摸2张', () => {
  const g = newGame();
  assert.equal(g.players[0].hand.length, 5);
  g.endTurn('p1'); g.endTurn('p2'); // p1 第2回合
  assert.equal(g.players[0].hand.length, 7);
  assert.equal(g.players[0].mana, 4);
});

test('魔能按轮次统一：同轮刷新值相同，第8轮起为10', () => {
  const g = newGame();
  // 推进 7 轮（每轮 p1、p2 各结束一次），最后轮到 p1 的第8回合
  for (let r = 1; r < 8; r++) { g.endTurn('p1'); g.endTurn('p2'); }
  assert.equal(g.round, 8);
  assert.equal(g.currentPlayer.id, 'p1');
  assert.equal(g.players[0].mana, 10); // p1 刚按第8轮刷新
  // p2 再轮到时同样是10（同轮统一）
  g.endTurn('p1');
  assert.equal(g.currentPlayer.id, 'p2');
  assert.equal(g.players[1].mana, 10);
  // 第9轮仍封顶10
  g.endTurn('p2');
  assert.equal(g.players[0].mana, 10);
});

test('首轮后手补偿：第2家+1，第3家+2，第4家起+3，仅首轮', () => {
  const g = new Game({ players: [
    {id:'p1'},{id:'p2'},{id:'p3'},{id:'p4'},{id:'p5'}
  ], seed:1 });
  g.start();
  // 首轮发牌时就按座位赋好魔能（后手补偿）
  assert.equal(g.players[0].mana, 3);
  assert.equal(g.players[1].mana, 4);
  assert.equal(g.players[2].mana, 5);
  assert.equal(g.players[3].mana, 6);
  assert.equal(g.players[4].mana, 6); // 第4家起封顶+3
  // 第2轮：每人轮到自己时刷新为统一的4，无补偿
  for (let i=0;i<5;i++) {
    g.endTurn(`p${i+1}`);
    const justRefreshed = g.players[i]; // 刚结束回合的下一家
  }
  assert.equal(g.round, 2);
  // 轮到第2轮的各家依次刷新，逐个验证
  assert.equal(g.currentPlayer.id, 'p1');
  assert.equal(g.players[0].mana, 4);
  g.endTurn('p1'); assert.equal(g.players[1].mana, 4);
  g.endTurn('p2'); assert.equal(g.players[2].mana, 4);
  g.endTurn('p3'); assert.equal(g.players[3].mana, 4);
  g.endTurn('p4'); assert.equal(g.players[4].mana, 4);
});

test('魔盒加成逐轮发放：+3魔盒每轮多1点，逐步到13', () => {
  const g = newGame();
  // 推进到第8轮（魔能10）
  for (let r = 1; r < 8; r++) { g.endTurn('p1'); g.endTurn('p2'); }
  assert.equal(g.players[0].mana, 10);
  // 获得 +3 魔盒（上限13），但逐轮发放
  g.players[0].manaBox = 13;
  g.endTurn('p1'); g.endTurn('p2'); // 第9轮
  assert.equal(g.players[0].mana, 11);
  g.endTurn('p1'); g.endTurn('p2'); // 第10轮
  assert.equal(g.players[0].mana, 12);
  g.endTurn('p1'); g.endTurn('p2'); // 第11轮
  assert.equal(g.players[0].mana, 13);
  g.endTurn('p1'); g.endTurn('p2'); // 第12轮仍13
  assert.equal(g.players[0].mana, 13);
});

test('牌库≤100时洗回弃牌堆', () => {
  const g = newGame();
  const deckBefore = g.deck.length;
  const discardCount = deckBefore - 60;
  g.discard.push(...g.deck.splice(0, discardCount));
  assert.equal(g.deck.length, 60);
  g.checkDeckReshuffle();
  assert.equal(g.deck.length, deckBefore);
  assert.equal(g.discard.length, 0);
});

test('秒杀移出对战，不进弃牌堆', () => {
  const g = newGame();
  const inst = g._index.get(g.players[0].hand[0]);
  const before = g.discard.length;
  g.instantKill(inst);
  assert.equal(g.discard.length, before);
  assert.ok(g.removed.includes(inst));
});

test('格挡消耗防守方魔能', () => {
  const g = newGame();
  const inst = g._index.get(g.players[0].hand[0]);
  g.players[0].soldiers.push(inst);
  inst.defId = 's_guard';
  const defender = g.players[0];
  defender.mana = 3;
  g.dealDamage({ amount: 2, source: { type: 'spell', playerId: 'p2' },
    target: { type: 'unit', instanceId: inst.instanceId }, tags: {} });
  assert.ok(g.pending?.type === 'block');
  g.resolveBlock(true);
  assert.equal(defender.mana, 2);
});

test('玩家本体不能格挡（缺格挡词条）', () => {
  const g = newGame();
  const hpBefore = g.players[0].hp;
  g.dealDamage({ amount: 2, source: { type: 'spell', playerId: 'p2' },
    target: { type: 'hero', playerId: 'p1' }, tags: {} });
  assert.equal(g.players[0].hp, hpBefore - 2);
  assert.equal(g.pending, null);
});

test('绝对真伤不可格挡', () => {
  const g = newGame();
  const inst = g._index.get(g.players[0].hand[0]);
  inst.defId = 's_guard';
  g.players[0].soldiers.push(inst);
  const hpBefore = inst.hp;
  g.dealDamage({ amount: 2, source: { type: 'spell', playerId: 'p2' },
    target: { type: 'unit', instanceId: inst.instanceId }, tags: { absoluteTrueDamage: true } });
  assert.equal(inst.hp, hpBefore - 2);
  assert.equal(g.pending, null);
});

test('秒杀：无目标时 preparePlay 拒绝，有目标时进入选择', () => {
  const g = newGame();
  const inst = g._index.get(g.players[0].hand[0]);
  inst.defId = 'f_kill'; // 秒杀
  assert.equal(g.preparePlay('p1', inst.instanceId).ok, false, '敌方无士兵时应拒绝');
  // 给敌方放一个士兵，并给足魔能
  const foe = g._index.get(g.players[1].hand[0]);
  g.players[1].soldiers.push(foe);
  g.players[0].mana = 4;
  const r = g.preparePlay('p1', inst.instanceId);
  assert.equal(r.ok, true);
  assert.equal(r.needsChoice, true);
  assert.equal(g.choice.kind, 'target');
  assert.equal(g.choice.targets.length, 1);
  // 确认后目标被秒杀
  const before = g.removed.length;
  g.confirmPlay('p1', { type:'unit', instanceId: foe.instanceId }, null);
  assert.equal(g.removed.length, before + 1);
});

test('建筑打出后留在建筑区，不误入弃牌堆', () => {
  const g = newGame();
  const inst = g._index.get(g.players[0].hand[0]);
  inst.defId = 'b_tower';
  g.players[0].mana = 4;
  g.playCard('p1', inst.instanceId);
  assert.equal(g.players[0].buildings.length, 1);
  assert.equal(g.discard.length, 0);
});

test('攻击不能指向自己或己方单位', () => {
  const g = newGame();
  const mine = g._index.get(g.players[0].hand[0]);
  g.players[0].soldiers.push(mine);
  mine.canAttackTurn = 1;
  assert.equal(g.attack('p1', mine.instanceId, { type:'hero', playerId:'p1' }).ok, false);
  assert.equal(g.attack('p1', mine.instanceId, { type:'unit', instanceId:mine.instanceId }).ok, false);
});

test('探底：准备阶段给出底部3张，确认后选中的进手牌', () => {
  const g = newGame();
  const inst = g._index.get(g.players[0].hand[0]);
  inst.defId = 'f_bottom';
  const bottom3 = g.deck.slice(0, 3).map(c => c.instanceId);
  const r = g.preparePlay('p1', inst.instanceId);
  assert.equal(r.ok, true);
  assert.equal(r.needsChoice, true);
  assert.equal(g.choice.kind, 'bottom_pick');
  assert.equal(g.choice.cards.length, 3);
  assert.deepEqual(g.choice.cards.map(c=>c.instanceId), bottom3);
  const handBefore = g.players[0].hand.length;
  g.confirmPlay('p1', null, 1); // 选第2张：打出探底(-1) + 拿到1张，净0
  assert.equal(g.players[0].hand.length, handBefore);
  assert.ok(g.players[0].hand.includes(bottom3[1]));
  assert.ok(!g.deck.some(c => c.instanceId === bottom3[1]));
});
