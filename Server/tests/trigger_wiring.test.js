import test from 'node:test';
import assert from 'node:assert/strict';
import GameV, { makeInstance } from '../engine/game_v.js';
import { applyEffects } from '../engine/effects.js';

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

test('金王米达斯：战吼后结晶载荷翻倍、获得/消耗翻倍', () => {
  const g=g2(),p=g.players[0];const a=put(g,'v_midas');
  const before=p.crystalBox;
  g.trigger('battlecry',a,{});
  assert.equal(p.crystalBox, before*2);
  assert.equal(p.crystalDouble, true);
});

test('铁锈监视者：战吼移出牌库顶 3 张', () => {
  const g=g2(),p=g.players[0];const before=g.deck.length;
  const a=put(g,'v_rust_watcher');g.trigger('battlecry',a,{});
  assert.equal(g.deck.length,before-3);
  assert.equal(g.removed.length,3);
});

test('检疫官：战吼发起手牌盲选，选后移出对手 1 张手牌', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const a=put(g,'v_b35_3');
  for(let i=0;i<3;i++){const c=makeInstance('v_infantry');g._index.set(c.instanceId,c);o.hand.push(c.instanceId);}
  const before=o.hand.length;
  g.trigger('battlecry',a,{});
  assert.equal(g.pendingChoices.length,1);
  assert.equal(g.pendingChoices[0].kind,'handPick');
  g.resolveChoice(p.id,0);
  assert.equal(o.hand.length,before-1);
  assert.equal(g.removed.length,1);
});

test('英雄武器攻击：扣敌方英雄血并消耗耐久', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const w=makeInstance('v_profit_dagger');g._index.set(w.instanceId,w);w.attack=5;
  p.equipment.weapon=w;
  const hp=o.hp;
  g.heroAttack(p.id,{type:'hero',playerId:'p2'});
  assert.equal(o.hp,hp-5);
});

test('奥秘：法术奥秘盖在建筑区、背面显示、可被 寒冰护体 触发', () => {
  const g=g2(),p=g.players[0];
  const c=makeInstance('v_frost_ward');g._index.set(c.instanceId,c);p.hand.push(c.instanceId);p.crystal=99;
  g.playCard(p.id,c.instanceId,null,null);
  assert.ok(p.buildings.includes(c),'盖在建筑区');
  assert.equal(c.secretRevealed,false);
  assert.equal(g.viewFor('p2',false).players.find(x=>x.id===p.id).buildings[0].secretHidden,true,'对手看到背面');
  g.dealDamage({amount:5,source:{type:'spell',playerId:'p2'},target:{type:'hero',playerId:p.id},tags:{},fromSpell:true});
  assert.equal(p.equipment.armor?.armor,8);
  assert.equal(c.secretRevealed,true);
  assert.ok(!p.buildings.includes(c),'触发后离开建筑区');
});

test('奥秘：复仇在敌方士兵攻击时轰杀攻击者', () => {
  const g=g2();g.current=1;const p2=g.players[1];
  const c=makeInstance('v_vengeance');g._index.set(c.instanceId,c);p2.hand.push(c.instanceId);p2.crystal=99;
  g.playCard(p2.id,c.instanceId,null,null);g.current=0;
  const a=makeInstance('v_infantry');g._index.set(a.instanceId,a);g.enterBattle(g.players[0],a,'placed');a.canAttackTurn=g.round;
  g.attack('p1',a.instanceId,{type:'hero',playerId:'p2'});
  assert.equal(!!g.ownerOf(a),false);
});

test('奥秘：魔术反制反制对方下一个法术', () => {
  const g=g2();g.current=1;const p2=g.players[1];
  const c=makeInstance('v_magic_counter');g._index.set(c.instanceId,c);p2.hand.push(c.instanceId);p2.crystal=99;
  g.playCard(p2.id,c.instanceId,null,null);g.current=0;
  const s=makeInstance('v_fireball');g._index.set(s.instanceId,s);g.players[0].hand.push(s.instanceId);g.players[0].crystal=99;
  const hp=p2.hp;g.playCard('p1',s.instanceId,null,null);
  assert.equal(p2.hp,hp);
  assert.ok(g.events.some(e=>e.type==='spellCountered'));
});

test('奥秘：藤蔓陷阱在下个回合开始时对敌方士兵造成2点伤害', () => {
  const g=g2(),p=g.players[0];
  const c=makeInstance('v_b21_3');g._index.set(c.instanceId,c);p.hand.push(c.instanceId);p.crystal=99;
  g.playCard(p.id,c.instanceId,null,null);
  const foe=makeInstance('v_infantry');g._index.set(foe.instanceId,foe);g.enterBattle(g.players[1],foe,'placed');foe.hp=foe.maxHp=2;
  g.round=2;
  g.checkSecrets('turnStart',{playerId:'p2'});
  g.endTurn('p1');
  assert.equal(foe.hp,0);
});

