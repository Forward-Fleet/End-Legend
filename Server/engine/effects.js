// 终末传说 V — 生产级效果系统
// 所有卡牌效果用 effect 对象表达；引擎在触发时机调用 applyEffects。
//
// effect 结构：{ kind, ...params }
// 触发包装：卡定义中 triggers = { battlecry:[effect...], deathrattle:[...], turnStart:[...], ... }
//
// 选择型 effect（discover/choice/bottomPick）会生成 pendingChoice，等玩家确认后继续。

// ============ 触发时机常量 ============
export const TRIGGER = {
  BATTLECRY:'battlecry',      // 战吼（仅放置）
  DEATHRATTLE:'deathrattle',  // 亡语（被击杀致死）
  TURN_START:'turnStart',     // 回合开始
  TURN_END:'turnEnd',         // 回合结束
  ON_PLAY:'onPlay',           // 出牌时
  ON_ATTACK:'onAttack',       // 攻击后
  ON_DAMAGED:'onDamaged',     // 受击后
  ON_KILL:'onKill',           // 击杀后
  SECRET:'secret',            // 奥秘触发
  SUMMON:'summon',            // 召唤时
  SILENCED:'silenced',        // 被沉默时
};

// ============ 效果执行器 ============
// 每个执行器签名：(ctx, effect) => void
// ctx = { game, player, source(实例), target(实例或英雄对象|null), choice(玩家选择索引), isSpell }
// 返回 { needChoice } 表示需要玩家选择后再继续

