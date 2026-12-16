import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第10批-暴风雪：冻结+AOE3', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');f.hp=20;f.maxHp=20;
  g.resolveEffect(p,{kind:'aoeDamage',amount:3,scope:'enemyAll',freezeAll:true},null,null,0,true);
  assert.equal(f.hp,17);
});

test('第10批-二次锻造：武器+2攻', () => {
  const g=g2(),p=g.players[0];const w=makeInstance('v_sword');w.attack=2;g._index.set(w.instanceId,w);p.equipment.weapon=w;
  g.resolveEffect(p,{kind:'buffWeapon',amount:2},null,null,0,true);
  assert.equal(w.attack,4);
});

test('第10批-冻结药水：冻结单位', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');
  g.applyEffectList(p,[{kind:'freeze',target:'unit_or_hero'}],{type:'unit',instanceId:f.instanceId},0,0,true);
  assert.ok(f.frozen>0);
});

test('第10批-纳诺克重骑士：自伤10+嘲讽', () => {
  const g=g2(),p=g.players[0];
  const t=makeInstance('v_b30_4');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.ok(t.taunt);
  const hp=p.hp,unitHp=t.hp;g.trigger('battlecry',t,{});
  assert.equal(p.hp,hp);
  assert.equal(t.hp,unitHp-10);
});

test('第10批-无垢者：圣盾+回响', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_b30_8');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.ok(t.holyShield>=1);
  assert.ok(t.keywords.includes('回响')||g.getDef(t).passive?.echo);
});

test('第10批-守夜人誓言：圣盾嘲讽不屈+4血', () => {
  const g=g2(),p=g.players[0];const s=put(g,'v_infantry');const hp=s.hp;
  g.resolveEffect(p,{kind:'buff',target:'unit',steadfast:1,taunt:true,hp:4,undying:1},{type:'unit',instanceId:s.instanceId},null,0,true);
  assert.ok(s.holyShield>=1);assert.ok(s.taunt);assert.ok(s.undyingTurns>=1);assert.ok(s.hp>hp);
});

test('第10批-夜幕情报官：亡语双方抽1', () => {
  const g=g2(),p=g.players[0];const n=p.hand.length, n2=g.players[1].hand.length;
  const t=put(g,'v_b32_1');g.trigger('deathrattle',t,{});
  assert.equal(p.hand.length,n+1);assert.equal(g.players[1].hand.length,n2+1);
});

test('第10批-研究助理专员：法术消耗-1被动', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_b32_3');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.equal(g.getDef(t).passive?.spellCostDown,1);
});

test('第10批-龙息：焚烧层数', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');
  g.applyEffectList(p,[{kind:'ignite',target:'enemy'}],{type:'unit',instanceId:f.instanceId},0,0,true);
  assert.ok(f.infection>0);
});
