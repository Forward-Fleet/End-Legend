import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第3批-聚风石：战吼抽法术+注能', () => {
  const g=g2(),p=g.players[0];const w=put(g,'v_windstone');
  const before=p.hand.length, en=p.enchantment;
  g.trigger('battlecry',w,{});
  assert.equal(p.hand.length,before+1);
  assert.equal(g.getDef(g.cardInstance(p.hand.at(-1))).type,'spell');
  assert.equal(p.enchantment,en+1);
});

test('第3批-骷髅兵：复生', () => {
  const g=g2();const s=put(g,'v_skeleton');
  // 走 enterBattle 才应用 passive
  const g3=g2(),p=g3.players[0];const sk=makeInstance('v_skeleton');g3._index.set(sk.instanceId,sk);g3.enterBattle(p,sk,'placed');
  assert.equal(sk.reborn,true);
});

test('第3批-自动机兵守卫：嘲讽+圣盾', () => {
  const g=g2(),p=g.players[0];const a=makeInstance('v_auto_guard');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');
  assert.ok(a.taunt);assert.ok(a.holyShield>=1);
});

test('第3批-AT-ST：突袭+圣盾+吸血+风怒', () => {
  const g=g2(),p=g.players[0];const a=makeInstance('v_atst');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');
  assert.equal(a.canAttackTurn,g.round); // 突袭
  assert.ok(a.holyShield>=1);
  assert.ok(a.keywords.includes('吸血')||g.getDef(a).passive?.lifesteal);
  assert.ok(a.keywords.includes('风怒')||g.getDef(a).passive?.windfury);
});

test('第3批-烈焰风暴：AOE 5伤', () => {
  const g=g2(),p=g.players[0];
  const f1=put(g,'v_infantry','p2');f1.hp=20;f1.maxHp=20;
  const f2=put(g,'v_infantry','p2');f2.hp=20;f2.maxHp=20;
  g.resolveEffect(p,{kind:'aoeDamage',amount:5,scope:'enemyAll'},null,null,0,true);
  assert.equal(f1.hp,15);assert.equal(f2.hp,15);
});

test('第3批-激活：获得结晶', () => {
  const g=g2(),p=g.players[0];const c=p.crystal;
  g.resolveEffect(p,{kind:'gainCrystal',amount:1},null,null,0,true);
  assert.equal(p.crystal,c+1);
});

test('第3批-转！：弃手牌抽等量', () => {
  const g=g2(),p=g.players[0];const n=p.hand.length;
  g.resolveEffect(p,{kind:'discardHandDraw'},null,null,0,true);
  assert.equal(p.hand.length,n);
});

test('第3批-末日骑士战吼：3张天启入牌库顶', () => {
  const g=g2(),p=g.players[0];const d=put(g,'v_dk_valeria');
  const before=g.deck.length;g.trigger('battlecry',d,{});
  assert.equal(g.deck.length,before+3);
});
