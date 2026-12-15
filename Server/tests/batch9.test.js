import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第9批-闪回：抽上次用的牌', () => {
  const g=g2(),p=g.players[0];
  // 无记录时退化为抽1
  const n=p.hand.length;
  g.resolveEffect(p,{kind:'drawLastUsed'},null,null,0,true);
  assert.equal(p.hand.length,n+1);
});

test('第9批-时空提速：快进轮次+过载3', () => {
  const g=g2(),p=g.players[0];const r=g.round;
  g.applyEffectList(p,[{kind:'fastForwardRound'},{kind:'overload',amount:3}],null,null,0,true);
  assert.ok(g.round>r);assert.equal(p.overloadNext,3);
});

test('第9批-时间扭曲者：条件伤害buff', () => {
  const g=g2(),p=g.players[0];const t=put(g,'v_b26_8');
  const w=put(g,'v_infantry');w.hp=1; // 有受伤友军
  g.trigger('battlecry',t,{});
  assert.ok(t.attack>=2);
});

test('第9批-钟楼机器人：战吼攻击最低血+圣盾', () => {
  const g=g2(),p=g.players[0];
  const t=makeInstance('v_b27_1');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  const f=put(g,'v_infantry','p2');f.hp=20;f.maxHp=20;
  assert.ok(t.holyShield>=1);
  g.trigger('battlecry',t,{});
  assert.ok(f.hp<20);
});

test('第9批-时间屏障：英雄扰魔3回合', () => {
  const g=g2(),p=g.players[0];
  g.resolveEffect(p,{kind:'heroDispel',turns:3},null,null,0,true);
  assert.equal(p.heroDispel,3);
});

test('第9批-紊乱时波干扰：自伤5抽2', () => {
  const g=g2(),p=g.players[0];const hp=p.hp,n=p.hand.length;
  g.applyEffectList(p,[{kind:'selfDamage',amount:5},{kind:'draw',amount:2}],null,null,0,true);
  assert.equal(p.hp,hp-5);assert.equal(p.hand.length,n+2);
});

test('第9批-金袍亲卫：嘲讽+3护甲', () => {
  const g=g2(),p=g.players[0];
  const t=makeInstance('v_b28_5');g._index.set(t.instanceId,t);g.enterBattle(p,t,'placed');
  g.trigger('battlecry',t,{});
  assert.ok(t.taunt);
  assert.ok(p.equipment.armor?.armor===3);
});

test('第9批-严酷寒冬：AOE2+抽2', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');f.hp=20;f.maxHp=20;
  const n=p.hand.length;
  g.applyEffectList(p,[{kind:'aoeDamage',amount:2,scope:'enemyAll'},{kind:'draw',amount:2}],null,null,0,true);
  assert.equal(f.hp,18);assert.equal(p.hand.length,n+2);
});

test('第9批-亡者进军：从弃牌堆复活1/2/3费士兵各1', () => {
  const g=g2(),p=g.players[0];
  // 弃牌堆准备 1/2/3 费士兵各一张
  for (const cost of [1,2,3]) {
    const c = makeInstance('v_infantry');
    g._index.set(c.instanceId, c);
    c.costOverride = cost;
    g.discard.push(c);
  }
  const n=p.soldiers.length;
  g.resolveEffect(p,{kind:'reviveByCost',costs:[1,2,3]},null,null,0,true);
  assert.equal(p.soldiers.length,n+3);
});

test('第9批-北境守护：回合结束buff', () => {
  const g=g2(),p=g.players[0];const t=put(g,'v_b28_10');const hp=t.hp,atk=t.attack;
  g.trigger('turnEnd',t,{});
  assert.equal(t.hp,hp+3);assert.equal(t.attack,atk+3);
});