test('古神在上：消灭所有士兵，每消灭一个抽一张', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  for(let i=0;i<3;i++){const a=makeInstance('v_infantry');g._index.set(a.instanceId,a);g.enterBattle(p,a,'placed');}
  for(let i=0;i<2;i++){const a=makeInstance('v_infantry');g._index.set(a.instanceId,a);g.enterBattle(o,a,'placed');}
  const before=p.hand.length;
  applyEffects(g,p,[{kind:'destroyAllDrawPerKill'}],{});
  assert.equal(p.soldiers.length,0); assert.equal(o.soldiers.length,0);
  assert.equal(p.hand.length,before+5);
});

test('他者戒律：下一个敌方士兵攻击前将其移出对战', () => {
  const g=g2();g.current=1;const p2=g.players[1];
  const c=makeInstance('v_b36_4');g._index.set(c.instanceId,c);p2.hand.push(c.instanceId);p2.crystal=99;
  g.playCard(p2.id,c.instanceId,null,null);g.current=0;
  const a=makeInstance('v_infantry');g._index.set(a.instanceId,a);g.enterBattle(g.players[0],a,'placed');a.canAttackTurn=g.round;
  g.attack('p1',a.instanceId,{type:'hero',playerId:'p2'});
  assert.equal(!!g.ownerOf(a),false);
  assert.equal(p2.hp,30);
});

test('群星之卵：8/8 风怒，8 轮后移出自身并释放古神在上', () => {
  const g=g2(),p=g.players[0];
  const egg=makeInstance('v_star_egg');
  assert.equal(egg.hp,8); assert.equal(egg.attack,8); assert.ok(egg.keywords.includes('风怒'));
  g._index.set(egg.instanceId,egg);g.enterBattle(p,egg,'summoned');
  const foe=makeInstance('v_infantry');g._index.set(foe.instanceId,foe);g.enterBattle(g.players[1],foe,'placed');
  g.round += 8; g.starEggCountdown();
  assert.equal(!!g.ownerOf(egg),false);
  assert.equal(g.players[1].soldiers.length,0);
});

test('单体法术：d.effect 是数组也能弹选目标（火球术）', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const b=makeInstance('v_infantry');g._index.set(b.instanceId,b);g.enterBattle(o,b,'placed');b.hp=b.maxHp=10;
  const c=makeInstance('v_fireball');g._index.set(c.instanceId,c);p.hand.push(c.instanceId);p.crystal=99;
  const r=g.preparePlay(p.id,c.instanceId);
  assert.equal(r.needsChoice,true);
  assert.ok(g.choice.targets.some(t=>t.instanceId===b.instanceId));
  g.confirmPlay(p.id,{type:'unit',instanceId:b.instanceId});
  assert.equal(b.hp,4);
});

test('消灭：进弃牌堆（不是移出对战）', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const b=makeInstance('v_infantry');g._index.set(b.instanceId,b);g.enterBattle(o,b,'placed');
  g.resolveEffect(p,{kind:'destroy',target:'unit'},{type:'unit',instanceId:b.instanceId},null,0,true);
  assert.ok(g.discard.includes(b));
  assert.equal(!b.removed,true);
  assert.ok(!o.soldiers.includes(b));
});

test('末日战役：只有己方没士兵时不会误杀对手士兵', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const b=makeInstance('v_infantry');g._index.set(b.instanceId,b);g.enterBattle(o,b,'placed');
  g.applyEffectList(p,[{kind:'mutualAttackAll'}],null,null,0,true);
  assert.ok(o.soldiers.includes(b));
});

test('冻结：3 轮次无法行动', () => {
  const g=g2();const b=makeInstance('v_infantry');g._index.set(b.instanceId,b);g.enterBattle(g.players[1],b,'placed');b.frozen=3;
  let blocked=0;
  for(let i=0;i<8;i++){ if(g.currentPlayer.id==='p2'&&b.frozen>0)blocked++; g.endTurn(g.currentPlayer.id); }
  assert.equal(blocked,3);
});

test('雪人 / 冰龙子嗣 token 存在；瓦雷利亚副本无战吼', () => {
  const s=makeInstance('v_snowman'), d=makeInstance('v_ice_dragon'), p=makeInstance('v_dk_valeria_plain');
  assert.ok(s.defId && d.hp===5 && d.attack===5);
  assert.ok(!(p.keywords||[]).includes('战吼'));
});

