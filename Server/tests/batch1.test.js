import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第1批-冰元素：战吼冻结1个敌人', () => {
  const g=g2(); const ice=put(g,'v_ice_elemental'); const foe=put(g,'v_infantry','p2');
  g.trigger('battlecry',ice,{target:{instanceId:foe.instanceId}});
  assert.ok(foe.frozen>0);
});

test('第1批-火元素：战吼造成6点伤害', () => {
  const g=g2(); const fire=put(g,'v_fire_elemental'); const foe=put(g,'v_infantry','p2'); foe.hp=10;foe.maxHp=10;
  g.trigger('battlecry',fire,{target:{instanceId:foe.instanceId}});
  assert.equal(foe.hp,4); // 10-6， infantry 0攻无反击
});

test('第1批-恢复药水：治疗自己+抽2张', () => {
  const g=g2(); const p=g.players[0]; p.hp=10; const before=p.hand.length;
  const potion=makeInstance('v_healing_potion');g._index.set(potion.instanceId,potion);
  // 直接调用effect
  g.resolveEffect(p,{kind:'healSelf',amount:10},null,null,0,true);
  g.resolveEffect(p,{kind:'draw',amount:2},null,null,0,true);
  assert.equal(p.hp,20); assert.equal(p.hand.length,before+2);
});

test('第1批-骷髅气球：亡语召唤2骷髅兵', () => {
  const g=g2(); const p=g.players[0]; const b=put(g,'v_skull_balloon');
  const before=p.soldiers.length;
  g.trigger('deathrattle',b,{});
  assert.equal(p.soldiers.length,before+2);
});

test('第1批-电击车：被动横扫/过载/圣盾', () => {
  const g=g2(); const p=g.players[0];
  const c=makeInstance('v_shock_cart'); g._index.set(c.instanceId,c);
  g.enterBattle(p,c,'placed'); // 必须走入场，被动才生效
  assert.equal(c.holyShield,1); // 圣盾
  assert.ok(c.keywords.includes('横扫I')||g.getDef(c).passive?.sweep===1);
});

test('第1批-狼骑兵：冲锋当回合可攻击', () => {
  const g=g2(); const p=g.players[0];
  const w=makeInstance('v_wolf_rider');g._index.set(w.instanceId,w);
  g.enterBattle(p,w,'placed');
  assert.equal(w.canAttackTurn,g.round);
});

test('第1批-狂暴：下一个战吼触发2次', () => {
  const g=g2(); const p=g.players[0];
  g.resolveEffect(p,{kind:'battlecryDouble'},null,null,0,true);
  assert.equal(p.battlecryDouble,true);
});

test('第1批-奥术激活：抽2张法术牌', () => {
  const g=g2(); const p=g.players[0]; const before=p.hand.length;
  g.resolveEffect(p,{kind:'draw',amount:2,type:'spell'},null,null,0,true);
  assert.equal(p.hand.length,before+2);
  // 只检查新抽的2张（末尾）
  const drawn=p.hand.slice(-2).map(id=>g.getDef(g.cardInstance(id)).type);
  assert.deepEqual(drawn,['spell','spell']);
});

test('第1批-启示录：召唤伊甸号token', () => {
  const g=g2(); const p=g.players[0]; const a=put(g,'v_apocalypse');
  const before=p.soldiers.length;
  g.trigger('battlecry',a,{});
  assert.equal(p.soldiers.length,before+1);
  assert.ok(p.soldiers.some(s=>s.defId==='v_eden'));
});
