import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第2批-生命火花：抽1张法术牌', () => {
  const g=g2(),p=g.players[0],before=p.hand.length;
  g.resolveEffect(p,{kind:'draw',amount:1,type:'spell'},null,null,0,true);
  assert.equal(p.hand.length,before+1);
  assert.equal(g.getDef(g.cardInstance(p.hand.at(-1))).type,'spell');
});

test('第2批-幸运币：获得1结晶', () => {
  const g=g2(),p=g.players[0];const c=p.crystal;
  g.resolveEffect(p,{kind:'gainCrystal',amount:1},null,null,0,true);
  assert.equal(p.crystal,c+1);
});

test('第2批-坚守不退：15护甲+过载4', () => {
  const g=g2(),p=g.players[0];
  // 护甲给英雄：需传英雄目标
  g.applyEffectList(p,[{kind:'gainArmor',amount:15},{kind:'overload',amount:4}],
    {type:'hero',playerId:p.id},null,0,true);
  const eq=p.equipment.armor;
  assert.ok(eq && eq.armor===15, `护甲应15，实际 ${eq?.armor}`);
  assert.equal(p.overloadNext,4);
});

test('第2批-蛛魔集群守卫：嘲讽+战吼克隆2次', () => {
  const g=g2(),p=g.players[0];
  const w=makeInstance('v_web_guard');g._index.set(w.instanceId,w);g.enterBattle(p,w,'placed');
  assert.ok(p.soldiers.find(s=>s.defId==='v_web_guard').taunt);
  const n=p.soldiers.length;g.trigger('battlecry',w,{});
  assert.equal(p.soldiers.length,n+2);
});

test('第2批-活化纪念碑：圣盾+复生', () => {
  const g=g2(),p=g.players[0];
  const m=makeInstance('v_animated_monument');g._index.set(m.instanceId,m);g.enterBattle(p,m,'placed');
  assert.ok(m.holyShield>=1);assert.equal(m.reborn,true);
});

test('第2批-末日预言者：回合开始消灭所有士兵', () => {
  const g=g2();const d=put(g,'v_doom_sayer');const f=put(g,'v_infantry','p2');
  g.trigger('turnStart',d,{});
  assert.equal(f.removed||false,true);
});

test('第2批-火球术：造成6伤害', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');f.hp=20;f.maxHp=20;
  g.resolveEffect(p,{kind:'damage',amount:6,target:'unit_or_hero'},
    {type:'unit',instanceId:f.instanceId},null,0,true);
  assert.equal(f.hp,14);
});

test('第2批-抉择-苦楝骑士亡语发现', () => {
  const g=g2();const k=put(g,'v_linden_knight');const p=g.players[0];
  const before=p.hand.length;
  g.trigger('deathrattle',k,{choice:0});
  assert.ok(p.hand.length>before);
});
