// 效果接线体检：防止"卡写了、效果没接上"这类静默故障。
// 以前这种情况没有任何报错，只表现为牌打出去什么都没发生。
import test from 'node:test';
import assert from 'node:assert/strict';
import GameV from '../engine/game_v.js';
import { CARD_DEFS } from '../engine/card_defs.js';
import { EFFECT_HANDLERS } from '../engine/effects.js';

// 收集卡牌定义里真正用到的每一个 effect kind
function usedKinds() {
  const kinds = new Set();
  const walk = (list) => (list || []).forEach((fx) => {
    if (!fx) return;
    if (fx.kind) kinds.add(fx.kind);
    if (fx.else) walk(fx.else);
  });
  for (const def of Object.values(CARD_DEFS)) {
    walk(def.effect);
    for (const trigger of Object.values(def.triggers || {})) walk(trigger);
  }
  return kinds;
}

test('接线：每张卡用到的 effect kind 都能找到执行器', () => {
  const kinds = usedKinds();
  assert.ok(kinds.size > 100, `卡表实际使用的 kind 数量异常：${kinds.size}`);
  const missing = [...kinds].filter((k) => !Object.prototype.hasOwnProperty.call(EFFECT_HANDLERS, k));
  assert.deepEqual(missing, [], `以下 kind 没有 effects.js 执行器：${missing.join(', ')}`);
});

test('接线：未注册的 kind 会被记账，而不是静默丢弃', () => {
  const g = new GameV({ players: [{ id: 'p1' }, { id: 'p2' }], seed: 7 });
  g.beginEvents();
  g.start();
  const p = g.players[0];
  assert.equal(g.unhandledEffects.length, 0, '正常对局开局时不应有未接线效果');

  g.resolveEffect(p, { kind: '__not_registered__' }, null, null, 0, true);

  assert.equal(g.unhandledEffects.length, 1, '未注册的 kind 必须留下记录');
  assert.equal(g.unhandledEffects[0].kind, '__not_registered__');
  assert.ok(
    g.log.some((line) => String(line.text).includes('未接线效果')),
    '对局日志里应能看到未接线提示',
  );
});

test('接线：同一局内重复命中未注册 kind 会累计记录', () => {
  const g = new GameV({ players: [{ id: 'p1' }, { id: 'p2' }], seed: 7 });
  g.beginEvents();
  g.start();
  const p = g.players[0];
  g.resolveEffect(p, { kind: '__not_registered__' }, null, null, 0, true);
  g.resolveEffect(p, { kind: '__not_registered__' }, null, null, 0, true);
  assert.equal(g.unhandledEffects.length, 2);
});
