import test from 'node:test';
import assert from 'node:assert/strict';
import { makeInstance, ALL_CARDS, getCardDef } from '../engine/game_v.js';
import { CARD_DEFS } from '../engine/card_defs.js';
import { scenario, put, hand, play, settle, unit, assertZones } from './helpers/card_scenario.js';

// 期望值来自卡面/用户裁定，不能从待测效果对象生成期望数值。
for (const [id, amount, hero] of [
  ['v_arcane_nova',1,true], ['v_flame_storm',5,false],
  ['v_cry_for_letting_go',3,false], ['v_undermine',3,false],
  ['v_b28_6',2,true], ['v_b29_6',3,false], ['v_add_bloodcliff',3,false],
]) test(`卡面范围：${id} 仅伤害敌方${hero?'及英雄':''}`, () => {
  const g=scenario(9,4), own=g.players[0].soldiers.map(s=>s.hp);
  play(g,id);
  assert.deepEqual(g.players[0].soldiers.map(s=>s.hp),own);
  for(const p of g.players.slice(1)) {
    assert.deepEqual(p.soldiers.map(s=>s.hp),[40-amount,40-amount,40-amount]);
    assert.equal(p.hp,25-(hero?amount:0));
  }
});

test('暴风雪同时冻结所有敌方士兵，不冻结友方',()=>{
  const g=scenario(); play(g,'v_b29_6');
  assert.ok(g.players[1].soldiers.every(s=>s.frozen===3));
  assert.ok(g.players[0].soldiers.every(s=>s.frozen===0));
});
test('回声共振对所有玩家与士兵造成3点伤害',()=>{
  const g=scenario(1,4);play(g,'v_b33_3');
  for(const p of g.players){assert.equal(p.hp,22);assert.ok(p.soldiers.every(s=>s.hp===37));}
});
for(const hero of [false,true]) test(`牧师实际治疗${hero?'英雄':'士兵'}2点`,()=>{
  const g=scenario(), target=hero?{type:'hero',playerId:'p1'}:unit(g.players[0].soldiers[0]);
  play(g,'v_priest',target);
  assert.equal(hero?g.players[0].hp:g.players[0].soldiers[0].hp,hero?27:42);
});
test('宇宙者塔林姆改变双方其他士兵，保留自身',()=>{
  const g=scenario(1,4); const c=play(g,'v_b21_9');
  for(const p of g.players)for(const s of p.soldiers)if(s!==c){assert.equal(s.hp,3);assert.equal(s.attack,3);}
  assert.equal(c.hp,getCardDef(c.defId).hp);
});
test('转化者在真实回合开始获得一层圣盾',()=>{
  const g=scenario();const c=play(g,'v_b28_3');
  g.endTurn('p1');g.endTurn('p2'); assert.equal(c.holyShield,1);
});
for(const id of ['v_piglin_brute','v_b30_7','v_b25_9','v_b21_1']) test(`手牌费用实际生效：${id}`,()=>{
  const g=scenario(),p=g.players[0],c=hand(g,id), base=getCardDef(id).cost;
  if(id==='v_b25_9')g.round=4;
  if(id==='v_b21_1')g.dealDamage({amount:1,source:{type:'spell',playerId:'p2'},target:{type:'hero',playerId:'p1'},tags:{},fromSpell:true});
  assert.equal(g.costOf(p,c),id==='v_b21_1'?0:Math.max(0,base-3));
});
test('研究助理专员：在场时法术-1，沉默/离场后恢复',()=>{
  const g=scenario(),p=g.players[0],s=put(g,'v_b32_3'),c=hand(g,'v_fireball');
  assert.equal(g.costOf(p,c),3);g.silenceInst(s);assert.equal(g.costOf(p,c),4);
});
for(const id of ['v_auto_charge','v_iron_crown_usurper','v_b25_2','v_b34_2']) test(`打出注能单位累积储备：${id}`,()=>{
  const g=scenario(),p=g.players[0];
  const expected={v_auto_charge:1,v_iron_crown_usurper:6,v_b25_2:2,v_b34_2:2}[id];
  play(g,id);assert.equal(p.enchantment,expected);
  play(g,'v_fireball',unit(g.players[1].soldiers[0]));
  assert.equal(g.players[1].soldiers[0].hp,34-expected);assert.equal(p.enchantment,0);
});
test('不同实例和卡表词条互不污染',()=>{
  const before=[...(getCardDef('v_skeleton').keywords||[])];
  const a=makeInstance('v_skeleton'),b=makeInstance('v_skeleton');a.keywords.push('剧毒');
  assert.deepEqual(b.keywords,before);assert.deepEqual(getCardDef('v_skeleton').keywords||[],before);
});
test('延迟召唤计时在实例之间独立',()=>{
  const g=scenario(),a=put(g,'v_krosh_son'),b=put(g,'v_krosh_son');
  a.delayedSummon.rounds--;assert.equal(b.delayedSummon.rounds,4);
});
test('沉默后不再触发苦行僧受击抽牌',()=>{
  const g=scenario(),c=put(g,'v_ascetic'),n=g.players[0].hand.length;
  g.silenceInst(c);g.dealDamage({amount:1,source:{type:'spell',playerId:'p2'},target:unit(c),tags:{},fromSpell:true});
  assert.equal(g.players[0].hand.length,n);
});
test('沉默后不再触发骷髅气球亡语',()=>{
  const g=scenario(),c=put(g,'v_skull_balloon');g.silenceInst(c);g.destroyUnit(c);
  assert.equal(g.players[0].soldiers.length,3);
});
test('沉默同时清除免疫和伤害倍增等被动',()=>{
  const g=scenario(),c=put(g,'v_b33_8');g.silenceInst(c);
  assert.equal(c.immune,false);assert.equal(c.reborn,false);
  const p=put(g,'v_zealot2');g.silenceInst(p);assert.equal(!!p.buffDouble,false);
});
for(const id of ['v_b22_5','v_b22_6','v_b23_3','v_jungle_mark']) test(`友方限定目标：${id}`,()=>{
  const g=scenario(),c=hand(g,id),r=g.preparePlay('p1',c.instanceId);
  assert.equal(r.needsChoice,true);
  assert.ok(g.choice.targets.length>0);
  assert.ok(g.choice.targets.every(t=>g.players[0].soldiers.some(s=>s.instanceId===t.instanceId)));
  const n=g.players[0].crystal;
  assert.equal(g.confirmPlay('p1',unit(g.players[1].soldiers[0])).ok,false);
  assert.equal(g.players[0].crystal,n);assert.ok(g.choice);
});
for(const [id,flag] of [['v_add_blackknight','taunt'],['v_power_word','wounded'],['v_add_backstab','wounded']]) test(`目标条件：${id}`,()=>{
  const g=scenario();const a=g.players[1].soldiers[0];a.hp=a.maxHp;a.taunt=true;
  const c=hand(g,id);assert.equal(g.preparePlay('p1',c.instanceId).needsChoice,true);
  assert.ok(g.choice.targets.every(t=>{const s=g.cardInstance(t.instanceId);return flag==='taunt'?s.taunt:s.hp<s.maxHp;}));
});
test('法术选目标排除扰魔；战吼伤害仍可命中扰魔',()=>{
  const g=scenario(),s=g.players[1].soldiers[0];s.dispelMagic=true;
  const c=hand(g,'v_fireball');g.preparePlay('p1',c.instanceId);
  assert.ok(!g.choice.targets.some(t=>t.instanceId===s.instanceId));g.cancelPlay('p1');
  play(g,'v_fire_elemental',unit(s));assert.equal(s.hp,34);
});
for(const [id,zone,limit] of [['v_infantry','soldiers',10],['v_frost_ward','buildings',3]]) test(`满${zone}出牌失败不扣费不丢牌`,()=>{
  const g=scenario(),p=g.players[0];while(p[zone].length<limit)put(g,zone==='buildings'?'v_apocalypse':'v_infantry');
  const c=hand(g,id),before=p.crystal;
  assert.equal(g.playCard('p1',c.instanceId).ok,false);assert.equal(p.crystal,before);assert.ok(p.hand.includes(c.instanceId));
});
test('弦论增加的士兵位可实际使用',()=>{
  const g=scenario(),p=g.players[0];while(p.soldiers.length<10)put(g,'v_infantry');
  play(g,'v_b24_8');play(g,'v_infantry');assert.equal(p.soldiers.length,11);
});
test('决斗大师使用公共牌库，揭示后较高者摸1张',()=>{
  const g=scenario(),p=g.players[0],n=p.hand.length;
  for(const id of ['v_lucky_coin','v_fire_elemental']){const c=makeInstance(id);g._index.set(c.instanceId,c);g.deck.push(c);}
  play(g,'v_duel_master');assert.equal(p.hand.length,n+1);assert.ok(g.events.some(e=>e.type==='duel'));
});
test('温迪戈真实死亡后以6/6洗回公共牌库，弃牌堆无重复',()=>{
  const g=scenario(),s=put(g,'v_b35_9');g.destroyUnit(s);
  assert.ok(g.deck.includes(s));assert.ok(!g.discard.includes(s));assert.ok(!g.players[0].soldiers.includes(s));
  assert.equal(s.hp,6);assert.equal(s.attack,6);
});
test('飓风在三个回合开始伤害敌方英雄，之后停止',()=>{
  const g=scenario();play(g,'v_hurricane');const hp=g.players[1].hp;
  for(let i=0;i<4;i++)g.endTurn(g.currentPlayer.id);
  assert.equal(g.players[1].hp,hp-3);assert.equal(g.players[0].hp,25);
});
test('时波之刃的手里剑按真伤绕过护盾',()=>{
  const g=scenario();for(const s of g.players[1].soldiers)s.armor=100;
  play(g,'v_b27_9');
  assert.equal(g.players[1].soldiers.reduce((n,s)=>n+40-s.hp,0),8);
  assert.ok(g.players[1].soldiers.every(s=>s.armor===100));
});
test('全卡ID唯一且有注册定义',()=>{
  assert.equal(new Set(ALL_CARDS.map(c=>c.id)).size,ALL_CARDS.length);
  for(const c of ALL_CARDS)assert.ok(Object.hasOwn(CARD_DEFS,c.id),c.id);
});

