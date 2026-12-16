import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第4批-斩杀：消灭1个士兵', () => {
  const g=g2(),p=g.players[0];const f=put(g,'v_infantry','p2');
  g.resolveEffect(p,{kind:'destroy',target:'unit'},{type:'unit',instanceId:f.instanceId},null,0,true);
  assert.ok(!g.players[1].soldiers.includes(f));
  assert.ok(g.discard.includes(f));
});

test('第4批-真言术破：只消灭受伤士兵', () => {
  const g=g2(),p=g.players[0];
  const healthy=put(g,'v_infantry','p2');healthy.hp=healthy.maxHp;
  const hurt=put(g,'v_infantry','p2');hurt.hp=hurt.maxHp-1;
  g.resolveEffect(p,{kind:'destroy',onlyWounded:true,target:'unit'},{type:'unit',instanceId:healthy.instanceId},null,0,true);
  assert.ok(g.players[1].soldiers.includes(healthy));
  g.resolveEffect(p,{kind:'destroy',onlyWounded:true,target:'unit'},{type:'unit',instanceId:hurt.instanceId},null,0,true);
  assert.ok(g.discard.includes(hurt));
});

test('第4批-寒冰护体：奥秘触发获8护甲', () => {
  const g=g2(),p=g.players[0];
  g.applyEffectList(p,[{kind:'gainArmor',amount:8,target:'hero'}],{type:'hero',playerId:p.id},null,0,true);
  assert.ok(p.equipment.armor?.armor===8);
});

test('第4批-锈蚀魔种：休眠3轮', () => {
  const g=g2(),p=g.players[0];const r=makeInstance('v_rusted_seed');g._index.set(r.instanceId,r);g.enterBattle(p,r,'placed');
  assert.ok(r.dormant>0);
});

test('第4批-狂怒野蛮人：横扫II被动', () => {
  const g=g2(),p=g.players[0];const r=makeInstance('v_rage_barbarian');g._index.set(r.instanceId,r);g.enterBattle(p,r,'placed');
  assert.ok(g.getDef(r).passive?.sweep===2||r.keywords.includes('横扫II'));
});

test('第4批-自动机兵充能：被动注能1', () => {
  const g=g2(),p=g.players[0];const a=makeInstance('v_auto_charge');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');
  assert.equal(g.getDef(a).passive?.enchant,1);
});

test('第4批-落井下石：只打受伤敌人3点', () => {
  const g=g2(),p=g.players[0];
  const h=put(g,'v_infantry','p2');h.hp=20;h.maxHp=20;
  const hu=put(g,'v_infantry','p2');hu.hp=20;hu.maxHp=20;hu.hp=15;
  g.resolveEffect(p,{kind:'aoeDamage',amount:3,scope:'enemyAll',onlyWounded:true},null,null,0,true);
  assert.equal(h.hp,20); // 满血不被打
  assert.equal(hu.hp,12);
});
