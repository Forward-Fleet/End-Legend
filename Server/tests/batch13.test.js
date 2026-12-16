import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第13批-巫毒布偶：双方英雄-5', () => {
  const g=g2(),p=g.players[0];const h1=p.hp,h2=g.players[1].hp;
  g.resolveEffect(p,{kind:'bothHeroDamage',amount:5},null,null,0,true);
  assert.equal(p.hp,h1-5);assert.equal(g.players[1].hp,h2-5);
});

test('第13批-天谴斗士：双圣盾', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_b36_2');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.equal(t.holyShield,2);
});

test('第13批-强盗：战吼幸运币', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_add_bandit');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  const n=p.hand.length;g.trigger('battlecry',t,{});
  assert.equal(p.hand.length,n+1);
});

test('第13批-灌木斥候：条件圣盾+复生', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_add_bushscout');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  // 手牌塞一张≥6费卡
  const big=makeInstance('v_blackknight');g._index.set(big.instanceId,big);p.hand.push(big.instanceId);
  g.trigger('battlecry',t,{});
  assert.ok(t.holyShield>=1);assert.equal(t.reborn,true);
});

test('第13批-黑骑士：战吼消灭嘲讽', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_add_blackknight');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  const taunt=put(g,'v_infantry','p2');taunt.taunt=true;
  g.trigger('battlecry',t,{target:{type:'unit',instanceId:taunt.instanceId}});
  assert.ok(g.discard.includes(taunt));
});

test('第13批-骨化迅猛龙：复生+嘲讽+吸血', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_add_boneraptor');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.equal(t.reborn,true);assert.ok(t.taunt);
  assert.ok(t.keywords.includes('吸血'));
});

test('第13批-戍边卫兵：亡语+5护甲', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_add_borderguard');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  g.trigger('deathrattle',t,{});
  assert.ok(p.equipment.armor?.armor===5);
});

test('第13批-闪击战：全体突袭+过载2', () => {
  const g=g2(),p=g.players[0];const s=put(g,'v_infantry');
  g.applyEffectList(p,[{kind:'grantRushAll'},{kind:'overload',amount:2}],null,null,0,true);
  assert.equal(s.canAttackTurn,g.round);assert.equal(p.overloadNext,2);
});

test('第13批-血染红崖：伤害=友方士兵数', () => {
  const g=g2(),p=g.players[0];put(g,'v_infantry');put(g,'v_infantry');
  const f=put(g,'v_infantry','p2');f.hp=20;f.maxHp=20;
  g.resolveEffect(p,{kind:'aoeDamage',amountEqualFriendlyCount:true,scope:'enemyAll'},null,null,0,true);
  assert.equal(f.hp,18);
});

test('第13批-自动机兵治疗：亡语双方+2', () => {
  const g=g2(),p=g.players[0];p.hp=10;g.players[1].hp=10;
  const t=makeInstance('v_g38_1');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  g.trigger('deathrattle',t,{});
  assert.equal(p.hp,12);assert.equal(g.players[1].hp,12);
});
