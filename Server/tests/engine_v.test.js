import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance, getCardDef } from '../engine/game_v.js';

function g2() {
  const g = new GameV({ players:[{id:'p1'},{id:'p2'}], seed:1 });
  g.beginEvents(); g.start(); return g;
}
// 造一个指定单位放入 p1 战场
function putUnit(g, defId, owner='p1') {
  const i = makeInstance(defId);
  g._index.set(i.instanceId, i);
  g.players.find(p=>p.id===owner).soldiers.push(i);
  return i;
}

test('防御顺序：绝对免疫 > 免疫 > 圣盾 > 抗性 > 护盾 > 血量', () => {
  const g = g2();
  // 普通单位：护盾8，抗性2，圣盾1
  const u = putUnit(g,'v_infantry'); // 基础2血，手动改
  u.hp = 100; u.maxHp=100; u.armor=8; u.resist=2; u.holyShield=1;
  // 圣盾优先：受5伤 → 圣盾挡下，护盾血量不变
  g.dealDamage({ amount:5, source:{type:'hero',playerId:'p2'}, target:{type:'unit',instanceId:u.instanceId}, tags:{} });
  assert.equal(u.holyShield,0); assert.equal(u.armor,8); assert.equal(u.hp,100);
  // 再受5伤：抗性-2 → 3，护盾8→5，血不变
  g.dealDamage({ amount:5, source:{type:'hero',playerId:'p2'}, target:{type:'unit',instanceId:u.instanceId}, tags:{noBlock:true} });
  assert.equal(u.armor,5); assert.equal(u.hp,100);
});

test('真伤绕过抗性与护盾，但被圣盾/免疫挡', () => {
  const g = g2();
  const u = putUnit(g,'v_infantry'); u.hp=100; u.maxHp=100; u.armor=8; u.resist=2;
  // 真伤5：绕过抗性护盾，扣5血
  g.dealDamage({ amount:5, source:{type:'spell',playerId:'p2'}, target:{type:'unit',instanceId:u.instanceId}, tags:{trueDamage:true}, fromSpell:true });
  assert.equal(u.armor,8); assert.equal(u.hp,95);
  // 圣盾挡真伤
  const u2 = putUnit(g,'v_infantry'); u2.hp=100; u2.maxHp=100; u2.holyShield=1;
  g.dealDamage({ amount:5, source:{type:'spell',playerId:'p2'}, target:{type:'unit',instanceId:u2.instanceId}, tags:{trueDamage:true}, fromSpell:true });
  assert.equal(u2.hp,100); assert.equal(u2.holyShield,0);
  // 免疫挡真伤
  const u3 = putUnit(g,'v_infantry'); u3.hp=100; u3.maxHp=100; u3.immune=true;
  g.dealDamage({ amount:5, source:{type:'spell',playerId:'p2'}, target:{type:'unit',instanceId:u3.instanceId}, tags:{trueDamage:true}, fromSpell:true });
  assert.equal(u3.hp,100);
  // 绝对真伤穿透免疫
  g.dealDamage({ amount:5, source:{type:'spell',playerId:'p2'}, target:{type:'unit',instanceId:u3.instanceId}, tags:{absoluteTrue:true}, fromSpell:true });
  assert.equal(u3.hp,95);
});

test('扰魔：法术伤害与非伤害都无效', () => {
  const g = g2();
  const u = putUnit(g,'v_infantry'); u.hp=100; u.maxHp=100; u.dispelMagic=true;
  g.dealDamage({ amount:5, source:{type:'spell',playerId:'p2'}, target:{type:'unit',instanceId:u.instanceId}, tags:{}, fromSpell:true });
  assert.equal(u.hp,100);
});

test('风怒打2下、每下独立反击', () => {
  const g = g2();
  const atk = putUnit(g,'v_infantry'); atk.hp=100; atk.maxHp=100; atk.attack=4; atk.keywords=['风怒']; atk.canAttackTurn=1;
  const def = putUnit(g,'v_infantry','p2'); def.hp=100; def.maxHp=100; def.attack=3;
  g.attack('p1', atk.instanceId, {type:'unit',instanceId:def.instanceId});
  assert.equal(def.hp, 100-8); // 4*2
  assert.equal(atk.hp, 100-6); // 反击3*2
});

test('连击：两次独立行动', () => {
  const g = g2();
  const atk = putUnit(g,'v_infantry'); atk.hp=100; atk.maxHp=100; atk.attack=2; atk.keywords=['连击']; atk.canAttackTurn=1; atk.extraActions=1;
  const d1 = putUnit(g,'v_infantry','p2'); d1.hp=100; d1.maxHp=100; d1.attack=0;
  const d2 = putUnit(g,'v_infantry','p2'); d2.hp=100; d2.maxHp=100; d2.attack=0;
  g.attack('p1', atk.instanceId, {type:'unit',instanceId:d1.instanceId});
  g.attack('p1', atk.instanceId, {type:'unit',instanceId:d2.instanceId});
  assert.equal(d1.hp,98); assert.equal(d2.hp,98);
  assert.equal(g.attack('p1', atk.instanceId, {type:'unit',instanceId:d1.instanceId}).ok,false);
});

test('嘲讽：必须攻击嘲讽单位', () => {
  const g = g2();
  const atk = putUnit(g,'v_infantry'); atk.attack=2; atk.canAttackTurn=1;
  const taunt = putUnit(g,'v_infantry','p2'); taunt.hp=100; taunt.maxHp=100; taunt.taunt=true; taunt.attack=0;
  const other = putUnit(g,'v_infantry','p2'); other.hp=100; other.maxHp=100; other.attack=0;
  const r = g.attack('p1', atk.instanceId, {type:'unit',instanceId:other.instanceId});
  assert.equal(r.ok,false);
  assert.match(r.error,/嘲讽/);
});

test('永续抗性不消耗', () => {
  const g = g2();
  const u = putUnit(g,'v_infantry'); u.hp=100; u.maxHp=100; u.resist=3;
  g.dealDamage({ amount:5, source:{type:'hero',playerId:'p2'}, target:{type:'unit',instanceId:u.instanceId}, tags:{noBlock:true} });
  assert.equal(u.hp,98);
  g.dealDamage({ amount:5, source:{type:'hero',playerId:'p2'}, target:{type:'unit',instanceId:u.instanceId}, tags:{noBlock:true} });
  assert.equal(u.hp,96);
  assert.equal(u.resist,3); // 不消耗
});

test('载荷减少立即检查结晶', () => {
  const g = g2();
  const p = g.players[0];
  p.crystalBox=10; p.crystal=10;
  g.changeCrystalBox(p,-1);
  assert.equal(p.crystalBox,9);
  assert.equal(p.crystal,9);
});

test('首轮后手补偿与轮次魔能', () => {
  const g = new GameV({ players:[{id:'p1'},{id:'p2'},{id:'p3'}], seed:1 });
  g.beginEvents(); g.start();
  assert.deepEqual(g.players.map(p=>p.crystal), [3,4,5]);
  g.endTurn('p1'); g.endTurn('p2'); g.endTurn('p3');
  assert.equal(g.round,2);
  assert.equal(g.currentPlayer.id,'p1');
  assert.equal(g.players[0].crystal,4); // p1 第2轮刷新
  g.endTurn('p1'); assert.equal(g.players[1].crystal,4); // p2 刷新
  g.endTurn('p2'); assert.equal(g.players[2].crystal,4); // p3 刷新，补偿消失
});
