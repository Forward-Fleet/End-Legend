import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第6批-抗性II/抗性I/圣盾被动', () => {
  const g=g2(),p=g.players[0];
  const a=makeInstance('v_electro_judge');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');
  assert.equal(a.resist,2);
  const b=makeInstance('v_electro_judge2');g._index.set(b.instanceId,b);g.enterBattle(p,b,'placed');
  assert.equal(b.resist,1);assert.ok(b.holyShield>=1);
});

test('第6批-奥古斯塔：战吼翻倍被动', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_augusta');
  assert.ok(g.getDef(a).passive?.battlecryDouble);
});

test('第6批-为了帝国：变8/8冲锋', () => {
  const g=g2(),p=g.players[0];const s=put(g,'v_infantry');
  g.resolveEffect(p,{kind:'setHpAttack',hp:8,attack:8,charge:true,target:'unit'},{type:'unit',instanceId:s.instanceId},null,0,true);
  assert.equal(s.hp,8);assert.equal(s.attack,8);assert.equal(s.canAttackTurn,g.round);
});

test('第6批-聚变反应：摸2弃2', () => {
  const g=g2(),p=g.players[0];const n=p.hand.length;
  g.resolveEffect(p,{kind:'drawThenDiscard',draw:2,discard:2},null,null,0,true);
  assert.equal(p.hand.length,n);
});

test('第6批-闪电链：伤害+连锁', () => {
  const g=g2(),p=g.players[0];
  const a=put(g,'v_infantry','p2');a.hp=20;a.maxHp=20;
  const b=put(g,'v_infantry','p2');b.hp=20;b.maxHp=20;
  g.resolveEffect(p,{kind:'chainLightning',count:1,amount:2},{type:'unit',instanceId:a.instanceId},null,0,true);
  assert.equal(a.hp,18);
  assert.equal(b.hp,18); // 连锁
});

test('第6批-帝国突击队员：突袭+风怒', () => {
  const g=g2(),p=g.players[0];const a=makeInstance('v_empire_assault');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');
  assert.equal(a.canAttackTurn,g.round);
  assert.ok(a.keywords.includes('风怒')||g.getDef(a).passive?.windfury);
});

test('第6批-掠食暴龙：战吼吃手牌士兵加攻', () => {
  const g=g2(),p=g.players[0];const r=put(g,'v_predator_rex');
  p.hand=[];p.handOrder=[]; // 清空起手牌，确保吃到步兵
  const food=makeInstance('v_infantry');g._index.set(food.instanceId,food);p.hand.push(food.instanceId);p.handOrder.push(food.instanceId);
  const before=r.attack;
  g.trigger('battlecry',r,{});
  assert.equal(r.attack,before+2); // 步兵2攻
});

test('第6批-热寂：消灭所有士兵+额外回合事件', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');
  g.applyEffectList(p,[{kind:'destroyAll',scope:'all'},{kind:'extraTurn'}],null,null,0,true);
  assert.ok(g.discard.includes(f));
  assert.ok(g.events.some(e=>e.type==='extraTurn'));
});
