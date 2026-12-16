import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第12批-陶片放逐：随机消灭一个士兵', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');
  g.resolveEffect(p,{kind:'destroyRandom'},null,null,0,true);
  assert.ok(g.discard.includes(f));
});

test('第12批-天谴斗士：双层圣盾', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_b36_2');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.equal(t.holyShield,2);
});

test('第12批-斯巴达斗士：1轮不屈', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_b36_3');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.ok(t.undyingTurns>=1);
});

test('第12批-自动机兵治疗：亡语双方回2血', () => {
  const g=g2(),p=g.players[0];g.players[1].hp=10;p.hp=10;
  const t=put(g,'v_g38_1');g.trigger('deathrattle',t,{});
  assert.equal(p.hp,12);assert.equal(g.players[1].hp,12);
});

test('第12批-结晶矿脉：回合开始+2结晶且不能攻击', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_g38_2');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.ok(g.getDef(t).passive?.cannotAttack);
  const c=p.crystal;g.trigger('turnStart',t,{});
  assert.ok(p.crystal>c);
});

test('第12批-蠹役：突袭+亡语友方1伤', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_g38_4');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  const f=put(g,'v_infantry');f.hp=20;f.maxHp=20;
  assert.equal(t.canAttackTurn,g.round);
  g.trigger('deathrattle',t,{});
  assert.equal(f.hp,19);
});

test('第12批-冰霜术士：战吼/亡语/攻击都冻结', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_g38_5');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  const trig=g.getDef(t).triggers;
  assert.ok(trig.battlecry&&trig.deathrattle&&trig.onAttack);
});

test('第12批-象牙塔安保卫兵：扰魔+3连击', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_b37_4');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.ok(t.dispelMagic);
  assert.equal(g.getDef(t).passive?.combo,3);
});

test('第12批-数据回收：弃1抽2', () => {
  const g=g2(),p=g.players[0];const n=p.hand.length;
  g.resolveEffect(p,{kind:'discardDrawSpell'},null,null,0,true);
  assert.equal(p.hand.length,n+1); // 弃1抽2 = +1
});