test('他人即地狱分两次选择不同阵营的目标',()=>{
  const g=scenario(),own=g.players[0].soldiers[0],foe=g.players[1].soldiers[0];
  const c=hand(g,'v_hell_is_others');g.preparePlay('p1',c.instanceId);
  assert.equal(g.confirmPlay('p1',unit(own)).ok,true);
  assert.ok(!g.players[0].soldiers.includes(own));assert.ok(g.choice);
  assert.equal(g.confirmPlay('p1',unit(foe)).ok,true);
  assert.ok(!g.players[1].soldiers.includes(foe));
});
test('铁王座余烬第二项可指定友方，并在选定后抽2张',()=>{
  const g=scenario(),p=g.players[0],s=p.soldiers[1],n=p.hand.length;
  const c=hand(g,'v_b31_5');g.preparePlay('p1',c.instanceId);g.resolveChoice('p1',1);
  assert.ok(g.choice);g.confirmPlay('p1',unit(s));
  assert.equal(s.hp,38);assert.equal(p.soldiers[0].hp,40);assert.equal(p.hand.length,n+2);
});
test('凝时者阻止正常抽牌与指定类型抽牌，沉默后解除',()=>{
  const g=scenario(),p=g.players[0],c=put(g,'v_b24_1'),n=p.hand.length;
  assert.equal(g.draw(p,1),0);play(g,'v_arcane_activation');assert.equal(p.hand.length,n);
  g.silenceInst(c);assert.equal(g.draw(p,1),1);
});
test('发现从牌库顶向下找，触发统一摸牌事件',()=>{
  const g=scenario(),p=g.players[0],chosen=[];
  for(const id of ['v_fireball','v_healing_potion','v_infantry']){const c=makeInstance(id);g._index.set(c.instanceId,c);g.deck.push(c);chosen.push(c);}
  play(g,'v_life_spark');assert.ok(p.hand.includes(chosen[1].instanceId));assert.ok(!p.hand.includes(chosen[0].instanceId));
  assert.ok(g.events.some(e=>e.type==='draw'&&e.cards.includes(chosen[1].instanceId)));
});
test('灰烬使徒的永久禁摸牌不会在后续回合被清除',()=>{
  const g=scenario(),p=g.players[1];play(g,'v_ash_apostle');const n=p.hand.length;
  for(let i=0;i<6;i++)g.endTurn(g.currentPlayer.id);
  assert.equal(p.hand.length,n);assert.equal(g.draw(p,1),0);
});
test('复生后失去嘲讽、吸血等所有词条状态',()=>{
  const g=scenario(),s=put(g,'v_add_boneraptor');g.destroyUnit(s);
  assert.equal(s.hp,s.maxHp);assert.equal(s.taunt,false);assert.equal(s.reborn,false);assert.deepEqual(s.keywords,[]);
});
for(const [id,field] of [['v_ninja','stealth'],['v_rusted_seed','dormant']]) test(`不可攻击潜行/休眠目标：${id}`,()=>{
  const g=scenario(),a=g.players[0].soldiers[0],t=put(g,id,g.players[1]);a.canAttackTurn=g.round;
  assert.ok(t[field]);assert.equal(g.attack('p1',a.instanceId,unit(t)).ok,false);
});
test('士兵不可攻击己方或牌库中的单位',()=>{
  const g=scenario(),a=g.players[0].soldiers[0];a.canAttackTurn=g.round;
  assert.equal(g.attack('p1',a.instanceId,unit(g.players[0].soldiers[1])).ok,false);
  assert.equal(g.attack('p1',a.instanceId,unit(g.deck[0])).ok,false);
});
test('突袭进场当回合不能攻击英雄，下个己方回合可以',()=>{
  const g=scenario(),c=play(g,'v_empire_assault');
  assert.equal(g.attack('p1',c.instanceId,{type:'hero',playerId:'p2'}).ok,false);
  g.endTurn('p1');g.endTurn('p2');
  assert.equal(g.attack('p1',c.instanceId,{type:'hero',playerId:'p2'}).ok,true);
});
test('结晶矿脉不能攻击',()=>{
  const g=scenario(),s=put(g,'v_g38_2');s.canAttackTurn=g.round;
  assert.equal(g.attack('p1',s.instanceId,{type:'hero',playerId:'p2'}).ok,false);
});
test('扩张在本回合敌兵死亡抽牌，回合后失效',()=>{
  const g=scenario(),p=g.players[0];play(g,'v_expand');const n=p.hand.length;
  g.destroyUnit(g.players[1].soldiers[0]);assert.equal(p.hand.length,n+1);
  g.endTurn('p1');g.destroyUnit(g.players[1].soldiers[0]);assert.equal(p.hand.length,n+1);
});
test('凝滞一击在下个回合开始造成4点伤害，且只触发一次',()=>{
  const g=scenario(),t=g.players[1].soldiers[0];play(g,'v_b27_8',unit(t));assert.equal(t.hp,40);
  g.endTurn('p1');assert.equal(t.hp,36);g.endTurn('p2');assert.equal(t.hp,36);
});
test('裂隙间隙出牌后立即开始额外回合，刷新结晶与抽2',()=>{
  const g=scenario(),p=g.players[0],n=p.hand.length;play(g,'v_b25_10');
  assert.equal(g.currentPlayer.id,'p1');assert.equal(g.turnCount,1);assert.equal(p.crystal,3);assert.equal(p.hand.length,n+2);
});
test('时间屏障保护英雄免受法术伤害',()=>{
  const g=scenario();play(g,'v_b27_3');
  g.dealDamage({amount:9,source:{type:'spell',playerId:'p2'},target:{type:'hero',playerId:'p1'},tags:{},fromSpell:true});
  assert.equal(g.players[0].hp,25);
});
test('电击车出牌实际产生过载2',()=>{
  const g=scenario();play(g,'v_shock_cart');assert.equal(g.players[0].overloadNext,2);
});
test('奥古斯塔在场时战吼翻倍，沉默后恢复',()=>{
  const g=scenario(),a=put(g,'v_augusta'),t=g.players[1].soldiers[0];
  play(g,'v_fire_elemental',unit(t));assert.equal(t.hp,28);
  g.silenceInst(a);play(g,'v_fire_elemental',unit(t));assert.equal(t.hp,22);
});
test('行政总监的战吼与亡语补的是手牌（2026-12-16裁定）',()=>{
  const g=scenario(),p=g.players[0];const c=play(g,'v_b33_10');assert.equal(p.hand.length,8);
  p.hand=p.hand.slice(0,2);p.handOrder=[...p.hand];g.destroyUnit(c);assert.equal(p.hand.length,8);
});
test('驯龙骑术亡语实际召唤可见的6/6白板龙',()=>{
  const g=scenario(),p=g.players[0],s=p.soldiers[0];play(g,'v_b22_5',unit(s));g.destroyUnit(s);
  const dragon=p.soldiers.find(c=>c.defId==='v_dragon_six_six');assert.ok(dragon);assert.equal(dragon.hp,6);assert.equal(dragon.attack,6);assertZones(g);
});
test('被诅咒的蜘蛛实际在场，死亡连锁消灭左右两个士兵',()=>{
  const g=scenario(),p=g.players[1];play(g,'v_spider_web');const spider=p.soldiers.pop();p.soldiers.splice(1,0,spider);
  assert.equal(spider.defId,'v_cursed_spider');g.destroyUnit(spider);assert.equal(p.soldiers.length,1);assertZones(g);
});
test('腕足连续两次分裂，1/1阶段停止分裂',()=>{
  const g=scenario(),p=g.players[0];play(g,'v_b34_8');g.endTurn('p1');
  assert.equal(p.soldiers.filter(c=>c.defId==='v_tentacle_small').length,2);
  g.endTurn('p2');g.endTurn('p1');
  assert.equal(p.soldiers.filter(c=>c.defId==='v_tentacle_tiny').length,4);assertZones(g);
});
test('精神控制技师在敌方不超过4个士兵时不控制',()=>{
  const g=scenario();play(g,'v_mind_control_tech');assert.equal(g.players[1].soldiers.length,3);
});
test('精神控制技师在敌方5个士兵时控制其中一个',()=>{
  const g=scenario();put(g,'v_infantry',g.players[1]);put(g,'v_infantry',g.players[1]);
  play(g,'v_mind_control_tech');assert.equal(g.players[1].soldiers.length,4);assert.equal(g.players[0].soldiers.length,5);
});
test('渊流贯穿选择友方时额外造成5伤',()=>{
  const g=scenario(),s=g.players[0].soldiers[0];play(g,'v_b34_7',unit(s));assert.equal(s.hp,33);
});
test('曼陀罗飞镖命中后赋予目标剧毒',()=>{
  const g=scenario(),s=g.players[1].soldiers[0];play(g,'v_mandala_dart',unit(s));assert.ok(s.keywords.includes('剧毒'));
});
test('死亡射击击杀敌兵时英雄损失3生命',()=>{
  const g=scenario(),s=g.players[1].soldiers[0];s.hp=5;play(g,'v_death_shot',unit(s));assert.equal(g.players[0].hp,22);
});
test('滚木对目标和相邻士兵造成相同伤害',()=>{
  const g=scenario(),s=g.players[1].soldiers[1];play(g,'v_b31_2',unit(s));assert.deepEqual(g.players[1].soldiers.map(s=>s.hp),[37,37,37]);
});
test('回响法术同一实例第二次使用触发两次',()=>{
  const g=scenario(),p=g.players[0],s=g.players[1].soldiers[0],c=play(g,'v_dragon_bow',unit(s));assert.equal(s.hp,38);
  g.discard=g.discard.filter(x=>x!==c);p.hand.push(c.instanceId);p.handOrder.push(c.instanceId);
  g.preparePlay('p1',c.instanceId);g.confirmPlay('p1',unit(s));assert.equal(s.hp,34);assertZones(g);
});
test('夜刃刺客的随机伤害不会打到己方',()=>{
  for(const seed of [1,9,42]){const g=scenario(seed),hp=g.players[0].soldiers.map(s=>s.hp);play(g,'v_night_blade');assert.deepEqual(g.players[0].soldiers.slice(0,3).map(s=>s.hp),hp);assert.equal(g.players[0].hp,25);}
});
test('浓缩野火由自己的下一张火焰法术触发',()=>{
  const g=scenario(),c=play(g,'v_b31_6'),t=g.players[1].soldiers[0];play(g,'v_fireball',unit(t));
  assert.equal(c.secretRevealed,true);assert.equal(g.players[1].hp,17);assert.equal(g.players[0].hp,25);
});
test('满士兵区不能通过战吼召唤突破上限',()=>{
  const g=scenario(),p=g.players[0];while(p.soldiers.length<9)put(g,'v_infantry');play(g,'v_web_guard');assert.equal(p.soldiers.length,10);
});
test('均衡之刃真实回合开始分别取武器攻击与耐久最大值',()=>{
  const g=scenario(),p=g.players[0],w=put(g,'v_add_balance');const enemy=put(g,'v_profit_dagger',g.players[1]);enemy.attack=9;enemy.durability=7;
  const armor=put(g,'v_evasion_device',g.players[1]);armor.attack=100;armor.durability=100;
  g.endTurn('p1');g.endTurn('p2');assert.equal(w.attack,9);assert.equal(w.durability,7);
});
test('地狱熔岩犬对同一目标伤害2、4，换目标重置2',()=>{
  const g=scenario(),a=put(g,'v_hell_lava_hound'),x=g.players[1].soldiers[0],y=g.players[1].soldiers[1];a.canAttackTurn=g.round;
  g.attack('p1',a.instanceId,unit(x));assert.equal(x.hp,38);
  a.attackUsedThisTurn=false;g.attack('p1',a.instanceId,unit(x));assert.equal(x.hp,34);
  a.attackUsedThisTurn=false;g.attack('p1',a.instanceId,unit(y));assert.equal(y.hp,38);
});
for(const seats of [2,3,4]) test(`虚空折跃门开启时移出3个士兵或建筑，各主人摸等量牌：${seats}人`,()=>{
  const g=scenario(9,seats),p=g.players[0],gate=play(g,'v_void_rift');
  const equipment=put(g,'v_profit_dagger',g.players[1]);put(g,'v_apocalypse',g.players[1]);
  assert.equal(g.removed.length,0,'放下地标不触发');
  const owners=new Map(g.players.flatMap(o=>[...o.soldiers,...o.buildings].map(c=>[c.instanceId,o.id])));
  const before=new Map(g.players.map(o=>[o.id,o.hand.length]));
  assert.equal(g.useBuilding('p1',gate.instanceId).ok,true);assert.equal(g.removed.length,3);
  assert.ok(!g.removed.includes(equipment));assert.ok(g.removed.every(c=>owners.has(c.instanceId)));
  for(const o of g.players)assert.equal(o.hand.length,before.get(o.id)+g.removed.filter(c=>owners.get(c.instanceId)===o.id).length);
  assertZones(g);
});
test('霜寒冰爆解冻对两侧各造成3点伤害，与剩余生命无关',()=>{
  const g=scenario(),s=g.players[1].soldiers[1];play(g,'v_b28_7',unit(s));
  for(let i=0;i<6;i++)g.endTurn(g.currentPlayer.id);
  assert.deepEqual(g.players[1].soldiers.map(s=>s.hp),[37,40,37]);
});
test('镜花水月复制士兵时正常触发战吼',()=>{
  const g=scenario(),p=g.players[0],c=makeInstance('v_inventor');g._index.set(c.instanceId,c);g.discard.push(c);const n=p.hand.length;
  play(g,'v_mirror_flower');assert.ok(p.soldiers.some(s=>s.defId==='v_inventor'));assert.equal(p.hand.length,n+1);assertZones(g);
});
test('待选目标时不能跳过选择结束回合或攻击',()=>{
  const g=scenario(),s=g.players[0].soldiers[0],c=hand(g,'v_fireball');s.canAttackTurn=g.round;g.preparePlay('p1',c.instanceId);
  assert.equal(g.endTurn('p1').ok,false);assert.equal(g.attack('p1',s.instanceId,{type:'hero',playerId:'p2'}).ok,false);
});
for(const [id,hp] of [['v_b30_4',10],['v_add_bedlam',2]])test(`2026-12-16裁定：${id}战吼伤害打自身而非英雄`,()=>{
  const g=scenario(),c=play(g,id);assert.equal(c.hp,hp);assert.equal(g.players[0].hp,25);
});
test('钟表匠移出自身，不会被返回手牌的效果留下',()=>{
  const g=scenario(),p=g.players[0],c=play(g,'v_b25_7');g.endTurn('p1');
  assert.ok(g.removed.includes(c));assert.ok(!p.hand.includes(c.instanceId));assertZones(g);
});
test('明日巨匠使敌我双方的其他士兵休眠',()=>{
  const g=scenario(),c=play(g,'v_b26_9');for(const p of g.players)for(const s of p.soldiers)assert.equal(s.dormant,s===c?0:3);
});
test('珍珠贝亡语只让对手摸2张牌，己方不摸',()=>{
  const g=scenario(),p=g.players[0],o=g.players[1],c=play(g,'v_b34_4'),a=p.hand.length,b=o.hand.length;
  g.destroyUnit(c);assert.equal(p.hand.length,a);assert.equal(o.hand.length,b+2);
});
test('悖论自动攻击消耗耐久；之后玩家死亡判该玩家胜利',()=>{
  const g=scenario(),c=play(g,'v_b24_9');assert.ok(g.discard.includes(c));assert.ok(!g.players[0].equipment.weapon);
  g.dealDamage({amount:100,source:{type:'spell',playerId:'p2'},target:{type:'hero',playerId:'p1'},tags:{},fromSpell:true});
  assert.equal(g.over,true);assert.equal(g.winner,'p1');
});
test('瘟疫医生在对手回合开始/结束削减该玩家的士兵生命',()=>{
  const g=scenario();play(g,'v_b35_8');g.endTurn('p1');
  assert.ok(g.players[1].soldiers.every(s=>s.hp===39));g.endTurn('p2');assert.ok(g.players[1].soldiers.every(s=>s.hp===38));
  assert.ok(g.players[0].soldiers.slice(0,3).every(s=>s.hp===40));
});
test('时波压缩每两个自己的回合使用一次，四人局不提前刷新',()=>{
  const g=scenario(1,4),p=g.players[0],c=play(g,'v_b27_9');assert.equal(g.useSkill('p1',c.instanceId).ok,true);
  for(let i=0;i<4;i++)g.endTurn(g.currentPlayer.id);p.crystal=100;
  assert.equal(g.useSkill('p1',c.instanceId).ok,false);
  for(let i=0;i<4;i++)g.endTurn(g.currentPlayer.id);p.crystal=100;
  assert.equal(g.useSkill('p1',c.instanceId).ok,true);
});
test('吸血按反击实际扣血量回复，圣盾挡住反击时不回血',()=>{
  const g=scenario(),p=g.players[0],o=g.players[1],a=p.soldiers[0],b=put(g,'v_b23_1',o);a.canAttackTurn=g.round;a.holyShield=1;
  const hp=o.hp;g.attack('p1',a.instanceId,unit(b));assert.equal(o.hp,hp);
});
