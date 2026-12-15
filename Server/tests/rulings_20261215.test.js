import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:9});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('沙虫：击杀后可再次行动', () => {
  const g=g2(),p=g.players[0];
  const s=makeInstance('v_sandworm');g._index.set(s.instanceId,s);g.enterBattle(p,s,'placed');
  s.attack=s.baseAttack=8; s.canAttackTurn=g.round;
  const f=put(g,'v_infantry','p2'); f.hp=f.maxHp=1;
  g.attack(p.id,s.instanceId,{type:'unit',instanceId:f.instanceId});
  assert.equal(s.attackUsedThisTurn,false);
});

test('无面仲裁官：战吼沉默所有嘲讽单位', () => {
  const g=g2(),p=g.players[0];
  const t=put(g,'v_infantry','p2'); t.taunt=true;
  const t2=put(g,'v_infantry','p2'); t2.taunt=false;
  g.resolveEffect(p,{kind:'silenceTauntAll'},null,null,0,true);
  assert.equal(t.taunt,false);
  assert.equal(t2.taunt,false);
});

test('电磁炮：5生命13攻击', () => {
  const g=g2(); const d=g.getDef(makeInstance('v_electrocannon'));
  assert.equal(d.hp,5); assert.equal(d.attack,13);
});

test('时波之刃：士兵 3/3 带 2 护盾', () => {
  const g=g2(),p=g.players[0];
  const w=makeInstance('v_b27_9'); g._index.set(w.instanceId,w); g.enterBattle(p,w,'placed');
  assert.equal(g.getDef(w).type,'soldier');
  assert.equal(w.hp,3); assert.equal(w.attack,3); assert.equal(w.armor,2);
});

test('心脏起搏器：士兵 5/0', () => {
  const g=g2(); const d=g.getDef(makeInstance('v_pacemaker'));
  assert.equal(d.type,'soldier'); assert.equal(d.hp,5); assert.equal(d.attack,0);
});

test('月圆之夜：本回合友方士兵吸血 + 注能2', () => {
  const g=g2(),p=g.players[0];
  const s=put(g,'v_infantry');
  g.resolveEffect(p,{kind:'fullMoonRuling'},null,null,0,true);
  assert.ok(s.keywords.includes('吸血'));
  assert.equal(p.enchantment,2);
});

test('黑市商人：手牌≥6费的牌消耗-2', () => {
  const g=g2(),p=g.players[0];
  const m=makeInstance('v_g38_8'); g._index.set(m.instanceId,m); g.enterBattle(p,m,'placed');
  const big=makeInstance('v_fire_elemental'); g._index.set(big.instanceId,big); p.hand.push(big.instanceId);
  const before=g.getDef(big).cost;
  assert.equal(g.costOf(p,big), Math.max(0,before-2));
});

test('猪灵蛮兵：每个敌方士兵消耗-1', () => {
  const g=g2(),p=g.players[0];
  const b=makeInstance('v_piglin_brute'); g._index.set(b.instanceId,b); g.enterBattle(p,b,'placed');
  put(g,'v_infantry','p2'); put(g,'v_infantry','p2');
  assert.equal(g.costOf(p,b), Math.max(0,(g.getDef(b).cost||0)-2));
});

test('军火库：扩张——本回合敌方死亡时抽牌标记', () => {
  const g=g2(),p=g.players[0];
  g.resolveEffect(p,{kind:'thisTurnDrawOnEnemyDeath'},null,null,0,true);
  assert.equal(p.drawOnEnemyDeathThisTurn,true);
});

test('隔墙有眼：其他玩家摸牌时你也摸等量', () => {
  const g=g2(),p=g.players[0];
  g.resolveEffect(p,{kind:'copyOtherPlayerDraw'},null,null,0,true);
  const before=p.hand.length;
  g.draw(g.players[1],2);
  assert.equal(p.hand.length,before+2);
});
