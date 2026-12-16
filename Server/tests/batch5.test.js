import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';

function g2(){const g=new GameV({players:[{id:'p1'},{id:'p2'}],seed:1});g.beginEvents();g.start();return g;}
function put(g,id,owner='p1'){const i=makeInstance(id);g._index.set(i.instanceId,i);g.players.find(p=>p.id===owner).soldiers.push(i);return i;}

test('第5批-沉默：移除词条', () => {
  const g=g2();const t=put(g,'v_temple_knight','p2');t.taunt=true;t.holyShield=1;
  g.resolveEffect(g.players[0],{kind:'silence',target:'unit'},{type:'unit',instanceId:t.instanceId},null,0,true);
  assert.equal(t.keywords.length,0);assert.equal(t.holyShield,0);
});

test('第5批-聚戎：获得2载荷', () => {
  const g=g2(),p=g.players[0];const b=p.crystalBox;
  g.resolveEffect(p,{kind:'gainCrystalBox',amount:2},null,null,0,true);
  assert.equal(p.crystalBox,b+2);
});

test('第5批-霜绽放：2结晶+过载2', () => {
  const g=g2(),p=g.players[0];p.crystal=3;const c=p.crystal;
  g.applyEffectList(p,[{kind:'gainCrystal',amount:2},{kind:'overload',amount:2}],null,null,0,true);
  assert.equal(p.crystal,Math.min(p.crystalBox,c+2));assert.equal(p.overloadNext,2);
});

test('第5批-发明家：战吼摸1张', () => {
  const g=g2(),p=g.players[0];const inv=put(g,'v_inventor');const n=p.hand.length;
  g.trigger('battlecry',inv,{});
  assert.equal(p.hand.length,n+1);
});

test('第5批-新兵/持盾卫兵/岩石暴怒者：嘲讽', () => {
  const g=g2(),p=g.players[0];
  for(const id of ['v_recruit','v_shield_guard','v_rock_rager']){
    const i=makeInstance(id);g._index.set(i.instanceId,i);g.enterBattle(p,i,'placed');
    assert.ok(i.taunt,`${id} 应有嘲讽`);
  }
});

test('第5批-海德拉：战吼注能2', () => {
  const g=g2(),p=g.players[0];const h=put(g,'v_hydra');
  g.trigger('battlecry',h,{});
  assert.equal(p.enchantment,2);
});

test('第5批-死亡之翼：弃手牌+消灭所有士兵', () => {
  const g=g2(),p=g.players[0];const d=put(g,'v_deathwing');const f=put(g,'v_infantry','p2');
  g.trigger('battlecry',d,{});
  assert.equal(p.hand.length,0);
  assert.ok(g.discard.includes(f));
});

test('第5批-碾压墙：消灭攻击最高和最后', () => {
  const g=g2(),p=g.players[0];
  const a=put(g,'v_infantry','p2');a.attack=5;
  const b=put(g,'v_infantry','p2');b.attack=1;
  g.applyEffectList(p,[{kind:'destroyHighestAttack'},{kind:'destroyLast'}],null,null,0,true);
  assert.ok(g.discard.includes(a));
  assert.ok(g.discard.includes(b));
});
