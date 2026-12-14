import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第8批-凝时者：无法抽牌', () => {
  const g=g2(),p=g.players[0];const i=makeInstance('v_b24_1');g._index.set(i.instanceId,i);g.enterBattle(p,i,'placed');
  assert.ok(g.getDef(i).passive?.noDraw);
});

test('第8批-时空潜行者：剧毒+复生', () => {
  const g=g2(),p=g.players[0];const i=makeInstance('v_b24_5');g._index.set(i.instanceId,i);g.enterBattle(p,i,'placed');
  assert.ok(i.keywords.includes('剧毒'));assert.equal(i.reborn,true);
});

test('第8批-无限金币：手牌补满幸运币', () => {
  const g=g2(),p=g.players[0];
  g.resolveEffect(p,{kind:'fillHandWithCoins'},null,null,0,true);
  assert.equal(p.hand.length,20);
});

test('第8批-生物悖论：嘲讽+扰魔+潜行', () => {
  const g=g2(),p=g.players[0];const i=makeInstance('v_b25_4');g._index.set(i.instanceId,i);g.enterBattle(p,i,'placed');
  assert.ok(i.taunt);assert.ok(i.dispelMagic);assert.ok(i.stealth);
});

test('第8批-裂隙间隙：额外回合', () => {
  const g=g2(),p=g.players[0];
  g.resolveEffect(p,{kind:'extraTurn'},null,null,0,true);
  assert.ok(g.events.some(e=>e.type==='extraTurn'));
});

test('第8批-跃迁者：战吼抽牌+冲锋', () => {
  const g=g2(),p=g.players[0];const i=makeInstance('v_b26_5');g._index.set(i.instanceId,i);g.enterBattle(p,i,'placed');
  const n=p.hand.length;g.trigger('battlecry',i,{});
  assert.equal(p.hand.length,n+1);assert.equal(i.canAttackTurn,g.round);
});

test('第8批-安戈洛主宰：冲锋', () => {
  const g=g2(),p=g.players[0];const i=makeInstance('v_b23_10');g._index.set(i.instanceId,i);g.enterBattle(p,i,'placed');
  assert.equal(i.canAttackTurn,g.round);
});

test('第8批-时间畸体：亡语弃2抽4', () => {
  const g=g2(),p=g.players[0];const i=put(g,'v_b24_10');
  p.hand=[];p.handOrder=[];
  // 放2张到手牌供弃
  for(let k=0;k<2;k++){const c=makeInstance('v_infantry');g._index.set(c.instanceId,c);p.hand.push(c.instanceId);p.handOrder.push(c.instanceId);}
  g.trigger('deathrattle',i,{});
  assert.equal(p.hand.length,4);
});

test('第8批-时光流束缚者：休眠指定目标', () => {
  const g=g2(),p=g.players[0];const i=put(g,'v_b24_7');const t=put(g,'v_infantry','p2');
  g.applyEffectList(p,[{kind:'dormantTarget',rounds:5}],{type:'unit',instanceId:t.instanceId},0,0,true);
  assert.ok(t.dormant>0);
});