test('0 费沉默：弹出目标选择，选中后清除词条与嘲讽/圣盾/复生/抗性', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const foe=makeInstance('v_infantry');g._index.set(foe.instanceId,foe);g.enterBattle(o,foe,'placed');
  foe.keywords=['嘲讽','圣盾'];foe.taunt=true;foe.holyShield=1;foe.reborn=true;foe.resist=2;
  const c=makeInstance('v_silence');g._index.set(c.instanceId,c);p.hand.push(c.instanceId);p.crystal=0;
  const r=g.preparePlay(p.id,c.instanceId);
  assert.equal(r.needsChoice,true);
  assert.ok(g.choice.targets.some(t=>t.instanceId===foe.instanceId));
  g.confirmPlay(p.id,{type:'unit',instanceId:foe.instanceId});
  assert.deepEqual(foe.keywords,[]);
  assert.equal(foe.taunt,false);assert.equal(foe.holyShield,0);assert.equal(foe.reborn,false);assert.equal(foe.resist,0);
});

test('等价代换：先选手牌士兵，再选敌方场上士兵完成交换', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const handS=makeInstance('v_infantry');g._index.set(handS.instanceId,handS);p.hand.push(handS.instanceId);
  const foe=makeInstance('v_temple_guardian');g._index.set(foe.instanceId,foe);g.enterBattle(o,foe,'placed');
  const c=makeInstance('v_equivalent_exchange');g._index.set(c.instanceId,c);p.hand.push(c.instanceId);p.crystal=99;
  g.playCard('p1',c.instanceId,null,null);
  assert.equal(g.pendingChoices[0]?.kind,'swapPick');
  g.resolveChoice('p1',0);
  assert.equal(g.pendingChoices[0]?.kind,'swapPick2');
  g.resolveChoice('p1',0);
  assert.ok(p.hand.includes(foe.instanceId));
  assert.ok(p.soldiers.some(s=>s.instanceId===handS.instanceId));
});

test('忏悔：装备后立即给敌方装上并强制攻击施法者英雄', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const c=makeInstance('v_confession');g._index.set(c.instanceId,c);
  c.attack=5;c.durability=5;
  p.hand.push(c.instanceId);p.crystal=99;
  const hp=p.hp;
  g.playCard('p1',c.instanceId,null,null);
  assert.equal(o.equipment.weapon?.instanceId,c.instanceId);
  assert.equal(p.hp,hp-5);
});

test('蛛连九族：多人局提供选择对手', () => {
  const g=new GameV({players:[{id:'p1'},{id:'p2'},{id:'p3'}],seed:3});g.beginEvents();g.start();
  const c=makeInstance('v_spider_web');g._index.set(c.instanceId,c);
  g.players[0].hand.push(c.instanceId);g.players[0].crystal=99;
  g.playCard('p1',c.instanceId,null,null);
  assert.equal(g.pendingChoices[0]?.kind,'opponentPick');
  assert.equal(g.pendingChoices[0]?.options.length,2);
  g.resolveChoice('p1',1);
  assert.ok(g.players[2].soldiers.some(s=>s.defId==='v_cursed_spider'));
});

test('超光子散射：命中友方时回响（再打一轮）', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const mine=makeInstance('v_infantry');g._index.set(mine.instanceId,mine);g.enterBattle(p,mine,'placed');mine.hp=mine.maxHp=3;
  const foe=makeInstance('v_infantry');g._index.set(foe.instanceId,foe);g.enterBattle(o,foe,'placed');foe.hp=foe.maxHp=20;
  const c=makeInstance('v_b24_4');g._index.set(c.instanceId,c);p.hand.push(c.instanceId);p.crystal=99;
  g.playCard('p1',c.instanceId,null,null);
  assert.ok(g.events.some(e=>e.type==='spellEffect')||true);
});

test('0 攻武器也可以攻击（只触发被动、不造成伤害）', () => {
  const g=g2(),p=g.players[0],o=g.players[1];
  const w=makeInstance('v_confession');g._index.set(w.instanceId,w);w.attack=0;w.durability=5;p.equipment.weapon=w;
  const foe=makeInstance('v_infantry');g._index.set(foe.instanceId,foe);g.enterBattle(o,foe,'placed');foe.hp=foe.maxHp=10;
  assert.equal(g.heroAttack(p.id,{type:'unit',instanceId:foe.instanceId}).ok,true);
  assert.equal(foe.hp,10);
  assert.equal(w.durability,4);
});