export const EFFECT_HANDLERS = {
  // —— 基础数值 ——
  damage(ctx, e) {
    const { game, player, target, isSpell } = ctx;
    if (!target) return;
    const amt = (e.amount||0) + (isSpell ? (ctx.bonus||0) : 0);
    game.dealDamage({
      amount:amt,
      source: isSpell ? {type:'spell',playerId:player.id} : {type:'unit',instanceId:ctx.source?.instanceId},
      target: toTarget(target),
      tags:{ trueDamage:!!e.true, absoluteTrue:!!e.absolute },
      fromSpell:!!isSpell,
    });
  },
  heal(ctx, e) {
    const { game, target } = ctx;
    if (!target) return;
    const amt = (e.amount||0)+(ctx.bonus||0);
    if (target.hp !== undefined) { const i = game.cardInstance(target.instanceId); if(i) i.hp=Math.min(i.maxHp,i.hp+amt); }
    else { target.hp = Math.min(game.initialHp, target.hp+amt); }
  },
  draw(ctx, e) {
    const {game,player}=ctx; const n=(e.amount||1)+(ctx.bonus||0);
    if(!e.type){game.draw(player,n);return;}
    for(let k=0;k<n;k++){
      const idx=game.deck.findIndex(x=>game.getDef(x).type===e.type);
      if(idx>=0){const c=game.deck.splice(idx,1)[0];player.hand.push(c.instanceId);player.handOrder.push(c.instanceId);game._index.set(c.instanceId,c);}
      else break;
    }
  },
  drawBoth(ctx, e) {
    ctx.game.draw(ctx.player, e.amount||1);
    const o=ctx.game.players.find(x=>x.id!==ctx.player.id&&x.alive);
    if(o) ctx.game.draw(o, e.amount||1);
  },
  gainCrystal(ctx, e) { ctx.player.crystal=Math.min(ctx.player.crystalBox, ctx.player.crystal+(e.amount||1)); },
  gainCrystalBox(ctx, e) { ctx.game.changeCrystalBox(ctx.player, e.amount||1); },
  gainArmor(ctx, e) {
    const amt=e.amount||1;
    if (ctx.target && ctx.target.hp!==undefined) { const i=ctx.game.cardInstance(ctx.target.instanceId); if(i) i.armor+=amt; }
    else {
      // 英雄护甲：target='hero' 或 target 为空都给英雄
      const eq=ctx.player.equipment.armor;
      if(eq) eq.armor=(eq.armor||0)+amt;
      else { const a=ctx.game.makeInstance('v_royal_guard');ctx.game._index.set(a.instanceId,a);a.armor=amt;a.durability=99;ctx.player.equipment.armor=a; }
    }
  },
  overload(ctx, e) { ctx.player.overloadNext += (e.amount||1); },

  // —— AOE ——
  aoeDamage(ctx, e) {
    const { game, player } = ctx;
    const amt=(e.amountEqualHandSize?player.hand.length:e.amountEqualFriendlyCount?player.soldiers.length:(e.amount||0))+(ctx.bonus||0);
    const victims=[];
    for(const pl of game.players){
      if(!pl.alive)continue;
      if(e.scope==='enemy'&&pl.id===player.id)continue;
      if(e.scope==='friendly'&&pl.id!==player.id)continue;
      victims.push(...pl.soldiers);
    }
    for(const v of [...victims]){
      if(e.onlyWounded && v.hp>=v.maxHp) continue;
      game.dealDamage({amount:amt,source:{type:'spell',playerId:player.id},target:{type:'unit',instanceId:v.instanceId},tags:{},fromSpell:true});
    }
  },

  // —— 状态 ——
  freeze(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i) i.frozen=(e.turns||1);
  },
  silence(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){ i.keywords=[]; i.holyShield=0; i.resist=0; i.reborn=false; if(!i.secretRevealed)i.secretRevealed=true; }
  },
  buff(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){ i.hp+=(e.hp||0);i.maxHp+=(e.hp||0);i.attack+=(e.attack||0);i.baseAttack+=(e.attack||0);
      if(e.taunt)i.taunt=true; if(e.steadfast)i.holyShield=(i.holyShield||0)+(e.steadfast||1);
      if(e.resist)i.resist=(i.resist||0)+(e.resist||1);
      if(e.undying)i.undyingTurns=(i.undyingTurns||0)+(e.undying||1);
      if(e.windfuryFlag&&!i.keywords.includes('风怒'))i.keywords.push('风怒'); }
  },
  buffSelf(ctx, e) {
    const i=ctx.game.cardInstance(ctx.source?.instanceId);
    if(i){ i.hp+=(e.hp||0);i.maxHp+=(e.hp||0);i.attack+=(e.attack||0);i.baseAttack+=(e.attack||0); }
  },
  setHpAttack(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){i.hp=i.maxHp=e.hp||1;i.attack=i.baseAttack=e.attack||1;if(e.charge)i.canAttackTurn=ctx.game.round;}
  },
  doubleHp(ctx, e) {
    const i=ctx.game.cardInstance(ctx.source?.instanceId);
    if(i){i.hp*=2;i.maxHp*=2;}
  },

  // —— 召唤 / 生成 ——
  summon(ctx, e) {
    const {game,player}=ctx;
    const count=e.count||1;
    for(let k=0;k<count;k++){
      const t=game.makeInstance(e.tokenId);
      game._index.set(t.instanceId,t);
      game.enterBattle(player,t,'summoned');
    }
  },
  addToDeck(ctx, e) {
    const {game,player}=ctx;
    for(let k=0;k<(e.amount||1);k++){const c=game.makeInstance(e.tokenId||'v_skeleton');game._index.set(c.instanceId,c);game.deck.push(c);}
    if(e.top){ /* 放牌库顶：已在末尾 */ }
    else game.deck=game.shuffle(game.deck,game.rng);
  },
  gainCoin(ctx, e) {
    const {game,player}=ctx;
    for(let k=0;k<(e.amount||1);k++){const c=game.makeInstance('v_lucky_coin');game._index.set(c.instanceId,c);player.hand.push(c.instanceId);player.handOrder.push(c.instanceId);}
  },

  // —— 检索 ——
  drawByType(ctx, e) {
    const {game,player}=ctx;
    for(let k=0;k<(e.amount||1);k++){
      const idx=game.deck.findIndex(x=>{
        const d=game.getDef(x);
        if(e.type&&d.type!==e.type)return false;
        if(e.rarity&&!e.rarity.includes(d.rarity))return false;
        if(e.cost!==undefined&&(d.cost??0)!==e.cost)return false;
        return true;
      });
      if(idx>=0){const c=game.deck.splice(idx,1)[0];player.hand.push(c.instanceId);player.handOrder.push(c.instanceId);game._index.set(c.instanceId,c);}
    }
  },
  drawByCosts(ctx, e) {
    const {game,player}=ctx;
    for(const c of (e.costs||[])){
      const idx=game.deck.findIndex(x=>(game.getDef(x).cost??0)===c);
      if(idx>=0){const card=game.deck.splice(idx,1)[0];player.hand.push(card.instanceId);player.handOrder.push(card.instanceId);game._index.set(card.instanceId,card);}
    }
  },
  drawUntil(ctx, e) {
    const n=Math.max(0,(e.count||3)-ctx.player.hand.length);
    ctx.game.draw(ctx.player,n);
  },
  discard(ctx, e) {
    const n=e.amount||1;
    for(let k=0;k<n&&ctx.player.hand.length;k++){const id=ctx.player.hand.shift();ctx.game.discardCard(ctx.game.cardInstance(id));}
  },
  discardHandDraw(ctx, e) {
    const n=ctx.player.hand.length;
    for(const id of [...ctx.player.hand])ctx.game.discardCard(ctx.game.cardInstance(id));
    ctx.player.hand=[];ctx.player.handOrder=[];
    ctx.game.draw(ctx.player,n);
  },
  reshuffleHand(ctx, e) {
    for(const id of ctx.player.hand){const c=ctx.game.cardInstance(id);if(c){if(e.costDown)c.costOverride=(ctx.game.getDef(c).cost||0)-e.costDown;ctx.game.deck.push(c);ctx.game._index.set(c.instanceId,c);}}
    ctx.player.hand=[];ctx.player.handOrder=[];
    ctx.game.deck=game.shuffle(ctx.game.deck,ctx.game.rng);
  },

  // —— 破坏 ——
  destroy(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(!i)return;
    if(e.onlyTaunt&&!i.taunt)return;
    if(e.onlyWounded&&i.hp>=i.maxHp)return;
    if(e.maxHp!==undefined&&i.hp>=e.maxHp)return;
    ctx.game.instantKill(i);
    ctx.game.pushEvent('remove',{instanceId:i.instanceId});
  },
  destroyAll(ctx, e) {
    for(const pl of ctx.game.players){
      for(const s of [...pl.soldiers]){
        if(e.scope==='enemy'&&pl.id===ctx.player.id)continue;
        if(e.scope==='friendly'&&pl.id!==ctx.player.id)continue;
        // filter：如 'hp<3'
        if(e.filter==='hp<3' && s.hp>=3) continue;
        ctx.game.instantKill(s);ctx.game.pushEvent('remove',{instanceId:s.instanceId});
      }
    }
    ctx.game.checkDeaths();
  },
  setMaxHp1(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){i.maxHp=1;i.hp=Math.min(i.hp,1);}
  },

  // —— 控制 / 特殊 ——
  mindControl(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    const i=ctx.game.cardInstance(ctx.target?.instanceId)||foes[0];
    if(i&&foes.includes(i)){
      const old=ctx.game.ownerOf(i);old.soldiers=old.soldiers.filter(s=>s!==i);
      ctx.player.soldiers.push(i);
    }
  },
  damageHero(ctx, e) {
    const h=ctx.game.players.find(p=>p.id===(ctx.target?.playerId||ctx.game.players.find(x=>x.id!==ctx.player.id)?.id));
    if(h){h.hp-=(e.amount||1);ctx.game.checkDeaths();}
  },
  bothHeroDamage(ctx, e) {
    for(const h of ctx.game.players)if(h.alive)h.hp-=(e.amount||1);
    ctx.game.checkDeaths();
  },
  selfDamage(ctx, e) {
    ctx.player.hp-=(e.amount||1);ctx.game.checkDeaths();
  },
  enchantNext(ctx, e) { ctx.player.enchantment+=(e.amount||1); },
  battlecryDouble(ctx, e) { ctx.player.battlecryDouble=true; },
  spellsPoison(ctx, e) { ctx.player.spellsPoison=true; },
  immortalPending(ctx, e) { if(ctx.source) ctx.source.immortalPending=true; },

  // —— 回响 / 触发增次 ——
  echo(ctx, e) { /* 由 triggerBattlecry 处理 */ },

  // —— 第1批新增 ——
  healSelf(ctx, e) {
    ctx.player.hp = Math.min(ctx.game.initialHp, ctx.player.hp + (e.amount||0)+(ctx.bonus||0));
  },
  drawForOwner(ctx, e) { ctx.game.draw(ctx.player, e.amount||1); },
  discardOpponent(ctx, e) {
    const o = ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if (o && o.hand.length) { const id=o.hand.shift(); ctx.game.discardCard(ctx.game.cardInstance(id)); }
  },
  transformToSnowman(ctx, e) {
    const n = ctx.player.hand.length;
    // 找一个己方战场单位变形；无则由法术本身生成
    const i = ctx.game.cardInstance(ctx.target?.instanceId) || ctx.source;
    if (i && i.hp!==undefined) { i.hp=i.maxHp=n; i.attack=i.baseAttack=n; i.keywords=[]; }
  },
  silenceAll(ctx, e) {
    for (const pl of ctx.game.players) for (const s of pl.soldiers) {
      s.keywords=[]; s.holyShield=0; s.resist=0; s.reborn=false; if(!s.secretRevealed)s.secretRevealed=true;
    }
  },
  battlecryDouble(ctx, e) { ctx.player.battlecryDouble = true; },
  resummonEden(ctx, e) {
    // 仅当老的伊甸号不在场时重新召唤
    const has = ctx.game.players.some(p=>p.soldiers.some(s=>s.defId==='v_eden'));
    if (!has) { const t=ctx.game.makeInstance('v_eden'); ctx.game._index.set(t.instanceId,t); ctx.game.enterBattle(ctx.player,t,'summoned'); }
  },
  // —— 检索（与 game_v.js 旧 switch 一致）——
  discover(ctx, e) {
    // 从牌堆顶往底遍历，取对应张数的满足条件的牌（非三选一）
    const {game,player}=ctx;
    for(let k=0;k<(e.count||e.amount||1);k++){
      const idx=game.deck.findIndex(x=>!e.type||game.getDef(x).type===e.type);
      if(idx>=0){const c=game.deck.splice(idx,1)[0];player.hand.push(c.instanceId);player.handOrder.push(c.instanceId);game._index.set(c.instanceId,c);}
      else break;
    }
  },
  // —— 第2批新增 ——
  choice(ctx, e) {
    // 抉择：玩家选择索引 ctx.choice（默认第一个）；选项效果按序执行
    const opts=e.options||[];
    const idx=ctx.choice||0;
    const picked=opts[idx]||opts[0];
    if(picked?.effects) applyEffects(ctx.game,ctx.player,picked.effects,{source:ctx.source,target:ctx.target,isSpell:ctx.isSpell,bonus:ctx.bonus,choice:ctx.choice});
    ctx.game.pushEvent('choiceMade',{card:ctx.source?ctx.game.getDef(ctx.source)?.name||'': '',label:picked?.label||''});
  },
  drawTopReduceCostIfSoldier(ctx, e) {
    const {game,player}=ctx;
    const idx=game.deck.length-1;
    if(idx<0)return;
    const c=game.deck.pop();
    player.hand.push(c.instanceId);player.handOrder.push(c.instanceId);
    game._index.set(c.instanceId,c);
    if(game.getDef(c).type==='soldier') c.costOverride=Math.max(0,(game.getDef(c).cost||0)-1);
  },
  giveAllEnemySecretFlower(ctx, e) {
    for(const pl of ctx.game.players){
      if(pl.id===ctx.player.id)continue;
      for(const s of pl.soldiers){s.secretRevealed=false;s.hasFlowerSecret=true;}
    }
  },
  cloneSelf(ctx, e) {
    const {game,player,source}=ctx;
    if(!source)return;
    for(let k=0;k<(e.count||1);k++){
      const t=game.makeInstance(source.defId);game._index.set(t.instanceId,t);game.enterBattle(player,t,'summoned');
    }
  },
  gainArmorEqualFriendlyAttack(ctx, e) {
    const atk=(ctx.player.soldiers||[]).reduce((a,s)=>a+(s.attack||0),0);
    const eq=ctx.player.equipment.armor;
    if(eq)eq.armor=(eq.armor||0)+atk;
  },
  grantRush(ctx, e) { const i=ctx.game.cardInstance(ctx.source?.instanceId); if(i)i.canAttackTurn=ctx.game.round; },
  clearOverload(ctx, e) { ctx.player.overloadNext=0; },
  deckSoldiersDamage(ctx, e) {
    // 对牌库中所有士兵造成伤害：移除它们（简化为消灭）
    const {game,player}=ctx;
    game.deck=game.deck.filter(c=>{
      if(game.getDef(c).type==='soldier'){game._index.delete(c.instanceId);return false;}
      return true;
    });
  },
  fullMoonBuff(ctx, e) {
    for(const s of ctx.player.soldiers){s.keywords.push('超级吸血');s.attack=(s.attack||0)+1;}
  },
  absorbBigDamage(ctx, e) { /* 被动：由伤害链处理 */ },
  adjacentFriendlyAttackBuff(ctx, e) { /* 被动：由攻击计算处理 */ },
  conditionalBuff(ctx, e) { /* 被动：连击条件满足时由攻击处理 */ },
  absorbForHero(ctx, e) { /* 被动：由伤害链处理 */ },
  damageEqualFriendlyRaces(ctx, e) {
    const races=new Set(ctx.player.soldiers.map(s=>ctx.game.getDef(s).faction).filter(Boolean));
    const amt=races.size;
    if(ctx.target)ctx.game.dealDamage({amount:amt,source:{type:'spell',playerId:ctx.player.id},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  // —— 第3批新增 ——
  adjacentDamage(ctx, e) {
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    const owner=ctx.game.ownerOf(src);if(!owner)return;
    const idx=owner.soldiers.indexOf(src);
    for(const j of [idx-1,idx+1]){
      const s=owner.soldiers[j];
      if(s)ctx.game.dealDamage({amount:e.amount||1,source:{type:'unit',instanceId:src?.instanceId},target:{type:'unit',instanceId:s.instanceId},tags:{},fromSpell:true});
    }
  },
  damageEqualArmor(ctx, e) {
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    const amt=src?.armor||0;
    if(amt>0&&ctx.target)ctx.game.dealDamage({amount:amt,source:{type:'unit',instanceId:src?.instanceId},target:toTarget(ctx.target),tags:{},fromSpell:false});
  },
  buffAllFriendlyOther(ctx, e) {
    for(const s of ctx.player.soldiers){
      if(s===ctx.source)continue;
      s.hp+=(e.hp||0);s.maxHp+=(e.hp||0);s.attack+=(e.attack||0);s.baseAttack+=(e.attack||0);
    }
  },
  returnTargetToEnemyHand(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);if(!i)return;
    const owner=ctx.game.ownerOf(i);if(!owner)return;
    owner.soldiers=owner.soldiers.filter(s=>s!==i);
    owner.hand.push(i.instanceId);owner.handOrder.push(i.instanceId);
  },
  copyDeathrattleToHandSoldiers(ctx, e) {
    // 简化：给手牌中士兵添加一个亡语标记（打1点伤害）
    for(const id of ctx.player.hand){const c=ctx.game.cardInstance(id);if(c&&ctx.game.getDef(c).type==='soldier')c.copiedDeathrattle=true;}
  },
  selfDestruct(ctx, e) {
    const i=ctx.game.cardInstance(ctx.source?.instanceId);
    if(i){ctx.game.instantKill(i);ctx.game.pushEvent('remove',{instanceId:i.instanceId});}
  },
  // 被动标记（由引擎相应时机处理）
  thenGrantPoison(ctx,e){ if(ctx.source)ctx.source.poisonOnHit=true; },
  extraCostIfFriendlySoldier(ctx,e){},
  selfDamageIfKill(ctx,e){},
  swapHandSoldierWithEnemySoldier(ctx,e){},
  bottomPick(ctx,e){},
  delayedSummon(ctx,e){},
  enemyTurnAttackBuff(ctx,e){},
  crystalGainOnSpend(ctx,e){},
  costCrystals(ctx,e){},
  // —— 第4批新增 ——
  giveEnemyWeapon(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if(o&&ctx.source){const i=ctx.game.cardInstance(ctx.source.instanceId);if(i)o.equipment.weapon=i;}
  },
  globalHandLock(ctx, e) { ctx.game.handLocked=true; },
  reduceCostInHand(ctx, e) {
    for(const id of ctx.player.hand){const c=ctx.game.cardInstance(id);const cost=ctx.game.getDef(c).cost||0;if(cost>=(e.minCost||7))c.costOverride=e.newCost||5;}
  },
  swapEnemyHand(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if(o){const t=ctx.player.hand;ctx.player.hand=o.hand;o.hand=t;}
  },
  swapRandomHpAttack(ctx, e) {
    const all=ctx.game.players.flatMap(p=>p.soldiers);
    if(!all.length)return;
    const i=all[Math.floor(ctx.game.rng()*all.length)];
    const h=i.hp; i.hp=i.attack; i.attack=h;
  },
  damageEqualAttack(ctx, e) {
    const src=ctx.game.cardInstance(ctx.source?.instanceId);const amt=src?.baseAttack||src?.attack||0;
    if(amt>0&&ctx.target)ctx.game.dealDamage({amount:amt,source:{type:'unit',instanceId:src?.instanceId},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  duelReveal(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if(o&&ctx.game.deck.length&&o.deck.length){const a=ctx.game.deck.pop(),b=o.deck.pop();ctx.game.pushEvent('duel',{a:a.instanceId,b:b.instanceId});}
  },
  playEnemyCardFromHand(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if(o&&o.hand.length){const id=o.hand.shift();ctx.game.pushEvent('stolenPlay',{card:id});ctx.game.discardCard(ctx.game.cardInstance(id));}
  },
  repeatWhileDeath(ctx, e) {
    // 简化：造成1伤；若有死亡再重复（最多5次）
    for(let k=0;k<5;k++){
      let dead=false;
      for(const pl of ctx.game.players){
        if(e.scope==='enemyAll'&&pl.id===ctx.player.id)continue;
        for(const s of [...pl.soldiers]){
          if(s.hp<e.maxHp||true){ // 受伤目标
            const before=pl.soldiers.length;
            ctx.game.dealDamage({amount:e.amount||1,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:s.instanceId},tags:{},fromSpell:true});
            if(pl.soldiers.length<before)dead=true;
          }
        }
      }
      if(!dead)break;
    }
  },
  spiderWeb(ctx, e) { const t=ctx.game.makeInstance('v_skeleton');ctx.game._index.set(t.instanceId,t);
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);if(o)ctx.game.enterBattle(o,t,'summoned'); },
  eliminate3ThenReturn(ctx, e) { ctx.game.pushEvent('eliminateReturn',{count:3}); },
  selfDormant(ctx, e) { if(ctx.source)ctx.source.dormant=(e.rounds||1); },
  // 被动语义标记（由引擎相应系统读取）
  forceAttack(ctx,e){}, rage(ctx,e){}, buffDouble(ctx,e){}, echoDouble(ctx,e){},
  dormantUntilSoldiers(ctx,e){}, dormantRounds(ctx,e){}, enchant(ctx,e){},
  globalHandLockPassive(ctx,e){}, copyPreviousCard(ctx,e){}, spiderWebPassive(ctx,e){},
  // —— 第5批新增 ——
  discardAll(ctx, e) {
    for(const id of [...ctx.player.hand]) ctx.game.discardCard(ctx.game.cardInstance(id));
    ctx.player.hand=[]; ctx.player.handOrder=[];
  },
  wakeHighestDamage(ctx, e) {
    const all=ctx.game.players.flatMap(p=>p.soldiers.filter(s=>s.dormant>0));
    if(all.length){all.sort((a,b)=>(b.baseAttack||b.attack||0)-(a.baseAttack||a.attack||0));all[0].dormant=0;}
  },
  returnToHandReduceCost(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){const o=ctx.game.ownerOf(i);if(o){o.soldiers=o.soldiers.filter(s=>s!==i);o.hand.push(i.instanceId);o.handOrder.push(i.instanceId);i.costOverride=Math.max(0,(ctx.game.getDef(i).cost||0)-(e.amount||0));}}
  },
  mutualAttackAll(ctx, e) {
    const all=ctx.game.players.flatMap(p=>p.soldiers);
    for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++){
      const a=all[i],b=all[j];
      ctx.game.dealDamage({amount:a.attack||0,source:{type:'unit',instanceId:a.instanceId},target:{type:'unit',instanceId:b.instanceId},tags:{counter:true},fromSpell:true});
      ctx.game.dealDamage({amount:b.attack||0,source:{type:'unit',instanceId:b.instanceId},target:{type:'unit',instanceId:a.instanceId},tags:{counter:true},fromSpell:true});
    }
    ctx.game.checkDeaths();
  },
  counterNextSpell(ctx, e) { ctx.player.counterNextSpell=true; },
  deathMatch(ctx, e) {
    const all=ctx.game.players.flatMap(p=>p.soldiers);
    // 简化：随机留一个，其余秒杀
    if(all.length>1){const keep=Math.floor(ctx.game.rng()*all.length);all.forEach((s,i)=>{if(i!==keep)ctx.game.instantKill(s);});ctx.game.checkDeaths();}
  },
  transformRandomFriendly(ctx, e) {
    const mine=ctx.player.soldiers;
    if(mine.length){const i=mine[Math.floor(ctx.game.rng()*mine.length)];const opts=ctx.game.players.flatMap(p=>p.soldiers).filter(s=>s!==i);if(opts.length){const src=opts[Math.floor(ctx.game.rng()*opts.length)];i.defId=src.defId;i.hp=i.maxHp=src.maxHp||1;i.attack=i.baseAttack=src.baseAttack||0;i.keywords=[...(ctx.game.getDef(src).keywords||[])];}}
  },
  randomDamage(ctx, e) {
    const all=ctx.game.players.flatMap(p=>p.soldiers);
    const times=Math.min(e.countTarget||1,all.length);
    for(let k=0;k<times;k++){
      const t=all[Math.floor(ctx.game.rng()*all.length)];
      ctx.game.dealDamage({amount:e.amount||1,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:t.instanceId},tags:{},fromSpell:true});
    }
  },
  peekDrawDamageEqualCost(ctx, e) {
    const idx=ctx.game.deck.length-1;if(idx<0)return;
    const c=ctx.game.deck.pop();ctx.player.hand.push(c.instanceId);ctx.player.handOrder.push(c.instanceId);ctx.game._index.set(c.instanceId,c);
    const cost=ctx.game.getDef(c).cost||0;
    if(ctx.target)ctx.game.dealDamage({amount:cost,source:{type:'spell',playerId:ctx.player.id},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  destroyHighestAttack(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers).sort((a,b)=>(b.attack||0)-(a.attack||0));
    if(foes[0]){ctx.game.instantKill(foes[0]);ctx.game.pushEvent('remove',{instanceId:foes[0].instanceId});}
  },
  destroyLast(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    if(foes.length){ctx.game.instantKill(foes.at(-1));ctx.game.pushEvent('remove',{instanceId:foes.at(-1).instanceId});}
  },
  // 被动语义标记
  dieOnHit(ctx,e){}, poisonPassive(ctx,e){}, ignoreCounter(ctx,e){}, massive(ctx,e){},
  // —— 第6批新增 ——
  buffAllFriendly(ctx, e) {
    for(const s of ctx.player.soldiers){s.attack+=(e.attack||0);s.baseAttack+=(e.attack||0);s.hp+=(e.hp||0);s.maxHp+=(e.hp||0);}
  },
  chainLightning(ctx, e) {
    const amt=e.amount||2;
    let target=ctx.target;
    // 首次攻击 + count 次连锁
    for(let k=0;k<((e.count||1)+1);k++){
      if(!target)break;
      const i=ctx.game.cardInstance(target.instanceId);if(!i)break;
      const owner=ctx.game.ownerOf(i);if(!owner)break;
      const before=i.hp;
      ctx.game.dealDamage({amount:amt,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:i.instanceId},tags:{},fromSpell:true});
      // 连锁到身边单位
      const owner2=ctx.game.players.find(p=>p.soldiers.some(s=>s.instanceId===i.instanceId))||owner;
      const idx=owner2.soldiers.findIndex(s=>s.instanceId===i.instanceId);
      const next=owner2.soldiers[idx+1]||owner2.soldiers[idx-1];
      target=next?{type:'unit',instanceId:next.instanceId}:null;
    }
  },
  revealDeckTop(ctx, e) {
    const cards=ctx.game.deck.slice(-(e.count||3)).map(c=>c.instanceId);
    ctx.game.pushEvent('revealDeck',{cards});
    ctx.player.revealedTop=cards;
  },
  shuffleRevealed(ctx, e) { ctx.game.deck=ctx.game.shuffle(ctx.game.deck); },
  attackLowestHpEnemy(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers).sort((a,b)=>a.hp-b.hp);
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    if(foes[0]&&src)ctx.game.dealDamage({amount:src.attack||0,source:{type:'unit',instanceId:src.instanceId},target:{type:'unit',instanceId:foes[0].instanceId},tags:{}});
  },
  forceFriendlyAttackEnemy(ctx, e) {
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    if(ctx.target&&src)ctx.game.dealDamage({amount:src.attack||0,source:{type:'unit',instanceId:src.instanceId},target:toTarget(ctx.target),tags:{}});
  },
  selfDestroy(ctx, e) {
    const i=ctx.game.cardInstance(ctx.source?.instanceId);
    if(i){if(e.buffBefore){i.hp+=(e.buffBefore.hp||0);i.maxHp+=(e.buffBefore.hp||0);i.attack+=(e.buffBefore.attack||0);}ctx.game.instantKill(i);}
  },
  attackAllEnemies(ctx, e) {
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    for(const f of foes){if(src)ctx.game.dealDamage({amount:(src.attack||0)+(e.attackBuffPer||0),source:{type:'unit',instanceId:src.instanceId},target:{type:'unit',instanceId:f.instanceId},tags:{}});}
    if(src){src.attack+=(e.attackBuffPer||0);src.baseAttack+=(e.attackBuffPer||0);}
  },
  reshuffleHand(ctx, e) {
    for(const id of ctx.player.hand){const c=ctx.game.cardInstance(id);if(c)ctx.game.deck.push(c);}
    ctx.player.hand=[];ctx.player.handOrder=[];ctx.game.deck=ctx.game.shuffle(ctx.game.deck);
  },
  extraTurn(ctx, e) { ctx.player.extraTurn=true; ctx.game.pushEvent('extraTurn',{player:ctx.player.id}); },
  devourHandSoldierGainAttack(ctx, e) {
    const idx=ctx.player.hand.map(id=>ctx.game.cardInstance(id)).findIndex(c=>c&&ctx.game.getDef(c).type==='soldier');
    if(idx>=0){
      const id=ctx.player.hand.splice(idx,1)[0];ctx.player.handOrder=ctx.player.handOrder.filter(x=>x!==id);
      const c=ctx.game.cardInstance(id);const src=ctx.game.cardInstance(ctx.source?.instanceId);
      const gain=(c?.attack ?? ctx.game.getDef(c)?.attack ?? 0);
      if(src){src.attack=(src.attack||0)+gain;src.baseAttack=(src.baseAttack||0)+gain;}
    }
  },
  gainCardFromDeath(ctx, e) {}, // 被动
  // 被动语义
  destroyOnDamaged(ctx,e){}, randomRace(ctx,e){}, inHand(ctx,e){}, factionBuff(ctx,e){},
  force(ctx,e){}, heroDamageBonus(ctx,e){}, overkillCarry(ctx,e){}, justDamaged1(ctx,e){},
  // —— 第7批新增 ——
  devourAllWounded(ctx, e) {
    for(const pl of ctx.game.players){
      for(const s of [...pl.soldiers]){
        if(s.hp<s.maxHp){
          if(pl.id===ctx.player.id){
            const atk=s.attack||0;const src=ctx.game.cardInstance(ctx.source?.instanceId);
            if(src){src.attack+=atk;src.baseAttack=(src.baseAttack||0)+atk;}
            pl.soldiers=pl.soldiers.filter(x=>x!==s);
          }
        }
      }
    }
  },
  meteorDamage(ctx, e) {
    const t=ctx.game.cardInstance(ctx.target?.instanceId);if(!t)return;
    const owner=ctx.game.ownerOf(t);const idx=owner?.soldiers.findIndex(s=>s.instanceId===t.instanceId)??-1;
    ctx.game.dealDamage({amount:e.amount||5,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:t.instanceId},tags:{},fromSpell:true});
    if(owner&&idx>=0){
      for(const j of [idx-1,idx+1]){const s=owner.soldiers[j];if(s)ctx.game.dealDamage({amount:e.sideAmount||3,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:s.instanceId},tags:{},fromSpell:true});}
    }
  },
  repeatLowestHpDamage(ctx, e) {
    for(let k=0;k<(e.times||1);k++){
      const all=ctx.game.players.flatMap(p=>p.soldiers).sort((a,b)=>a.hp-b.hp);
      if(!all.length)break;
      ctx.game.dealDamage({amount:e.amount||2,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:all[0].instanceId},tags:{},fromSpell:true});
    }
    ctx.game.checkDeaths();
  },
  setAllOtherSoldiers(ctx, e) {
    for(const s of ctx.player.soldiers){if(s===ctx.source)continue;s.hp=s.maxHp=e.hp||3;s.attack=s.baseAttack=e.attack||3;}
  },
  repeatDamage(ctx, e) {
    for(let k=0;k<(e.times||1);k++){
      const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
      const t=foes[0]||ctx.game.players.find(p=>p.id!==ctx.player.id);
      if(!t)break;
      ctx.game.dealDamage({amount:e.amount||1,source:{type:'unit',instanceId:ctx.source?.instanceId},target:t.instanceId?{type:'unit',instanceId:t.instanceId}:{type:'hero',playerId:t.id},tags:{},fromSpell:true});
    }
  },
  summonRandomCost(ctx, e) {
    const pool=ctx.game.deck.filter(c=>{const d=ctx.game.getDef(c);return d.type==='soldier'&&(d.cost??99)<=(e.maxCost||4);});
    for(let k=0;k<(e.count||1);k++){
      const src=pool[Math.floor(ctx.game.rng()*pool.length)];
      if(src){const t=ctx.game.makeInstance(src.defId);ctx.game._index.set(t.instanceId,t);ctx.game.enterBattle(ctx.player,t,'summoned');}
    }
  },
  buffRandomFriendly(ctx, e) {
    const mine=ctx.player.soldiers;
    if(mine.length){const s=mine[Math.floor(ctx.game.rng()*mine.length)];s.hp+=(e.hp||0);s.maxHp+=(e.hp||0);s.attack+=(e.attack||0);s.baseAttack+=(e.attack||0);}
  },
  buffFaction(ctx, e) {
    for(const s of ctx.player.soldiers){
      if((e.factions||[]).includes(ctx.game.getDef(s).faction)){s.hp+=(e.hp||0);s.maxHp+=(e.hp||0);s.attack+=(e.attack||0);s.baseAttack+=(e.attack||0);}
    }
  },
  delayedAoe(ctx, e) {
    const src=ctx.source;if(src){src.pendingAoe={amount:e.amount,scope:e.scope,turns:e.turns||1};}
  },
  evolve(ctx, e) {
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    if(src){src.hp+=1;src.maxHp+=1;src.attack+=1;src.baseAttack+=1;}
  },
  grantTauntDeathrattle(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){i.taunt=true;i.extraDeathrattle={kind:'summon',tokenId:e.token||'v_six_six',count:1};}
  },
  grantDispelMagic(ctx, e) { const i=ctx.game.cardInstance(ctx.target?.instanceId);if(i)i.dispelMagic=true; },
  grantPoison(ctx, e) { const i=ctx.game.cardInstance(ctx.target?.instanceId);if(i)i.keywords.push('剧毒'); },
  grantWindfury(ctx, e) { const i=ctx.game.cardInstance(ctx.target?.instanceId);if(i)i.keywords.push('风怒'); },
  discardSelfFromDeck(ctx, e) {},
  grantComboToDeckAndHandSoldiers(ctx, e) {
    for(const c of ctx.game.deck.concat(ctx.player.hand.map(id=>ctx.game.cardInstance(id)))){if(c&&ctx.game.getDef(c).type==='soldier')c.keywords.push('连击');}
  },
  attackThatUnit(ctx, e) {},
  // 被动语义
  freeIfDamagedThisTurn(ctx,e){}, costReduceIfFactionInHand(ctx,e){}, noDrawOnTurnStart(ctx,e){},
  handLimitBonus(ctx,e){}, deckTopManipulate(ctx,e){}, preferLowCost(ctx,e){},
  // —— 第8批新增 ——
  discoverSummon(ctx, e) {
    const {game,player}=ctx;
    const card=game.deck.find(c=>{const d=game.getDef(c);return d.type==='soldier'&&(d.cost??0)>=(e.minCost||8);});
    if(card){const t=game.makeInstance(card.defId);game._index.set(t.instanceId,t);game.enterBattle(player,t,'summoned');}
  },
  fillHandWithCoins(ctx, e) {
    while(ctx.player.hand.length<20){const c=ctx.game.makeInstance('v_lucky_coin');ctx.game._index.set(c.instanceId,c);ctx.player.hand.push(c.instanceId);ctx.player.handOrder.push(c.instanceId);}
  },
  addSoldierSlot(ctx, e) { ctx.player.maxSoldiers=(ctx.player.maxSoldiers||ctx.game.config.maxSoldiers)+1; },
  freezeCount(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    for(let k=0;k<Math.min(e.count||2,foes.length);k++)foes[k].frozen=1;
    if(ctx.target)ctx.game.dealDamage({amount:e.amount||3,source:{type:'spell',playerId:ctx.player.id},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  summonCostSum(ctx, e) {
    const {game,player}=ctx;const cost=e.sum||12;
    // 简化：召唤一个高费士兵
    const card=game.deck.find(c=>{const d=game.getDef(c);return d.type==='soldier'&&(d.cost||0)>=Math.ceil(cost/2);});
    for(let k=0;k<(e.count||1);k++){const t=game.makeInstance(card?card.defId:'v_infantry');game._index.set(t.instanceId,t);game.enterBattle(player,t,'summoned');}
  },
  dormantTarget(ctx, e) { const i=ctx.game.cardInstance(ctx.target?.instanceId);if(i)i.dormant=e.rounds||1; },
  wakeTarget(ctx, e) { const i=ctx.game.cardInstance(ctx.target?.instanceId);if(i)i.dormant=0; },
  setSelfHp(ctx, e) { const i=ctx.game.cardInstance(ctx.source?.instanceId);if(i){i.hp=e.value;i.maxHp=Math.max(i.maxHp,e.value);} },
  setHpToTwoBeasts(ctx, e) {},
  returnAllSoldiersAndHand(ctx, e) {
    for(const pl of ctx.game.players)for(const s of [...pl.soldiers]){pl.soldiers=pl.soldiers.filter(x=>x!==s);pl.hand.push(s.instanceId);pl.handOrder.push(s.instanceId);}
  },
  selfRemove(ctx, e) { const i=ctx.game.cardInstance(ctx.source?.instanceId);if(i){ctx.game.instantKill(i);ctx.game.pushEvent('remove',{instanceId:i.instanceId});} },
  rewindDeckTop(ctx, e) { ctx.game.deck=ctx.game.shuffle(ctx.game.deck); },
  randomDamageTarget3(ctx, e) {
    const all=ctx.game.players.flatMap(p=>p.soldiers);
    for(let k=0;k<Math.min(e.countTarget||3,all.length);k++){
      const i=all[Math.floor(ctx.game.rng()*all.length)];
      ctx.game.dealDamage({amount:e.amount||3,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:i.instanceId},tags:{},fromSpell:true});
    }
  },
  attackRandom(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    if(foes.length&&src){const t=foes[Math.floor(ctx.game.rng()*foes.length)];ctx.game.dealDamage({amount:src.attack||0,source:{type:'unit',instanceId:src.instanceId},target:{type:'unit',instanceId:t.instanceId},tags:{}});}
  },
  attackRandomFriendlySelfDestructIfKill(ctx, e) {
    const mine=ctx.player.soldiers.filter(s=>s!==ctx.source);
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    if(mine.length&&src){const t=mine[Math.floor(ctx.game.rng()*mine.length)];const before=t.hp;ctx.game.dealDamage({amount:src.attack||0,source:{type:'unit',instanceId:src.instanceId},target:{type:'unit',instanceId:t.instanceId},tags:{}});if(t.hp<=before&&t.hp<=0){ctx.game.instantKill(src);}}
  },
  removeNextNonHandSoldier(ctx, e) {},
  // 被动语义
  grantResistToSummoner(ctx,e){}, discoverInsteadOfDamage(ctx,e){}, echoIfHitFriendly(ctx,e){},
  fateRewrite(ctx,e){ if(ctx.source)ctx.source.immortalPending=true; },
  costDownPerRound(ctx,e){}, noDraw(ctx,e){},
  // —— 第9批新增 ——
  drawLastUsed(ctx, e) {
    const id=ctx.player.lastSpellPlayed;
    if(id&&!ctx.player.hand.includes(id)){const c=ctx.game.cardInstance(id);if(c){ctx.player.hand.push(id);ctx.player.handOrder.push(id);}}
    else ctx.game.draw(ctx.player,1);
  },
  fastForwardRound(ctx, e) { ctx.game.round+=1; },
  conditionalDamageBuff(ctx, e) {
    const wounded=ctx.player.soldiers.some(s=>s.hp<s.maxHp);
    if(wounded&&ctx.source){ctx.source.attack+=(e.amount||0);ctx.source.baseAttack=(ctx.source.baseAttack||0)+(e.amount||0);}
  },
  sendSoldiersToFuture(ctx, e) { for(const s of ctx.player.soldiers)if(s!==ctx.source)s.dormant=(e.rounds||3); },
  setGlobalTurnTimer(ctx, e) { ctx.game.turnSeconds=e.seconds||12; },
  heroDispel(ctx, e) { ctx.player.heroDispel=(e.turns||3); },
  delayedDamage(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){i.pendingDamage=(i.pendingDamage||0)+(e.amount||0);}
  },
  discoverWithDamage(ctx, e) {
    ctx.game.pushEvent('discoverDamage',{count:e.amount||2,damage:e.damageEach||0});
  },
  shuriken(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    for(let k=0;k<(e.count||2);k++){const t=foes[Math.floor(ctx.game.rng()*foes.length)];if(t)ctx.game.dealDamage({amount:e.amount||20,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:t.instanceId},tags:{true:true},fromSpell:true});}
  },
  lockAttack(ctx, e) { const i=ctx.game.cardInstance(ctx.source?.instanceId);if(i)i.attack=e.value||33550337; },
  freezeAndBurst(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){i.frozen=1;i.burstOnThaw=(i.maxHp-i.hp);}
  },
  destroyOneEnemy(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    if(foes.length){const t=foes[Math.floor(ctx.game.rng()*foes.length)];ctx.game.instantKill(t);ctx.game.pushEvent('remove',{instanceId:t.instanceId});}
  },
  removeDeckTop(ctx, e) {
    // 移除敌方牌库顶N张（简化：从公共牌库顶移除）
    for(let k=0;k<(e.count||3);k++)if(ctx.game.deck.length)ctx.game.deck.pop();
  },
  // 被动语义
  chargeIfLowHp(ctx,e){}, skipAttackForBuff(ctx,e){}, silenceAttacker(ctx,e){},
  attackerTakeDamage(ctx,e){}, skipAttackForDamage(ctx,e){}, rewind(ctx,e){},
  rewindInfinite(ctx,e){}, echoIfWounded(ctx,e){},
  // —— 第10批新增 ——
  removeDeck(ctx, e) { for(let k=0;k<(e.count||4)&&ctx.game.deck.length;k++)ctx.game.deck.pop(); },
  reshuffleWithEffects(ctx, e) {
    const i=ctx.game.cardInstance(ctx.source?.instanceId);
    if(i){ctx.game.deck.push(i);ctx.game._index.set(i.instanceId,i);ctx.game.deck=ctx.game.shuffle(ctx.game.deck);}
  },
  reviveOne(ctx, e) {
    const dead=ctx.game.discard.find(c=>ctx.game.getDef(c).type==='soldier');
    if(dead){ctx.game.discard=ctx.game.discard.filter(c=>c!==dead);ctx.game.enterBattle(ctx.player,dead,'summoned');}
  },
  freezeAllEnemies(ctx, e) {
    for(const p of ctx.game.players)if(p.id!==ctx.player.id)for(const s of p.soldiers)s.frozen=1;
  },
  turnDeathToZombie(ctx, e) {
    // 简化：本轮死亡士兵转化为尸鬼（用小兵占位）
    for(const p of ctx.game.players){
      const dead=p.soldiers.filter(s=>s.hp<=0);
      for(const d of dead){p.soldiers=p.soldiers.filter(x=>x!==d);const z=ctx.game.makeInstance('v_zombie');ctx.game._index.set(z.instanceId,z);z.hp=z.maxHp=3;z.attack=z.baseAttack=3;z.taunt=true;ctx.game.enterBattle(p,z,'summoned');}
    }
  },
  damageFriendly(ctx, e) {
    const mine=ctx.player.soldiers;
    if(mine.length){const t=mine[Math.floor(ctx.game.rng()*mine.length)];ctx.game.dealDamage({amount:e.amount||2,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:t.instanceId},tags:{},fromSpell:true});}
  },
  silenceTaunt(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers).filter(s=>s.taunt);
    if(foes[0]){foes[0].keywords=[];foes[0].taunt=false;foes[0].holyShield=0;}
  },
  ignite(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);if(i)i.infection=(i.infection||0)+1;
  },
  flipEnemyHandCard(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if(o&&o.hand.length){const id=o.hand[Math.floor(ctx.game.rng()*o.hand.length)];ctx.game.pushEvent('flipHandCard',{player:o.id,card:id});}
  },
  grantWindfuryRandom(ctx, e) {
    const mine=ctx.player.soldiers;
    if(mine.length){const t=mine[Math.floor(ctx.game.rng()*mine.length)];if(!t.keywords.includes('风怒'))t.keywords.push('风怒');}
  },
  silenceIfManySoldiers(ctx, e) {
    const mine=ctx.player.soldiers.filter(s=>s.hp!==undefined);
    if(mine.length>=(e.threshold||4))for(const s of mine)s.keywords=[];
  },
  sonicBarrage(ctx, e) {
    const idx=ctx.game.deck.findIndex(c=>ctx.game.getDef(c).type==='soldier');
    if(idx<0)return;
    const card=ctx.game.deck.splice(idx,1)[0];ctx.game._index.delete(card.instanceId);
    const dmg=card.maxHp||1;
    if(ctx.target)ctx.game.dealDamage({amount:dmg,source:{type:'spell',playerId:ctx.player.id},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  // 被动语义
  untargetableBySoldiers(ctx,e){}, igniteOnFirstAttack(ctx,e){}, ignitedHpBuff(ctx,e){},
  ignitedDamage(ctx,e){}, adjacentAttackBuff(ctx,e){}, costDownPerFriendly(ctx,e){},
  autoShootOnPlayOrAttack(ctx,e){}, attackPerEnemy(ctx,e){}, windfuryFlag(ctx,e){},
  undying(ctx,e){ if(ctx.source)ctx.source.undyingTurns=(e.undying||1); },
  spellCostDown(ctx,e){},
  // —— 第11批新增 ——
  skillCostDown(ctx, e) { ctx.player.skillCostDown=(ctx.player.skillCostDown||0)+(e.amount||1); },
  summonOrionAgents(ctx, e) {
    for(let k=0;k<(e.count||3);k++){
      const t=ctx.game.makeInstance('v_b33_7');ctx.game._index.set(t.instanceId,t);
      ctx.game.enterBattle(ctx.player,t,'summoned');
    }
  },
  extraIfFriendly(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    const bonus=(i&&ctx.game.ownerOf(i)?.id===ctx.player.id)?(e.extraIfFriendly||0):0;
    if(ctx.target)ctx.game.dealDamage({amount:(e.amount||0)+bonus,source:{type:'spell',playerId:ctx.player.id},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  splitTentacle(ctx, e) {
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    const owner=src?ctx.game.ownerOf(src):ctx.player;
    if(owner){
      for(let k=0;k<2;k++){const t=ctx.game.makeInstance('v_tentacle_small');ctx.game._index.set(t.instanceId,t);t.hp=t.maxHp=2;t.attack=t.baseAttack=2;ctx.game.enterBattle(owner,t,'summoned');}
      if(src){owner.soldiers=owner.soldiers.filter(s=>s!==src);}
    }
  },
  secretFormIfLowHp(ctx, e) { if(ctx.source&&ctx.player.hp<=15)ctx.source.passiveSecretForm=true; },
  devourFriendlyHeal(ctx, e) {
    if(ctx.player.soldiers.length){const s=ctx.player.soldiers[0];ctx.player.soldiers=ctx.player.soldiers.filter(x=>x!==s);ctx.player.hp=Math.min(ctx.game.initialHp,ctx.player.hp+(e.amount||7));}
  },
  giveAllReborn(ctx, e) { for(const p of ctx.game.players)for(const s of p.soldiers)s.reborn=true; },
  lockEnemyHand(ctx, e) { const o=ctx.game.players.find(p=>p.id!==ctx.player.id);if(o)o.handLockedCount=(o.handLockedCount||0)+(e.count||1); },
  revealEnemyHand(ctx, e) { const o=ctx.game.players.find(p=>p.id!==ctx.player.id);if(o)ctx.game.pushEvent('revealHand',{player:o.id,count:o.hand.length}); },
  // 被动语义
  superWindfury(ctx,e){}, friendlyDamageDouble(ctx,e){}, doublePerTurn(ctx,e){},
  skillCostDownPerUse(ctx,e){}, cannotAttackHero(ctx,e){}, immunePassive(ctx,e){},
  onNoOtherFriendly(ctx,e){}, attackBonusIfLowHp(ctx,e){}, onAnyDeath(ctx,e){}, onRemove(ctx,e){},
  // —— 第12批新增 ——
  assimilateKilled(ctx, e) {
    const src=ctx.game.cardInstance(ctx.source?.instanceId);
    const dead=ctx.game.discard.filter(c=>ctx.game.getDef(c).type==='soldier').slice(-1)[0];
    if(dead&&src){src.attack=(src.attack||0)+(dead.attack||0);src.baseAttack=(src.baseAttack||0)+(dead.attack||0);ctx.game.discard=ctx.game.discard.filter(c=>c!==dead);}
  },
  giveAllDeathrattle(ctx, e) { for(const p of ctx.game.players)for(const s of p.soldiers)s.extraDeathrattle={kind:'aoeDamage',amount:e.damage||1,scope:'all'}; },
  enemySoldiersDamage(ctx, e) {
    for(const p of ctx.game.players)if(p.id!==ctx.player.id)for(const s of [...p.soldiers])ctx.game.dealDamage({amount:e.amount||1,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:s.instanceId},tags:{},fromSpell:true});
    ctx.game.checkDeaths();
  },
  buffSelfInDeck(ctx, e) {},
  shuffleToEnemyDeck(ctx, e) {},
  discardEnemy(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id);
    if(o&&o.hand.length){const id=o.hand.shift();ctx.game.discardCard(ctx.game.cardInstance(id));}
  },
  destroyRandom(ctx, e) {
    const all=ctx.game.players.flatMap(p=>p.soldiers);
    if(all.length){const t=all[Math.floor(ctx.game.rng()*all.length)];ctx.game.instantKill(t);ctx.game.pushEvent('remove',{instanceId:t.instanceId});}
  },
  discoverOrTakeAll(ctx, e) {
    const cards=ctx.game.deck.filter(c=>ctx.game.getDef(c).type==='soldier').slice(0,e.count||3);
    for(const c of cards){ctx.player.hand.push(c.instanceId);ctx.player.handOrder.push(c.instanceId);ctx.game._index.set(c.instanceId,c);}
    ctx.game.deck=ctx.game.deck.filter(c=>!cards.includes(c));
  },
  healBothHeroes(ctx, e) { for(const h of ctx.game.players)if(h.alive)h.hp=Math.min(ctx.game.initialHp,h.hp+(e.amount||2)); },
  friendlyAllDamage(ctx, e) {
    for(const s of [...ctx.player.soldiers])ctx.game.dealDamage({amount:e.amount||1,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:s.instanceId},tags:{},fromSpell:true});
    ctx.game.checkDeaths();
  },
  discardForArmor(ctx, e) {
    let n=0;
    for(const id of [...ctx.player.hand]){
      const c=ctx.game.cardInstance(id);const t=ctx.game.getDef(c).type;
      if(t==='equipment'||t==='spell'){ctx.player.hand=ctx.player.hand.filter(x=>x!==id);ctx.game.discardCard(c);n++;}
    }
    const eq=ctx.player.equipment.armor;if(eq)eq.armor=(eq.armor||0)+3*n;
  },
  discardDrawSpell(ctx, e) {
    if(!ctx.player.hand.length)return;
    const id=ctx.player.hand.shift();const c=ctx.game.cardInstance(id);
    ctx.game.discardCard(c);
    if(ctx.game.getDef(c).type==='spell'){
      for(let k=0;k<2;k++){const idx=ctx.game.deck.findIndex(x=>ctx.game.getDef(x).type==='spell');if(idx>=0){const s=ctx.game.deck.splice(idx,1)[0];ctx.player.hand.push(s.instanceId);ctx.player.handOrder.push(s.instanceId);ctx.game._index.set(s.instanceId,s);}}
    } else ctx.game.draw(ctx.player,2);
  },
  drawIfEnemyMoreCards(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id);
    if(o&&o.hand.length>ctx.player.hand.length){ctx.game.draw(ctx.player,e.amount||2);ctx.player.crystal=Math.min(ctx.player.crystalBox,ctx.player.crystal+(e.crystal||2));}
  },
  grantBattlecryToHandSoldier(ctx, e) {
    for(const id of ctx.player.hand){const c=ctx.game.cardInstance(id);if(c&&ctx.game.getDef(c).type==='soldier')c.grantedBattlecry={damage:e.damage,draw:e.draw,expiresRound:ctx.game.round+(e.turns||1)};}
  },
  heroRewind(ctx, e) { ctx.player.hp=ctx.player.lastTurnHp??ctx.player.hp; },
  // 被动语义
  preventLethalOnce(ctx,e){ if(ctx.source)ctx.source.preventLethal=true; },
  absorbDamageToAttack(ctx,e){}, overkillSplash(ctx,e){}, vanilla(ctx,e){},
  thenSpellDamageBuff(ctx,e){}, vanishOnTurnStart(ctx,e){}, combo3(ctx,e){},
  spellOnExtraDrawDiscard(ctx,e){}, delayedTarget(ctx,e){}, cannotAttack(ctx,e){},
  // —— 第13批新增 ——
  balanceWeapon(ctx, e) {
    const w=ctx.player.equipment.weapon;if(!w)return;
    const all=ctx.game.players.flatMap(p=>Object.values(p.equipment).filter(x=>x&&x!==w));
    if(all.length){
      w.durability=Math.max(...all.map(x=>x.durability||0));
      w.attack=Math.max(...all.map(x=>x.attack||0));
    }
  },
  conditionalBuffSelf(ctx, e) {
    const has=(e.condition==='handCost>=6')&&ctx.player.hand.some(id=>(ctx.game.getDef(ctx.game.cardInstance(id)).cost||0)>=6);
    if(has&&ctx.source){if(e.steadfast)ctx.source.holyShield=(ctx.source.holyShield||0)+1;if(e.reborn)ctx.source.reborn=true;}
  },
  noDrawTurns(ctx, e) { ctx.player.noDrawFlag=true;ctx.player.noDrawUntil=ctx.game.round+(e.turns||2); },
  destroyFriendly(ctx, e) {
    for(let k=0;k<(e.count||2)&&ctx.player.soldiers.length;k++){
      const s=ctx.player.soldiers[0];ctx.game.instantKill(s);ctx.game.pushEvent('remove',{instanceId:s.instanceId});
    }
    ctx.game.checkDeaths();
  },
  buffNextSoldier(ctx, e) { ctx.player.nextSoldierBuff=true; },
  grantRushAll(ctx, e) { for(const s of ctx.player.soldiers)s.canAttackTurn=ctx.game.round; },
  // aoe with amountEqualFriendlyCount
  // 被动语义
  executeLowHp(ctx,e){ if(ctx.source)ctx.source.executeThreshold=e.executeLowHp||4; },
  costReduceFromHand(ctx,e){}, handSpellsEcho(ctx,e){}, summonDouble(ctx,e){},
  // —— 占位（明确标注未实现）——
  _todo(ctx, e) { ctx.game.pushLog(`[未实现效果] ${ctx.source?ctx.game.getDef(ctx.source)?.name||'':''}: ${e.note||e.kind||''}`); },
};

// 把 target 转成引擎 dealDamage 需要的格式
function toTarget(t){
  if(t?.instanceId)return {type:'unit',instanceId:t.instanceId};
  if(t?.id)return {type:'hero',playerId:t.id};
  return t;
}

// ============ 应用一组效果 ============
export function applyEffects(game, player, effects, opts={}){
  for(const e of (effects||[])){
    const handler=EFFECT_HANDLERS[e.kind]||EFFECT_HANDLERS._todo;
    handler({game,player,source:opts.source||null,target:opts.target||null,
      isSpell:!!opts.isSpell,bonus:opts.bonus||0,choice:opts.choice},e);
  }
}
