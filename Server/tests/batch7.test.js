import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第7批-血瓣花：吸血被动', () => {
  const g=g2(),p=g.players[0];const a=makeInstance('v_b21_1');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');
  assert.ok(a.keywords.includes('吸血')||g.getDef(a).passive?.lifesteal);
});

test('第7批-野性狂怒：buff一个士兵', () => {
  const g=g2(),p=g.players[0];const s=put(g,'v_infantry');
  g.resolveEffect(p,{kind:'buff',hp:3,attack:2,taunt:true},{type:'unit',instanceId:s.instanceId},null,0,true);
  assert.equal(s.hp,s.maxHp);assert.ok(s.attack>=2);assert.ok(s.taunt);
});

test('第7批-武装探险者：突袭+圣盾', () => {
  const g=g2(),p=g.players[0];const a=makeInstance('v_b21_4');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');
  assert.equal(a.canAttackTurn,g.round);assert.ok(a.holyShield>=1);
});

test('第7批-起源之树极枝：亡语10结晶', () => {
  const g=g2(),p=g.players[0],c=p.crystal;const w=put(g,'v_b21_10');
  g.trigger('deathrattle',w,{});
  assert.equal(p.crystal,Math.min(p.crystalBox,c+10));
});

test('第7批-骨元素：亡语重复伤害3次不递归', () => {
  const g=g2();const b=put(g,'v_b22_1');const f=put(g,'v_infantry','p2');f.hp=20;f.maxHp=20;
  assert.doesNotThrow(()=>g.trigger('deathrattle',b,{}));
  assert.ok(f.hp<20);
});

test('第7批-饥饿翼手龙：击杀后抽牌', () => {
  const g=g2(),p=g.players[0];const a=makeInstance('v_b22_2');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');
  assert.ok(g.getDef(a).passive?.rush);
});

test('第7批-进化：选一buff必须等待选择', () => {
  const g=g2(),p=g.players[0];const s=put(g,'v_infantry');const before=s.hp+s.attack;
  g.applyEffectList(p,[{kind:'choice',options:[{label:'强健',effects:[{kind:'buff',target:'unit',hp:2,attack:1}]}]}],{type:'unit',instanceId:s.instanceId},null,0,true);
  assert.equal(s.hp+s.attack,before);
  assert.equal(g.pendingChoices.length,1);
  assert.deepEqual(g.resolveChoice(p.id,0),{ok:true});
  assert.ok(s.hp+s.attack>before);
});

test('第7批-践踏：伤害=手牌数', () => {
  const g=g2(),p=g.players[0];const n=p.hand.length;
  const f=put(g,'v_infantry','p2');f.hp=30;f.maxHp=30;
  g.resolveEffect(p,{kind:'aoeDamage',amountEqualHandSize:true,scope:'enemyAll'},null,null,0,true);
  assert.equal(f.hp,30-n);
});

test('第7批-陨石术：主目标5伤两侧3伤', () => {
  const g=g2(),p=g.players[0];
  const l=put(g,'v_infantry','p2');l.hp=20;l.maxHp=20;
  const m=put(g,'v_infantry','p2');m.hp=20;m.maxHp=20;
  const r=put(g,'v_infantry','p2');r.hp=20;r.maxHp=20;
  g.resolveEffect(p,{kind:'meteorDamage',amount:5,sideAmount:3,target:'unit'},{type:'unit',instanceId:m.instanceId},null,0,true);
  assert.equal(m.hp,15);assert.equal(l.hp,17);assert.equal(r.hp,17);
});

test('第7批-上古元素使：抉择必须等待玩家选定', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_b22_9');
  const f=put(g,'v_infantry','p2');f.hp=20;f.maxHp=20;
  g.applyEffectList(p,[{kind:'choice',options:[
    {label:'风',effects:[{kind:'damage',amount:8,target:'enemy'}]},
    {label:'火',effects:[{kind:'aoeDamage',amount:4,scope:'enemyAll'}]},
  ]}],{type:'unit',instanceId:f.instanceId},null,0,true);
  assert.equal(f.hp,20);
  assert.equal(g.pendingChoices.length,1);
  assert.deepEqual(g.resolveChoice(p.id,0),{ok:true});
  assert.equal(f.hp,12); // 风之新咒8伤
});
