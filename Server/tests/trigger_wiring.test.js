import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:3});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.enterBattle(g.players.find(p=>p.id===owner),i,'placed');return i;}

test('onAttack：神庙守护者攻击后 +2/+2', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_temple_guardian');a.canAttackTurn=g.round;
  const foe=put(g,'v_infantry','p2');foe.hp=foe.maxHp=10;
  g.attack(p.id,a.instanceId,{type:'unit',instanceId:foe.instanceId});
  assert.equal(a.attack,5); // 3→5
});

test('onKill：饥饿的翼手龙击杀后抽1', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_b22_2');a.hp=a.maxHp=9;a.attack=a.baseAttack=5;a.canAttackTurn=g.round;
  const foe=put(g,'v_infantry','p2');foe.hp=foe.maxHp=1;
  const before=p.hand.length;
  g.attack(p.id,a.instanceId,{type:'unit',instanceId:foe.instanceId});
  assert.equal(p.hand.length,before+1);
});

test('onDamaged：苦行僧受击后主人抽1', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_ascetic');const foe=put(g,'v_infantry','p2');foe.attack=foe.baseAttack=1;
  const before=p.hand.length;
  g.dealDamage({amount:1,source:{type:'unit',instanceId:foe.instanceId},target:{type:'unit',instanceId:a.instanceId},tags:{}});
  assert.equal(p.hand.length,before+1);
});

test('onAnyCardPlayed：南十字星出牌后 +2/+2', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_southern_cross');p.crystal=99;
  const c=makeInstance('v_infantry');g._index.set(c.instanceId,c);p.hand.push(c.instanceId);
  g.playCard(p.id,c.instanceId,null,null);
  assert.equal(a.attack,4); assert.equal(a.hp,4);
});

test('onKill：时空追猎者杀敌后英雄 -2', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_b26_1');a.attack=a.baseAttack=9;a.canAttackTurn=g.round;
  const foe=put(g,'v_infantry','p2');foe.hp=foe.maxHp=1;
  const hp=p.hp;
  g.attack(p.id,a.instanceId,{type:'unit',instanceId:foe.instanceId});
  assert.equal(p.hp,hp-2);
});

test('keywords 修复：异鬼不再自带扰魔', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_b29_7');
  assert.equal(!!a.dispelMagic, false);
});
