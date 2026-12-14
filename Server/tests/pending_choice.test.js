import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2() {
  const g = new GameV({ players: [{ id: 'p1' }, { id: 'p2' }], seed: 7 });
  g.beginEvents();
  g.start();
  return g;
}

test('探底：底部三张中选一张，未选牌仍在底部', () => {
  const g = g2();
  const p = g.players[0];
  const beforeDeck = g.deck.slice(0, 3).map(c => c.instanceId);
  const beforeHand = p.hand.length;

  g.resolveEffect(p, { kind: 'bottomPick', count: 3 }, null, null, 0, true);

  assert.equal(g.pendingChoices.length, 1);
  assert.deepEqual(g.pendingChoices[0].cards, beforeDeck);
  assert.equal(p.hand.length, beforeHand);

  const picked = beforeDeck[1];
  assert.deepEqual(g.resolveChoice(p.id, 1), { ok: true });
  assert.ok(p.hand.includes(picked));
  assert.deepEqual(g.deck.slice(0, 2).map(c => c.instanceId), [beforeDeck[0], beforeDeck[2]]);
  assert.equal(g.pendingChoices.length, 0);
});

test('抉择后后续效果只在选择完成后执行', () => {
  const g = g2();
  const p = g.players[0];
  const beforeHand = p.hand.length;

  g.applyEffectList(p, [
    { kind: 'choice', options: [{ label: '抽牌', effects: [{ kind: 'draw', amount: 1 }] }] },
    { kind: 'gainCrystal', amount: 1 },
  ], null, null, 0, true);

  assert.equal(p.hand.length, beforeHand);
  assert.equal(g.pendingChoices.length, 1);
  const crystalBeforeChoice = p.crystal;
  assert.deepEqual(g.resolveChoice(p.id, 0), { ok: true });
  assert.equal(p.hand.length, beforeHand + 1);
  assert.equal(p.crystal, Math.min(p.crystalBox, crystalBeforeChoice + 1));
});

test('待决选择存在时普通动作被拒绝', () => {
  const g = g2();
  const p = g.players[0];
  g.resolveEffect(p, { kind: 'bottomPick', count: 3 }, null, null, 0, true);
  assert.equal(g.pendingChoices.length, 1);
  assert.equal(g.endTurn(p.id).ok, false);
  assert.equal(g.playCard(p.id, p.hand[0], null, null).ok, false);
  assert.deepEqual(g.resolveChoice(p.id, 0), { ok: true });
});
