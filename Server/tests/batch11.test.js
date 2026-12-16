import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第11批-基因编辑：抽1/2/3费各一', () => {
  const g=g2(),p=g.players[0];const n=p.hand.length;
  g.resolveEffect(p,{kind:'drawByCosts',costs:[1,2,3]},null,null,0,true);
  assert.ok(p.hand.length>n && p.hand.length<=n+3); // 牌库随机，最多抽3张
});

test('第11批-化极星：超级风怒+突袭', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_b32_8');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.ok(t.keywords.includes('超级风怒')||g.getDef(t).passive?.superWindfury);
  assert.equal(t.canAttackTurn,g.round);
});

test('第11批-回声共振：对所有3伤', () => {
  const g=g2(),p=g.players[0];
  const f1=put(g,'v_infantry','p2');f1.hp=20;f1.maxHp=20;
  const f2=put(g,'v_infantry');f2.hp=20;f2.maxHp=20;
  g.resolveEffect(p,{kind:'aoeDamage',amount:3,scope:'all'},null,null,0,true);
  assert.equal(f1.hp,17);assert.equal(f2.hp,17);
});

test('第11批-猎户座战车：免疫被动', () => {
  const g=g2(),p=g.players[0];const t=makeInstance('v_b33_8');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.ok(t.immune||g.getDef(t).passive?.immune);
});

test('第11批-幽谷孤星：召唤3个特勤', () => {
  const g=g2(),p=g.players[0];const n=p.soldiers.length;
  g.resolveEffect(p,{kind:'summonOrionAgents',count:3},null,null,0,true);
  assert.equal(p.soldiers.length,n+3);
});

test('第11批-珍珠贝：嘲讽+亡语对方抽2', () => {
  const g=g2(),p=g.players[0];
  const t=makeInstance('v_b34_4');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  assert.ok(t.taunt);
  const n2=g.players[1].hand.length;
  g.trigger('deathrattle',t,{});
  assert.equal(g.players[1].hand.length,n2+2);
});

test('第11批-渊流贯穿：友方目标额外5伤', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry');f.hp=20;f.maxHp=20;
  g.applyEffectList(p,[{kind:'extraIfFriendly',amount:2,extraIfFriendly:5}],{type:'unit',instanceId:f.instanceId},0,0,true);
  assert.equal(f.hp,13);
});

test('第11批-渊环：法术带剧毒', () => {
  const g=g2(),p=g.players[0];
  g.resolveEffect(p,{kind:'spellsPoison'},null,null,0,true);
  assert.ok(p.spellsPoison);
});

test('第11批-自噬宿主：吃掉友军回7血', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry');p.hp=10;
  g.resolveEffect(p,{kind:'devourFriendlyHeal',amount:7},null,null,0,true);
  assert.equal(p.hp,17);assert.equal(p.soldiers.length,0);
});

test('第11批-感染：全体复生再消灭', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');
  g.applyEffectList(p,[{kind:'giveAllReborn'},{kind:'destroyAll',scope:'all'}],null,null,0,true);
  assert.ok(g.players[1].soldiers.includes(f));
  assert.equal(f.hp,f.maxHp);
  assert.equal(f.reborn,false);
});
