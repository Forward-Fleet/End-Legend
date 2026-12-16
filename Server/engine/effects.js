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
    const victim=game.cardInstance(target.instanceId);
    const neighbors=e.sweep&&victim ? (()=>{const owner=game.ownerOf(victim);const i=owner?.soldiers.indexOf(victim);return owner?.soldiers.filter((_,j)=>j!==i&&Math.abs(j-i)<=e.sweep)||[];})() : [];
    const amt = (e.amount||0) + (isSpell ? (ctx.bonus||0) : 0) + (victim&&game.ownerOf(victim)?.id===player.id ? e.extraIfFriendly||0 : 0);
    game.dealDamage({
      amount:amt,
      source: isSpell ? {type:'spell',playerId:player.id} : {type:'unit',instanceId:ctx.source?.instanceId},
      target: toTarget(target),
      tags:{ trueDamage:!!e.true, absoluteTrue:!!e.absolute, counter:!isSpell },
      fromSpell:!!isSpell,
    });
    for(const s of neighbors)game.dealDamage({amount:amt,source:{type:'spell',playerId:player.id},target:toTarget(s),tags:{trueDamage:!!e.true,counter:true},fromSpell:!!isSpell});
    if(e.thenGrantPoison&&victim&&game.ownerOf(victim)&&!victim.keywords.includes('剧毒'))victim.keywords.push('剧毒');
    if(e.selfDamageIfKill&&victim&&!game.ownerOf(victim)&&game.discard.includes(victim))EFFECT_HANDLERS.selfDamage(ctx,{amount:e.selfDamageIfKill});
  },
  heal(ctx, e) {
    const { game, target } = ctx;
    if (!target) return;
    const amt = (e.amount||0)+(ctx.bonus||0);
    const i = target.instanceId ? game.cardInstance(target.instanceId) : game.players.find(p => p.id === (target.playerId || target.id));
    if (i) i.hp = Math.min(i.maxHp ?? game.initialHp, i.hp + amt);
  },
  draw(ctx, e) {
    const {game,player}=ctx;
    const n=(e.amount ?? (e.amountEqual==='openCount' ? ctx.source?.openCount ?? 0 : 1))+(ctx.bonus||0);
    game.draw(player,n,e.type ? c=>game.getDef(c).type===e.type : null);
  },
  drawBoth(ctx, e) {
    ctx.game.draw(ctx.player, e.amount||1);
    const o=ctx.game.players.find(x=>x.id!==ctx.player.id&&x.alive);
    if(o) ctx.game.draw(o, e.amount||1);
  },
  drawOpponent(ctx,e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if(o)ctx.game.draw(o,e.amount||1);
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
      if((e.scope==='enemy'||e.scope==='enemyAll')&&pl.id===player.id)continue;
      if(e.scope==='friendly'&&pl.id!==player.id)continue;
      victims.push(...pl.soldiers);
      if (e.includeHeroes) victims.push(pl);
    }
    for(const v of [...victims]){
      if(e.onlyWounded && v.hp>=v.maxHp) continue;
      if (e.freezeAll && v.instanceId && !(ctx.isSpell && v.dispelMagic)) v.frozen = 3;
      game.dealDamage({amount:amt,source:ctx.isSpell ? {type:'spell',playerId:player.id} : {type:'unit',instanceId:ctx.source?.instanceId},target:toTarget(v),tags:{counter:!ctx.isSpell},fromSpell:!!ctx.isSpell});
    }
  },

  // —— 状态 ——
  freeze(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i) i.frozen=(e.turns||3);   // 冻结: 3 轮次无法行动
  },
  silence(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i) ctx.game.silenceInst(i);
  },
  buff(ctx, e) {
    // target:'self' → 用效果来源自身（神庙守护者/南十字星等）
    const i=ctx.game.cardInstance(e.target==='self' ? ctx.source?.instanceId : ctx.target?.instanceId);
    const scale = i?.buffDouble ? 2 : 1;
    if(i){ i.hp+=(e.hp||0)*scale;i.maxHp+=(e.hp||0)*scale;i.attack+=(e.attack||0)*scale;i.baseAttack+=(e.attack||0)*scale;
      if(e.taunt)i.taunt=true; if(e.steadfast)i.holyShield=(i.holyShield||0)+(e.steadfast||1);
      if(e.resist)i.resist=(i.resist||0)+(e.resist||1);
      if(e.undying)i.undyingTurns=(i.undyingTurns||0)+(e.undying||1);
      if(e.windfuryFlag&&!i.keywords.includes('风怒'))i.keywords.push('风怒'); }
  },
  buffSelf(ctx, e) {
    const i=ctx.game.cardInstance(ctx.source?.instanceId);
    if(i){ i.hp+=(e.hp||0);i.maxHp+=(e.hp||0);i.attack+=(e.attack||0);i.baseAttack+=(e.attack||0); if(e.steadfast)i.holyShield+=(e.steadfast||1); }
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
    game.draw(player,e.amount??1,c=>{
      const d=game.getDef(c);
      return (!e.type||d.type===e.type)&&(!e.rarity||e.rarity.includes(d.rarity))&&(e.cost===undefined||d.cost===e.cost);
    });
  },
  drawByCosts(ctx, e) {
    for(const cost of e.costs||[]) ctx.game.draw(ctx.player,1,c=>ctx.game.getDef(c).cost===cost);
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
    if(e.filter === 'justDamaged1' && ctx.damage !== 1) return;
    if(e.onlyTaunt&&!i.taunt)return;
    if(e.onlyWounded&&i.hp>=i.maxHp)return;
    if(e.maxHp!==undefined&&i.hp>=e.maxHp)return;
    ctx.game.destroyUnit(i);
  },
  destroyAll(ctx, e) {
    for(const pl of ctx.game.players){
      for(const s of [...pl.soldiers]){
        if(e.scope==='enemy'&&pl.id===ctx.player.id)continue;
        if(e.scope==='friendly'&&pl.id!==ctx.player.id)continue;
        // filter：如 'hp<3'
        if(e.filter==='hp<3' && s.hp>=3) continue;
        ctx.game.destroyUnit(s);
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
    if(e.condition==='enemySoldiers>4' && foes.length<=4)return;
    if(ctx.player.soldiers.length >= (ctx.player.maxSoldiers ?? ctx.game.config.maxSoldiers))return;
    const i=ctx.game.cardInstance(ctx.target?.instanceId)||foes[Math.floor(ctx.game.rng()*foes.length)];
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
  damageSelfUnit(ctx,e) {
    if(ctx.source)ctx.game.dealDamage({amount:e.amount,source:{type:'unit',instanceId:ctx.source.instanceId},target:toTarget(ctx.source),tags:{counter:true},fromSpell:false});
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
    // 弃置对手牌：展示对手手牌数的牌背让玩家点选一张，然后随机弃置对手一张手牌（不绑定）
    const o = ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if (!o || !o.hand.length) return;
    ctx.game.queueChoice({ playerId: ctx.player.id, kind:'opponentDiscardPick', cardName: e.cardName || '弃置对手牌', opponentId: o.id, count: o.hand.length });
    return { paused: true };
  },
  transformToSnowman(ctx, e) {
    const n = ctx.player.hand.length;
    const i = ctx.game.cardInstance(ctx.target?.instanceId);
    if (!i) return;
    // 变成雪人 token：X 血 X 攻（X=手牌数），清掉原词条
    i.defId='v_snowman';
    i.hp=i.maxHp=Math.max(1,n); i.attack=i.baseAttack=n;
    i.keywords=[]; i.taunt=false; i.holyShield=0; i.resist=0; i.reborn=false;
    ctx.game.pushEvent('reveal',{instanceId:i.instanceId});
  },
  silenceAll(ctx, e) {
    // 沉默：移除全部词条；若带 duration，则记录"本轮次内不得恢复词条"的持续状态。
    for (const pl of ctx.game.players) for (const s of pl.soldiers) {
      const keys=new Set([...Object.keys(ctx.game.getDef(s).passive||{}),'keywords','taunt','holyShield','resist','reborn','dispelMagic','stealth','immune','absoluteImmune','undyingTurns','extraActions','copiedDeathrattleEffects','extraDeathrattle','grantedBattlecry','silenced']);
      const state=Object.fromEntries([...keys].map(k=>[k,structuredClone(s[k])]));
      ctx.game.silenceInst(s);
      if (e.duration) {s.silencedUntilRound = ctx.game.round + e.duration;s.silenceRestore={round:s.silencedUntilRound,state};}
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
    ctx.game.draw(ctx.player,e.count||e.amount||1,c=>!e.type||ctx.game.getDef(c).type===e.type);
  },
  // —— 第2批新增 ——
  choice(ctx, e) {
    if (e.condition === 'spellLastTurn' && !((ctx.player.spellsPlayedLastTurn || 0) > 0)) { ctx.game.pushLog('上回合没有用过法术，未触发选择。'); return; }
    // 抉择必须等待玩家选定；若 ctx.choice 未提供则暂停当前结算。
    if (ctx.choice === undefined || ctx.choice === null) {
      ctx.game.queueChoice({
        playerId: ctx.player.id,
        kind: 'option',
        cardName: ctx.source ? ctx.game.getDef(ctx.source).name : (e.cardName || '抉择'),
        sourceInstanceId: ctx.source?.instanceId || null,
        target: ctx.target || null,
        isSpell: !!ctx.isSpell,
        bonus: ctx.bonus || 0,
        options: e.options || [],
        continuation: ctx.continuation || null,
      });
      return { paused: true };
    }
    const opts=e.options||[];
    const picked=opts[ctx.choice];
    if (!picked) {
      ctx.game.pushLog(`抉择索引无效：${ctx.choice}`);
      return;
    }
    if(picked.effects) applyEffects(ctx.game,ctx.player,picked.effects,{source:ctx.source,target:ctx.target,isSpell:ctx.isSpell,bonus:ctx.bonus,choice:ctx.choice});
    ctx.game.pushEvent('choiceMade',{card:ctx.source?ctx.game.getDef(ctx.source)?.name||'': '',label:picked.label||''});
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
    // 对牌库内所有士兵造成伤害：扣生命，归零者进入弃牌堆。
    const {game} = ctx;
    const amount = e.amount || 3;
    const dead = [];
    for (const c of game.deck) {
      if (game.getDef(c).type !== 'soldier') continue;
      c.hp = (c.hp ?? c.maxHp ?? 0) - amount;
      if (c.hp <= 0) dead.push(c);
    }
    if (!dead.length) return;
    const deadIds = new Set(dead.map(c => c.instanceId));
    game.deck = game.deck.filter(c => !deadIds.has(c.instanceId));
    for (const c of dead) game.discard.push(c);
    game.pushEvent('deckDeaths', { instanceIds: [...deadIds], amount });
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
    // 选择一个友方士兵的亡语，转移到手牌中所有士兵：复制其亡语效果列表。
    const src = ctx.game.cardInstance(ctx.target?.instanceId)
      || ctx.player.soldiers.find(s => ctx.game.getDef(s).triggers?.deathrattle?.length);
    if (!src) return;
    const deathrattle = ctx.game.getDef(src).triggers?.deathrattle || [];
    if (!deathrattle.length) return;
    for (const id of ctx.player.hand) {
      const c = ctx.game.cardInstance(id);
      if (!c || ctx.game.getDef(c).type !== 'soldier') continue;
      c.copiedDeathrattleEffects = JSON.parse(JSON.stringify(deathrattle));
    }
    ctx.game.pushEvent('copyDeathrattle', { sourceId: src.instanceId, count: deathrattle.length });
  },
  selfDestruct(ctx, e) {
    const i=ctx.game.cardInstance(ctx.source?.instanceId);
    if(i){ctx.game.destroyUnit(i);}
  },
  // 被动标记（由引擎相应时机处理）
  thenGrantPoison(ctx,e){ if(ctx.source)ctx.source.poisonOnHit=true; },
  extraCostIfFriendlySoldier(ctx, e) { if(ctx.player.soldiers.length){ctx.player.soldiers.forEach(s=>{s.costExtra=(s.costExtra||0)+(e.amount||2)});} },
  selfDamageIfKill(ctx, e) { if(ctx.source)ctx.source.selfDamageOnKill=e.amount||3; },
  swapHandSoldierWithEnemySoldier(ctx, e) {
    // 等价代换：先选我方 1 张手牌士兵，再选敌方 1 名场上士兵（过载由卡表后续效果处理）
    const cards=ctx.player.hand.map(id=>ctx.game.cardInstance(id)).filter(c=>c&&ctx.game.getDef(c).type==='soldier').map(c=>c.instanceId);
    if(!cards.length)return;
    ctx.game.queueChoice({playerId:ctx.player.id,kind:'swapPick',cardName:'等价代换',cards});
    return {paused:true};
  },
  bottomPick(ctx, e) {
    // 探底：查看牌库底部3张，玩家选1张加入手牌，其余留在底部原位。
    const count = Math.max(1, e.count || 3);
    const bottom = ctx.game.deck.slice(0, count);
    if (!bottom.length) return;
    ctx.game.queueChoice({
      playerId: ctx.player.id,
      kind: 'bottomPick',
      cardName: ctx.source ? ctx.game.getDef(ctx.source).name : '探底',
      sourceInstanceId: ctx.source?.instanceId || null,
      target: ctx.target || null,
      isSpell: !!ctx.isSpell,
      bonus: ctx.bonus || 0,
      cards: bottom.map(c => c.instanceId),
      continuation: ctx.continuation || null,
    });
    return { paused: true };
  },
  delayedSummon(ctx, e) { if(ctx.source)ctx.source.delayedSummon={rounds:e.rounds||4,tokenId:e.tokenId}; },
  enemyTurnAttackBuff(ctx, e) { if(ctx.source)ctx.source.enemyTurnAttackBuff=e.amount||2; },
  crystalGainOnSpend(ctx, e) { ctx.player.crystalGainOnSpend=true; },
  costCrystals(ctx, e) { ctx.player.crystal=Math.max(0,ctx.player.crystal-(e.amount||1)); },
  // —— 第4批新增 ——
  giveEnemyWeapon(ctx, e) {
    // 忏悔：给敌人装上此武器，并立刻强制其用武器攻击（攻击施法者的英雄）
    const o=ctx.game.players.find(p=>p.id===(ctx.opponentId||(p.id!==ctx.player.id&&p.alive?p.id:null)));
    if(!o||!ctx.source)return;
    const i=ctx.game.cardInstance(ctx.source.instanceId);
    if(!i)return;
    o.equipment.weapon=i;
    ctx.game.pushLog(`${o.name} 被强制装备「忏悔」，立即攻击！`);
    // 强制攻击：无视回合/休眠，用武器攻击施法者英雄
    const w=i;
    const dmg=w.attack||0;
    if(dmg>0){
      ctx.game.dealDamage({amount:dmg,source:{type:'hero',playerId:o.id},target:{type:'hero',playerId:ctx.player.id},tags:{}});
      ctx.game.pushEvent('attack',{attackerId:w.instanceId,target:{type:'hero',playerId:ctx.player.id}});
    }
    if(typeof w.durability==='number'){w.durability-=1;if(w.durability<=0){delete o.equipment.weapon;ctx.game.discardCard(w);}}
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
    // 所有人共用同一牌库；揭示不会将卡移出牌库。
    if(o && ctx.game.deck.length >= 2){
      const [b,a] = ctx.game.deck.slice(-2);
      ctx.game.pushEvent('duel',{a:a.instanceId,b:b.instanceId});
      const ca=ctx.game.getDef(a).cost, cb=ctx.game.getDef(b).cost;
      if(ca!==cb) ctx.game.draw(ca>cb?ctx.player:o,1);
    }
  },
  playEnemyCardFromHand(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);
    if(o&&o.hand.length){const id=o.hand.shift();ctx.game.pushEvent('stolenPlay',{card:id});ctx.game.discardCard(ctx.game.cardInstance(id));}
  },
  repeatWhileDeath(ctx, e) {
    // 亵渎：对所有敌方士兵造成 1 点伤害；每有 1 个士兵死亡，再重复一次（累计计数）。
    let remaining = 1;
    let guard = 0;
    while (remaining > 0 && guard++ < 100) {
      remaining -= 1;
      let deathsThisWave = 0;
      for (const pl of ctx.game.players) {
        if (e.scope === 'enemyAll' && pl.id === ctx.player.id) continue;
        for (const s of [...pl.soldiers]) {
          const wasAlive = s.hp > 0;
          ctx.game.dealDamage({ amount: e.amount || 1, source: { type: 'spell', playerId: ctx.player.id }, target: { type: 'unit', instanceId: s.instanceId }, tags: {}, fromSpell: true });
          if (wasAlive && (s.hp <= 0 || !pl.soldiers.includes(s))) deathsThisWave++;
        }
      }
      ctx.game.checkDeaths();
      remaining += deathsThisWave;
    }
  },
  spiderWeb(ctx, e) { const t=ctx.game.makeInstance('v_skeleton');ctx.game._index.set(t.instanceId,t);
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id&&p.alive);if(o)ctx.game.enterBattle(o,t,'summoned'); },
  eliminate3ThenReturn(ctx, e) {
    const {game}=ctx;
    const pool=game.players.filter(p=>p.alive).flatMap(p=>[...p.soldiers,...p.buildings].map(card=>({card,owner:p})));
    const chosen=game.shuffle(pool).slice(0,3), counts=new Map();
    for(const {card,owner} of chosen){
      counts.set(owner,(counts.get(owner)||0)+1);
      game.removeCard(card);game.stripFromZones(card);
      game.pushEvent('remove',{instanceId:card.instanceId});
    }
    for(const [owner,count] of counts)game.draw(owner,count);
  },
  selfDormant(ctx, e) { if(ctx.source)ctx.source.dormant=(e.rounds||1); },
  // 被动语义标记（由引擎相应系统读取）
  forceAttack(ctx, e) { if(ctx.source)ctx.source.forceAttack=true; }, rage(ctx, e) { if(ctx.source)ctx.source.rage=true; }, buffDouble(ctx, e) { // 受增益×2：由buff handler读取标记
if(ctx.source)ctx.source.buffDouble=true; }, echoDouble(ctx, e) { if(ctx.source)ctx.source.echoDouble=true; },
  dormantUntilSoldiers(ctx, e) { if(ctx.source)ctx.source.dormantUntilSoldiers=e.count||2; }, dormantRounds(ctx, e) { if(ctx.source)ctx.source.dormantRounds=e.rounds||1; }, enchant(ctx, e) { ctx.player.enchantment+=(e.amount||1); },
  globalHandLockPassive(ctx, e) { ctx.game.handLocked=true; }, copyPreviousCard(ctx, e) { if(ctx.source)ctx.source.copyPreviousCard=true; }, spiderWebPassive(ctx, e) { if(ctx.source)ctx.source.spiderWeb=true; },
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
    const i=ctx.game.cardInstance(ctx.target?.instanceId)||ctx.source;
    if(i){const o=ctx.game.ownerOf(i);if(o){o.soldiers=o.soldiers.filter(s=>s!==i);o.hand.push(i.instanceId);o.handOrder.push(i.instanceId);
      i.tempCostPrev = i.costOverride; i.tempCostOverride = true;   // 只持续本回合
      i.costOverride=Math.max(0,(ctx.game.getDef(i).cost||0)-(e.amount||0));}}
  },
  mutualAttackAll(ctx, e) {
    // 末日战役：双方士兵互相攻击（只配对不同玩家的士兵；没有己方士兵就什么都不发生）
    const all=ctx.game.players.flatMap(p=>p.soldiers.map(s=>({s,owner:p.id})));
    for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++){
      if(all[i].owner===all[j].owner) continue;
      const a=all[i].s,b=all[j].s;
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
    const all=ctx.game.players.filter(p=>e.scope!=='enemy'||p.id!==ctx.player.id).flatMap(p=>e.includeHeroes?[...p.soldiers,p]:p.soldiers);
    const times=Math.min(e.countTarget||1,all.length);
    let hitFriendly=false;
    for(let k=0;k<times;k++){
      if(!all.length)break;
      const [t]=all.splice(Math.floor(ctx.game.rng()*all.length),1);
      const owner=ctx.game.ownerOf(t);
      if(owner&&owner.id===ctx.player.id)hitFriendly=true;
      ctx.game.dealDamage({amount:e.amount||1,source:ctx.isSpell?{type:'spell',playerId:ctx.player.id}:{type:'unit',instanceId:ctx.source?.instanceId},target:toTarget(t),tags:{counter:!ctx.isSpell},fromSpell:!!ctx.isSpell});
    }
    // 超光子散射：若有命中友方士兵，则回响（重复一次）
    if(hitFriendly&&ctx.source?.echoIfHitFriendly){
      ctx.game.pushLog('超光子散射命中友方，回响一次。');
      EFFECT_HANDLERS.randomDamage({...ctx,source:{...ctx.source,echoIfHitFriendly:false}},e);
    }
  },
  peekDrawDamageEqualCost(ctx, e) {
    const idx=ctx.game.deck.length-1;if(idx<0)return;
    const c=ctx.game.deck[idx];if(!ctx.game.draw(ctx.player,1))return;
    const cost=ctx.game.getDef(c).cost||0;
    if(ctx.target)ctx.game.dealDamage({amount:cost,source:{type:'spell',playerId:ctx.player.id},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  destroyHighestAttack(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers).sort((a,b)=>(b.attack||0)-(a.attack||0));
    if(foes[0]){ctx.game.destroyUnit(foes[0]);}
  },
  destroyLast(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    if(foes.length){ctx.game.destroyUnit(foes.at(-1));}
  },
  // 被动语义标记
  dieOnHit(ctx, e) { if(ctx.source)ctx.source.dieOnHit=true; }, poisonPassive(ctx, e) { if(ctx.source&&!ctx.source.keywords.includes('剧毒'))ctx.source.keywords.push('剧毒'); }, ignoreCounter(ctx, e) { if(ctx.source)ctx.source.ignoreCounter=true; }, massive(ctx, e) { if(ctx.source)ctx.source.massive=true; },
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
    if(i){if(e.buffBefore){i.hp+=(e.buffBefore.hp||0);i.maxHp+=(e.buffBefore.hp||0);i.attack+=(e.buffBefore.attack||0);}ctx.game.destroyUnit(i);}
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
  gainCardFromDeath(ctx, e) { ctx.player.gainCardOnEnemyDeath=true; }, // 被动
  // 被动语义
  destroyOnDamaged(ctx, e) { if(ctx.source)ctx.source.destroyOnDamaged=true; }, randomRace(ctx, e) { if(ctx.source)ctx.source.randomRace=true; }, inHand(ctx, e) { if(ctx.source)ctx.source.inHandEffect=e.effect||null; }, factionBuff(ctx, e) { if(ctx.source)ctx.source.factionBuff={faction:e.faction,amount:e.amount||1}; },
  force(ctx, e) { if(ctx.source)ctx.source.force=true; }, heroDamageBonus(ctx, e) { if(ctx.source)ctx.source.heroDamageBonus=e.amount||2; }, overkillCarry(ctx, e) { if(ctx.source)ctx.source.overkillCarry=true; }, justDamaged1(ctx, e) { if(ctx.source)ctx.source.onlyJustDamaged1=true; },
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
    for(const pl of ctx.game.players) for(const s of pl.soldiers){if(s===ctx.source)continue;s.hp=s.maxHp=e.hp||3;s.attack=s.baseAttack=e.attack||3;}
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
    if (ctx.target && ctx.target.instanceId) {
      const t=ctx.game.cardInstance(ctx.target.instanceId);
      if (t) { t.hp+=(e.hp||0); t.maxHp+=(e.hp||0); t.attack+=(e.attack||0); t.baseAttack+=(e.attack||0); }
      return;
    }
    for(const s of ctx.player.soldiers){
      if((e.factions||[]).includes(ctx.game.getDef(s).faction)){s.hp+=(e.hp||0);s.maxHp+=(e.hp||0);s.attack+=(e.attack||0);s.baseAttack+=(e.attack||0);}
    }
  },
  delayedAoe(ctx, e) {
    // 走引擎统一的计划效果队列（每次回合开始结算）——原 src.pendingAoe 从未被消费
    ctx.game.scheduledEffects = ctx.game.scheduledEffects || [];
    ctx.game.scheduledEffects.push({ kind:'turnStartAoe', amount:e.amount||1, scope:e.scope||'enemyAll', turns:e.turns||1, playerId:ctx.player.id });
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
  discardSelfFromDeck(ctx, e) { const i=ctx.game.cardInstance(ctx.source?.instanceId);if(i)ctx.game.discardCard(i); },
  grantComboToDeckAndHandSoldiers(ctx, e) {
    for(const c of ctx.game.deck.concat(ctx.player.hand.map(id=>ctx.game.cardInstance(id)))){if(c&&ctx.game.getDef(c).type==='soldier')c.keywords.push('连击');}
  },
  attackThatUnit(ctx, e) { if(ctx.source)ctx.source.attackOnEnemyPlay=true; },
  // 被动语义
  freeIfDamagedThisTurn(ctx, e) { if(ctx.source)ctx.source.freeIfDamagedThisTurn=true; }, costReduceIfFactionInHand(ctx, e) { if(ctx.source)ctx.source.costReduceIfFaction={faction:e.faction||'野兽',factions:e.factions||['野兽','龙'],amount:e.amount||2}; }, noDrawOnTurnStart(ctx, e) { ctx.player.noDrawOnTurnStart=true; },
  handLimitBonus(ctx, e) { ctx.player.handLimitBonus=(ctx.player.handLimitBonus||0)+(e.amount||3); }, deckTopManipulate(ctx, e) { if(ctx.source)ctx.source.deckTopManipulate=e.count||3; }, preferLowCost(ctx, e) { // 优先抽低费：由draw handler读取e.preferLowCost
ctx.player.preferLowCostDraws=true; },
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
    const pool=[...foes];
    for(let k=0;k<Math.min(e.count||2,pool.length);k++){
      const j=Math.floor(ctx.game.rng()*pool.length);
      pool.splice(j,1)[0].frozen=3;
    }
    if(ctx.target)ctx.game.dealDamage({amount:e.amount||3,source:{type:'spell',playerId:ctx.player.id},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  summonCostSum(ctx, e) {
    // 从公共牌库中选 count 张士兵，使费用之和恰为 sum；找不到合法组合则不召唤。
    const { game, player } = ctx;
    const total = e.sum || 12;
    const count = Math.max(1, e.count || 2);
    const soldiers = game.deck.filter(c => game.getDef(c).type === 'soldier');
    const pick = [];
    const search = (start, remaining, chosen) => {
      if (chosen.length === count) return remaining === 0 ? chosen.slice() : null;
      if (start >= soldiers.length) return null;
      for (let i = start; i < soldiers.length; i++) {
        const cost = game.getDef(soldiers[i]).cost || 0;
        if (cost > remaining) continue;
        const found = search(i + 1, remaining - cost, [...chosen, soldiers[i]]);
        if (found) return found;
      }
      return null;
    };
    const combo = search(0, total, pick);
    if (!combo) { game.pushEvent('summonCostSumFailed', { sum: total, count }); return; }
    game.deck = game.deck.filter(c => !combo.includes(c));
    for (const chosen of combo) {
      const t = game.makeInstance(chosen.defId);
      game._index.set(t.instanceId, t);
      game.enterBattle(player, t, 'summoned');
    }
    game.pushEvent('summonCostSum', { costs: combo.map(c => game.getDef(c).cost || 0) });
  },
  dormantTarget(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){ i.dormant=e.rounds||1; if(ctx.source) ctx.source.dormantTargetId = i.instanceId; }
  },
  wakeTarget(ctx, e) {
    // 亡语：解除束缚者选中的那个士兵的休眠
    const id = ctx.source?.dormantTargetId || ctx.target?.instanceId;
    const i = id ? ctx.game.cardInstance(id) : null;
    if(i) i.dormant=0;
  },
  setSelfHp(ctx, e) { const i=ctx.game.cardInstance(ctx.source?.instanceId);if(i){i.hp=e.value;i.maxHp=Math.max(i.maxHp,e.value);} },
  setHpToTwoBeasts(ctx, e) { if(ctx.source)ctx.source.setHpToTwoBeasts=true; },
  returnAllSoldiersAndHand(ctx, e) {
    for(const pl of ctx.game.players)for(const s of [...pl.soldiers]){pl.soldiers=pl.soldiers.filter(x=>x!==s);pl.hand.push(s.instanceId);pl.handOrder.push(s.instanceId);}
  },
  selfRemove(ctx, e) { const i=ctx.game.cardInstance(ctx.source?.instanceId);if(i){ctx.game.removeCard(i);ctx.game.stripFromZones(i);} },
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
  removeNextNonHandSoldier(ctx, e) { ctx.player.removeNextNonHandSoldier=true; },
  // 被动语义
  grantResistToSummoner(ctx, e) { ctx.player.grantResistToSummoners=(ctx.player.grantResistToSummoners||0)+(e.amount||1); }, discoverInsteadOfDamage(ctx, e) { ctx.player.discoverInsteadOfDamage=true; }, echoIfHitFriendly(ctx, e) { if(ctx.source)ctx.source.echoIfHitFriendly=true; },
  fateRewrite(ctx,e){ if(ctx.source)ctx.source.immortalPending=true; },
  costDownPerRound(ctx, e) { if(ctx.source)ctx.source.costDownPerRound=e.amount||1; }, noDraw(ctx, e) { ctx.player.noDrawFlag=true; },
  // —— 第9批新增 ——
  drawLastUsed(ctx, e) {
    // 闪回：抽 1 张你上个轮次中使用过的牌（找不到则摸1张）
    const p=ctx.player, g=ctx.game;
    const ledger=(p.spellLedger||[]).filter(x=>x.round<g.round);
    if(ledger.length){
      const latest=Math.max(...ledger.map(x=>x.round));
      const cands=ledger.filter(x=>x.round===latest&&!p.hand.includes(x.id)).map(x=>g.cardInstance(x.id)).filter(c=>c&&g.discard.includes(c));
      if(cands.length){const c=cands[Math.floor(g.rng()*cands.length)];g.discard=g.discard.filter(x=>x!==c);p.hand.push(c.instanceId);p.handOrder.push(c.instanceId);g.pushEvent('draw',{playerId:p.id,cards:[c.instanceId]});return;}
    }
    g.draw(p,1);
  },
  fastForwardRound(ctx, e) {
    // 快进 1 个轮次：推进到下个轮次，并按轮次刷新所有玩家的结晶
    ctx.game.round += 1;
    for (const pl of ctx.game.players) { pl.crystal = Math.min(pl.crystalBox, Math.min(10, 3 + (ctx.game.round - 1))); pl.crystalQuota = pl.crystal; }
    ctx.game.pushEvent('fastForward', { round: ctx.game.round });
  },
  conditionalDamageBuff(ctx, e) {
    const wounded=ctx.player.soldiers.some(s=>s.hp<s.maxHp);
    if(wounded&&ctx.source){ctx.source.attack+=(e.amount||0);ctx.source.baseAttack=(ctx.source.baseAttack||0)+(e.amount||0);}
  },
  sendSoldiersToFuture(ctx, e) { for(const p of ctx.game.players)for(const s of p.soldiers)if(s!==ctx.source)s.dormant=(e.rounds||3); },
  setGlobalTurnTimer(ctx, e) { ctx.game.turnSeconds=e.seconds||12; },
  heroDispel(ctx, e) { ctx.player.heroDispel=(e.turns||3); },
  delayedDamage(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){i.pendingDamage=(i.pendingDamage||0)+(e.amount||0);i.pendingDamagePlayerId=ctx.player.id;}
  },
  discoverWithDamage(ctx, e) {
    ctx.game.pushEvent('discoverDamage',{count:e.amount||2,damage:e.damageEach||0});
  },
  shuriken(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    for(let k=0;k<(e.count||2);k++){const t=foes[Math.floor(ctx.game.rng()*foes.length)];if(t)ctx.game.dealDamage({amount:e.amount||20,source:{type:'unit',instanceId:ctx.source?.instanceId},target:{type:'unit',instanceId:t.instanceId},tags:{trueDamage:!!e.true,noBlock:true,counter:true},fromSpell:false});}
  },
  lockAttack(ctx, e) { const i=ctx.game.cardInstance(ctx.source?.instanceId);if(i)i.attack=e.value||33550337; },
  freezeAndBurst(ctx, e) {
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(i){i.frozen=3;i.burstOnThaw=3;i.burstPlayerId=ctx.player.id;}
  },
  destroyOneEnemy(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers);
    if(foes.length){const t=foes[Math.floor(ctx.game.rng()*foes.length)];ctx.game.destroyUnit(t);}
  },
  removeDeckTop(ctx, e) {
    // 牌库是公用的、无归属：从公共牌库顶移除 N 张（移出对战，不进弃牌堆）。
    const removed = [];
    for (let k = 0; k < (e.count || 3) && ctx.game.deck.length; k++) {
      const card = ctx.game.deck.pop();
      removed.push(card.instanceId);
      ctx.game._index.delete(card.instanceId);
      ctx.game.removed.push(card);
    }
    ctx.game.pushEvent('removeDeckTop', { count: removed.length, cards: removed });
  },
  // 被动语义
  chargeIfLowHp(ctx, e) { if(ctx.source)ctx.source.chargeIfLowHp=e.hp||15; }, skipAttackForBuff(ctx, e) { if(ctx.source)ctx.source.skipAttackForBuff=e.amount||2; }, silenceAttacker(ctx, e) { if(ctx.source)ctx.source.silenceAttacker=true; },
  attackerTakeDamage(ctx, e) { if(ctx.source)ctx.source.attackerTakeDamage=e.amount||5; }, skipAttackForDamage(ctx, e) { if(ctx.source)ctx.source.skipAttackForDamage=e.amount||1; }, rewind(ctx, e) { if(ctx.source)ctx.source.rewind=true; },
  rewindInfinite(ctx, e) { if(ctx.source)ctx.source.rewindInfinite=true; }, echoIfWounded(ctx, e) { if(ctx.source)ctx.source.echoIfWounded=true; },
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
    for(const p of ctx.game.players)if(p.id!==ctx.player.id)for(const s of p.soldiers)s.frozen=3;
  },
  turnDeathToZombie(ctx, e) {
    // 回合结束时，将本轮次内所有死亡士兵转化为 3/3 带嘲讽的尸鬼（无法被士兵选中）。
    const deaths = ctx.game.deathsThisRound || [];
    if (!deaths.length) return;
    ctx.game.deathsThisRound = [];
    for (const death of deaths) {
      // 尸鬼归属于永冬统领的持有者（转化者），而非死亡士兵原属玩家。
      const owner = ctx.player?.alive ? ctx.player : ctx.game.players.find(p => p.id === death.ownerId);
      if (!owner?.alive) continue;
      // 尸鬼不是卡表卡牌：按文档直接构造 3/3 嘲讽、无法被士兵选中的单位。
      const zombie = ctx.game.makeInstance('v_zombie_token');
      zombie.hp = zombie.maxHp = 3;
      zombie.attack = zombie.baseAttack = 3;
      zombie.taunt = true;
      zombie.untargetableBySoldiers = true;
      zombie.canAttackTurn = ctx.game.round + 1;
      zombie.keywords = [];
      ctx.game._index.set(zombie.instanceId, zombie);
      owner.soldiers.push(zombie);
      ctx.game.pushEvent('zombie', { from: death.defId, ownerId: owner.id, instanceId: zombie.instanceId });
    }
  },
  damageFriendly(ctx, e) {
    const chosen=ctx.game.cardInstance(ctx.target?.instanceId);
    const mine=chosen && ctx.player.soldiers.includes(chosen) ? [chosen] : ctx.player.soldiers;
    if(mine.length){const t=mine[Math.floor(ctx.game.rng()*mine.length)];ctx.game.dealDamage({amount:e.amount||2,source:{type:'spell',playerId:ctx.player.id},target:{type:'unit',instanceId:t.instanceId},tags:{},fromSpell:true});}
  },
  silenceTaunt(ctx, e) {
    const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id).flatMap(p=>p.soldiers).filter(s=>s.taunt);
    if(foes[0]) ctx.game.silenceInst(foes[0]);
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
    const s=ctx.game.cardInstance(ctx.target?.instanceId),owner=ctx.game.ownerOf(s);
    if(owner?.soldiers.length>=(e.threshold||4))ctx.game.silenceInst(s);
  },
  sonicBarrage(ctx, e) {
    const idx=ctx.game.deck.findIndex(c=>ctx.game.getDef(c).type==='soldier');
    if(idx<0)return;
    const card=ctx.game.deck.splice(idx,1)[0];ctx.game._index.delete(card.instanceId);
    const dmg=card.maxHp||1;
    if(ctx.target)ctx.game.dealDamage({amount:dmg,source:{type:'spell',playerId:ctx.player.id},target:toTarget(ctx.target),tags:{},fromSpell:true});
  },
  // 被动语义
  untargetableBySoldiers(ctx, e) { if(ctx.source)ctx.source.untargetableBySoldiers=true; }, igniteOnFirstAttack(ctx, e) { if(ctx.source)ctx.source.igniteOnFirstAttack=true; }, ignitedHpBuff(ctx, e) { if(ctx.source)ctx.source.ignitedHpBuff=e.amount||3; },
  ignitedDamage(ctx, e) { if(ctx.source)ctx.source.ignitedDamage=e.amount||6; }, adjacentAttackBuff(ctx, e) { if(ctx.source)ctx.source.adjacentAttackBuff=e.amount||3; }, costDownPerFriendly(ctx, e) { if(ctx.source)ctx.source.costDownPerFriendly=e.amount||1; },
  autoShootOnPlayOrAttack(ctx, e) { if(ctx.source)ctx.source.autoShoot=true; }, attackPerEnemy(ctx, e) { if(ctx.source)ctx.source.attackPerEnemy=e.amount||1; }, windfuryFlag(ctx, e) { if(ctx.source&&!ctx.source.keywords.includes('风怒'))ctx.source.keywords.push('风怒'); },
  undying(ctx,e){ if(ctx.source)ctx.source.undyingTurns=(e.undying||1); },
  spellCostDown(ctx, e) { ctx.player.spellCostDown=(ctx.player.spellCostDown||0)+(e.amount||1); },
  // —— 第11批新增 ——
  skillCostDown(ctx, e) { ctx.player.skillCostDown=(ctx.player.skillCostDown||0)+(e.amount||1); ctx.player.skillCostDownTurns=(e.turns||2); },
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
      if(src){owner.soldiers=owner.soldiers.filter(s=>s!==src);}
      for(let k=0;k<2;k++){const t=ctx.game.makeInstance(e.tokenId||'v_tentacle_small');ctx.game._index.set(t.instanceId,t);ctx.game.enterBattle(owner,t,'summoned');}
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
  superWindfury(ctx, e) { if(ctx.source&&!ctx.source.keywords.includes('超级风怒'))ctx.source.keywords.push('超级风怒'); }, friendlyDamageDouble(ctx, e) { if(ctx.source)ctx.source.friendlyDamageDouble=true; }, doublePerTurn(ctx, e) { if(ctx.source)ctx.source.doublePerTurn=true; },
  skillCostDownPerUse(ctx, e) { if(ctx.source)ctx.source.skillCostDownPerUse=e.amount||1; }, cannotAttackHero(ctx, e) { if(ctx.source)ctx.source.cannotAttackHero=true; }, immunePassive(ctx, e) { if(ctx.source)ctx.source.immune=true; },
  onNoOtherFriendly(ctx, e) { if(ctx.source)ctx.source.onNoOtherFriendly=true; }, attackBonusIfLowHp(ctx, e) { if(ctx.source)ctx.source.attackBonusIfLowHp=e.amount||1; }, onAnyDeath(ctx, e) { if(ctx.source)ctx.source.onAnyDeath=true; }, onRemove(ctx, e) { if(ctx.source)ctx.source.onRemove=true; },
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
  buffSelfInDeck(ctx, e) { if(ctx.source){ctx.source.buffInDeck={hp:e.hp||0,attack:e.attack||0};} },
  shuffleToEnemyDeck(ctx, e) {
    // 公共牌库没有归属；保留该实例的增益，避免同时留在弃牌堆。
    const s=ctx.source;
    if(s){
      s.maxHp += s.buffInDeck?.hp || 0;
      s.hp = s.maxHp;
      s.attack += s.buffInDeck?.attack || 0;
      s.baseAttack = s.attack;
      delete s.buffInDeck;
      ctx.game.stripFromZones(s);
      ctx.game.deck.push(s);
      ctx.game.deck=ctx.game.shuffle(ctx.game.deck);
    }
  },
  discardEnemy(ctx, e) {
    const o=ctx.game.players.find(p=>p.id!==ctx.player.id);
    if(!o||!o.hand.length)return;
    ctx.game.queueChoice({ playerId: ctx.player.id, kind:'opponentDiscardPick', cardName: e.cardName || '弃置对手牌', opponentId: o.id, count: o.hand.length });
    return { paused: true };
  },
  destroyRandom(ctx, e) {
    const all=ctx.game.players.flatMap(p=>p.soldiers);
    if(all.length){const t=all[Math.floor(ctx.game.rng()*all.length)];ctx.game.destroyUnit(t);}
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
    const cards=ctx.player.hand.map(id=>ctx.game.cardInstance(id)).filter(c=>ctx.game.getDef(c).type==='spell'||ctx.game.getDef(c).slot==='weapon');
    if(!cards.length)return;
    ctx.game.queueChoice({playerId:ctx.player.id,kind:'armorDiscard',cardName:'抽调援护',options:[{label:'完成（不再弃牌）'},...cards.map(c=>({label:`弃置 ${ctx.game.getDef(c).name}，获得3点护甲`,cardId:c.instanceId}))]});
    return {paused:true};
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
    const cards=ctx.player.hand.filter(id=>ctx.game.getDef(ctx.game.cardInstance(id)).type==='soldier');
    if(!cards.length)return;
    ctx.game.queueChoice({playerId:ctx.player.id,kind:'handTarget',cardName:'聚能压缩',cards,damage:e.damage,draw:e.draw});
    return {paused:true};
  },
  heroRewind(ctx, e) { ctx.player.hp=ctx.player.lastTurnHp??ctx.player.hp; },
  // 被动语义
  preventLethalOnce(ctx,e){ if(ctx.source)ctx.source.preventLethal=true; },
  absorbDamageToAttack(ctx, e) { if(ctx.source)ctx.source.absorbDamageToAttack=e.amount||3; }, overkillSplash(ctx, e) { if(ctx.source)ctx.source.overkillSplash=true; }, vanilla(ctx, e) {},
  thenSpellDamageBuff(ctx, e) { if(ctx.source)ctx.source.thenSpellDamageBuff=e.amount||1; }, vanishOnTurnStart(ctx, e) { if(ctx.source)ctx.source.vanishOnTurnStart=true; }, combo3(ctx, e) { if(ctx.source)ctx.source.extraActions=(e.count||3)-1; },
  spellOnExtraDrawDiscard(ctx, e) { if(ctx.source)ctx.source.spellOnExtraDrawDiscard=true; }, delayedTarget(ctx, e) { if(ctx.source)ctx.source.delayedTarget=e.rounds||1; }, cannotAttack(ctx, e) { if(ctx.source)ctx.source.cannotAttack=true; },
  // —— 第13批新增 ——
  balanceWeapon(ctx, e) {
    const w=ctx.player.equipment.weapon;if(!w)return;
    const all=ctx.game.players.map(p=>p.equipment.weapon).filter(Boolean);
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
      const s=ctx.player.soldiers[0];ctx.game.destroyUnit(s);
    }
    ctx.game.checkDeaths();
  },
  buffNextSoldier(ctx, e) { ctx.player.nextSoldierBuff=true; },
  grantRushAll(ctx, e) { for(const s of ctx.player.soldiers)s.canAttackTurn=ctx.game.round; },
  // aoe with amountEqualFriendlyCount
  // 被动语义
  executeLowHp(ctx,e){ if(ctx.source)ctx.source.executeThreshold=e.executeLowHp||4; },
  costReduceFromHand(ctx, e) { ctx.player.handCostReduce=(ctx.player.handCostReduce||0)+(e.amount||2); }, handSpellsEcho(ctx, e) { ctx.player.handSpellsEcho=e.turns||33550337; }, summonDouble(ctx, e) { ctx.player.summonDouble=true; },
  chaosDamage(ctx, e) {
    // 灰烬使徒：手牌、友方士兵、对手手牌依次编号 1..N，对每个士兵造成其编号伤害。
    const { game, player } = ctx;
    const opponent = game.players.find(x => x.id !== player.id && x.alive);
    let n = player.hand.length;
    for (const s of [...player.soldiers]) {
      n++;
      game.dealDamage({ amount: n, source: { type: 'spell', playerId: player.id }, target: { type: 'unit', instanceId: s.instanceId }, tags: {}, fromSpell: true });
    }
    if (opponent) {
      n += opponent.hand.length;
      for (const s of [...opponent.soldiers]) {
        n++;
        game.dealDamage({ amount: n, source: { type: 'spell', playerId: player.id }, target: { type: 'unit', instanceId: s.instanceId }, tags: {}, fromSpell: true });
      }
    }
    game.checkDeaths();
  },
  removeTargetFromGame(ctx, e) {
    // 把目标单位移出对战（不进弃牌堆）
    const i=ctx.game.cardInstance(ctx.target?.instanceId);
    if(!i)return;
    const owner=ctx.game.ownerOf(i);
    ctx.game.removeCard(i); ctx.game.stripFromZones(i);
    ctx.game.pushEvent('remove',{instanceId:i.instanceId});
    if(owner) ctx.game.checkDeaths();
  },
  destroyAllDrawPerKill(ctx, e) {
    // 古神在上：消灭所有士兵，每消灭一个就抽一张牌
    const {game, player} = ctx;
    let killed=0;
    for(const pl of game.players){
      for(const s of [...pl.soldiers]){
        game.destroyUnit(s);
        killed++;
      }
    }
    game.checkDeaths();
    if(killed) game.draw(player, killed);
  },
  convertCrystalBox(ctx, e) {
    // 群星之怒：把 2 个结晶载荷转化为 2 个群星之卵（触发 onCrystalConvert）
    const p=ctx.player;
    const probe=ctx.game.makeInstance('v_star_egg');
    if(probe.hp===null){ ctx.game.pushLog('群星之卵（token）卡表数据缺失，转化暂不可用。'); return; }
    if((p.crystalBox||0) < 2){ ctx.game.pushLog('结晶载荷不足 2，无法转化。'); return; }
    p.crystalBox -= 2;
    if(p.crystal>p.crystalBox)p.crystal=p.crystalBox;
    ctx.game.pushEvent('crystalConvert', { playerId:p.id });
    if(ctx.source) ctx.game.trigger('onCrystalConvert', ctx.source, {});
  },
  midasDouble(ctx, e) {
    // 金王米达斯：从此时起，结晶载荷、获得的终末结晶、消耗的终末结晶翻倍
    const p=ctx.player;
    p.crystalBox = (p.crystalBox||0) * 2;
    p.crystalDouble = true;
    ctx.game.pushEvent('midasDouble', { playerId:p.id });
  },
  pickOpponentHandCard(ctx, e) {
    // 检疫官：在任意一个对手手牌中选择一张卡移出对战
    const {game,player}=ctx;
    const cards=[];
    for(const o of game.players){ if(o.id===player.id||!o.alive)continue; for(const id of o.hand){ const c=game.cardInstance(id); if(c)cards.push(id); } }
    if(!cards.length) return;
    game.queueChoice({ playerId:player.id, kind:'handPick', cardName:'检疫官', cards });
    return { paused:true };
  },
  copyTopOfDiscard(ctx, e) {
    // 镜花水月：视为弃牌堆最顶部的牌（无论什么卡都能视为），消耗 = 被视牌 + 1。
    const { game, player } = ctx;
    const top = game.discard[game.discard.length - 1];
    if (!top) return;
    const topDef = game.getDef(top);
    if (['soldier','building','landmark','equipment'].includes(topDef.type)) {
      // 视为士兵：按被视牌打出（放置到场上）
      const t = game.makeInstance(top.defId);
      game._index.set(t.instanceId, t);
      game.enterBattle(player, t, 'placed');
      if(game.ownerOf(t))game.trigger('battlecry',t,{});
    } else if (topDef.type === 'spell') {
      // 视为法术：重放其效果
      const eff = topDef.effect || game.inferEffect(top);
      if (eff) applyEffects(game, player, eff, { target: ctx.target, isSpell: true, source:ctx.source });
    } else {
      // 视为其他类型：交给引擎按该牌类型处理
      game.pushEvent('mirrorCopy', { defId: top.defId });
    }
  },
  // —— 用户裁定（2026-12-15）新效果 ——
  silenceTauntAll(ctx, e) {
    for (const pl of ctx.game.players) for (const s of pl.soldiers) {
      if (s.taunt) ctx.game.silenceInst(s);
    }
  },
  delayedAoeEveryTurn(ctx, e) {
    // 飓风：每名玩家回合开始时对所有敌人造成 1 点伤害，共 N 个回合
    ctx.game.scheduledEffects = ctx.game.scheduledEffects || [];
    ctx.game.scheduledEffects.push({ kind:'turnStartAoe', amount:e.amount||1, scope:e.scope||'enemyAll', turns:e.turns||3, playerId:ctx.player.id, includeHeroes:!!e.includeHeroes });
  },
  friendlyStealthOneTurn(ctx, e) {
    for (const s of ctx.player.soldiers) s.hiddenOneTurn = 1;
  },
  fullMoonRuling(ctx, e) {
    // 月圆之夜：本回合内所有士兵获得吸血；本回合内对所有法术注能2并赋予超级吸血
    for (const pl of ctx.game.players) for (const s of pl.soldiers) {
      if (!s.keywords.includes('吸血')) s.keywords.push('吸血');
    }
    ctx.player.enchantment = (ctx.player.enchantment||0) + 2;
    ctx.player.spellsSuperLifesteal = true;
  },
  drawOneSoldierDiscount(ctx, e) {
    const before = ctx.player.hand.length;
    ctx.game.draw(ctx.player, 1);
    const newIds = ctx.player.hand.slice(before);
    for (const id of newIds) {
      const c = ctx.game.cardInstance(id);
      if (c && ctx.game.getDef(c).type === 'soldier') c.costOverride = Math.max(0, (ctx.game.getDef(c).cost||0) - 1);
    }
  },
  burnHandsAndSoldiers(ctx, e) {
    // 灰烬使徒：把双方手牌与自己的士兵融为灰烬
    for (const id of [...ctx.player.hand]) ctx.game.discardCard(ctx.game.cardInstance(id));
    ctx.player.hand = []; ctx.player.handOrder = [];
    for (const s of [...ctx.player.soldiers]) { ctx.game.destroyUnit(s); }
    ctx.game.checkDeaths();
  },
  opponentNoDrawForever(ctx, e) {
    for (const pl of ctx.game.players) if (pl.id !== ctx.player.id) { pl.noDrawFlag = true; pl.noDrawForever = true; }
  },
  gainArmorEqualChosenAttack(ctx, e) {
    const target = ctx.target ? ctx.game.cardInstance(ctx.target.instanceId) : null;
    const s = target || ctx.player.soldiers[0];
    if (!s) return;
    const amt = s.attack || 0;
    const eq = ctx.player.equipment.armor;
    if (eq) eq.armor = (eq.armor||0) + amt;
    else { const a = ctx.game.makeInstance('v_shield_guard'); ctx.game._index.set(a.instanceId,a); a.armor=amt; a.durability=99; ctx.player.equipment.armor=a; }
  },
  damageEqualFriendlyCount(ctx, e) {
    const amt = ctx.player.soldiers.length;
    if (ctx.target) ctx.game.dealDamage({ amount:amt, source:{type:'spell',playerId:ctx.player.id}, target:toTarget(ctx.target), tags:{}, fromSpell:true });
  },
  returnAndSilenceTarget(ctx, e) {
    const src = ctx.game.cardInstance(ctx.source?.instanceId);
    if (!src) return;
    // 攻击目标取当前选中的目标
    const t = ctx.target ? ctx.game.cardInstance(ctx.target.instanceId) : null;
    if (!t) return;
    const owner = ctx.game.ownerOf(t); if (!owner) return;
    owner.soldiers = owner.soldiers.filter(x => x !== t);
    owner.hand.push(t.instanceId); owner.handOrder.push(t.instanceId);
    t.keywords = []; t.holyShield=0; t.resist=0; t.reborn=false; t.taunt=false;
  },
  thisTurnDrawOnEnemyDeath(ctx, e) {
    ctx.player.drawOnEnemyDeathThisTurn = true;
  },
  swapDeckTopTwo(ctx, e) {
    const n = ctx.game.deck.length;
    if (n >= 2) { const a = ctx.game.deck[n-1]; ctx.game.deck[n-1] = ctx.game.deck[n-2]; ctx.game.deck[n-2] = a; }
  },
  doubleSelfAttack(ctx, e) {
    const s = ctx.game.cardInstance(ctx.source?.instanceId);
    if (s) { s.attack = (s.attack||0) * 2; s.baseAttack = (s.baseAttack||0) * 2; }
  },
  setAttackerHpToThis(ctx, e) {
    const src = ctx.game.cardInstance(ctx.source?.instanceId);
    const attacker = ctx.game.cardInstance(ctx.target?.instanceId) || ctx.game.cardInstance(ctx.target?.attackerId);
    if (src && attacker) attacker.hp = src.hp;
  },
  playerDispelTurns(ctx, e) {
    ctx.player.heroDispelTurns = e.turns || 3;
  },
  summonCursedSpider(ctx, e) {
    // 蛛连九族：多人局需指定对手
    if (!ctx.opponentId) {
      const foes=ctx.game.players.filter(p=>p.id!==ctx.player.id&&p.alive);
      if(foes.length>1){ ctx.game.queueChoice({playerId:ctx.player.id,kind:'opponentPick',cardName:'蛛连九族',
        options:foes.map(p=>({label:p.name,opponentId:p.id})),effects:[{kind:'summonCursedSpider'}]}); return {paused:true}; }
    }
    const o = ctx.game.players.find(p => p.id === (ctx.opponentId || (p.id !== ctx.player.id && p.alive ? p.id : null)));
    if (!o) return;
    const s = ctx.game.makeInstance('v_cursed_spider');
    s.hp = s.maxHp = 1; s.attack = s.baseAttack = 1;
    s.cursedSpider = true;
    ctx.game._index.set(s.instanceId, s);
    ctx.game.enterBattle(o, s, 'summoned');
  },
  destroyAdjacentFriendly(ctx, e) {
    const owner=ctx.game.ownerOf(ctx.source);if(!owner)return;
    const idx=owner.soldiers.indexOf(ctx.source);
    for(const s of [owner.soldiers[idx-1],owner.soldiers[idx+1]].filter(Boolean))ctx.game.destroyUnit(s);
  },
  pacemakerDeathrattle(ctx, e) {
    if (ctx.player.crystal >= 10) {
      ctx.player.crystal -= 10;
      ctx.player.hp = ctx.game.initialHp;
      ctx.player.crystalDouble = true;
      ctx.player.crystalBoxDouble = true;
      ctx.player.pacemakerSelfDestructNextTurn = true;
    }
  },
  attackRandomEnemy(ctx, e) {
    const src = ctx.game.cardInstance(ctx.source?.instanceId);
    if (!src) return;
    ctx.player.fateRewritePermanent = true;
    const foes = ctx.game.players.filter(p => p.alive&&p.id !== ctx.player.id).flatMap(p => [p,...p.soldiers.filter(s=>!s.stealth&&!s.dormant)]);
    if (foes.length) {
      const t = foes[Math.floor(ctx.game.rng()*foes.length)];
      ctx.game.dealDamage({ amount:src.attack||0, source:{type:'hero',playerId:ctx.player.id}, target:toTarget(t), tags:{} });
      src.durability -= 1;
      if(src.durability<=0){ctx.game.stripFromZones(src);ctx.game.discardCard(src);}
    }
  },
  sweepDamage(ctx, e) {
    // 对目标及其左右 N 个敌方士兵造成伤害
    if (!ctx.target) return;
    const t = ctx.game.cardInstance(ctx.target.instanceId); if (!t) return;
    const owner = ctx.game.ownerOf(t); if (!owner) return;
    const idx = owner.soldiers.findIndex(s => s.instanceId === t.instanceId);
    for (let d = -e.radius; d <= e.radius; d++) {
      const s = owner.soldiers[idx+d];
      if (s) ctx.game.dealDamage({ amount:e.amount||1, source:{type:'spell',playerId:ctx.player.id}, target:{type:'unit',instanceId:s.instanceId}, tags:{}, fromSpell:true });
    }
  },
  drawAllPlayers(ctx, e) {
    for (const pl of ctx.game.players) if (pl.alive) ctx.game.draw(pl, e.amount||1);
  },
  returnPlayedSoldiersToHand(ctx, e) {
    for (const pl of ctx.game.players) {
      for (const s of [...pl.soldiers]) {
        if (s.entrySource !== 'placed') continue;
        pl.soldiers = pl.soldiers.filter(x => x !== s);
        pl.hand.push(s.instanceId); pl.handOrder.push(s.instanceId);
      }
    }
  },
  handLockBothPlayers(ctx, e) {
    for (const pl of ctx.game.players) pl.handLock = true;
  },
  copyOtherPlayerDraw(ctx, e) {
    // 隔墙有眼：其他玩家下次摸牌时，你摸等量
    ctx.player.copyNextOtherDraw = true;
  },
  drawTwoOnNextSoldier(ctx, e) {
    ctx.player.drawTwoOnNextSoldier = true;
  },
  // —— 补齐缺失 handler（卡表实际使用的 kind）——
  mirrorSpell(ctx, e) {
    // 镜中故我：重放上一张法术的完整效果列表
    const eff = ctx.player.lastSpellEffect;
    if (eff?.length) applyEffects(ctx.game, ctx.player, eff, { target: ctx.target, isSpell: true, bonus: ctx.bonus });
  },
  summonToken(ctx, e) {
    const { game, player } = ctx;
    for (let k = 0; k < (e.count || 1); k++) {
      const t = game.makeInstance(e.tokenId);
      game._index.set(t.instanceId, t);
      game.enterBattle(player, t, 'summoned');
    }
  },
  drawThenDiscard(ctx, e) {
    const { game, player } = ctx;
    game.draw(player, (e.draw || 0) + (ctx.bonus || 0));
    for (let k = 0; k < (e.discard || 0) && player.hand.length; k++) {
      const id = player.hand.shift();
      player.handOrder = player.handOrder.filter(x => x !== id);
      game.discardCard(game.cardInstance(id));
    }
  },
  enemySkillCostUp(ctx, e) {
    for (const pl of ctx.game.players) {
      if (pl.id === ctx.player.id) continue;
      pl.skillCostUp = (pl.skillCostUp || 0) + (e.amount || 1);
      pl.skillCostUpTurns = e.turns || 1;
    }
  },
  shuffleDeck(ctx, e) {
    // 牌库是公用的：洗牌作用于公共牌库
    ctx.game.deck = ctx.game.shuffle(ctx.game.deck);
  },
  reviveByCost(ctx, e) {
    const { game, player } = ctx;
    for (const cost of (e.costs || [])) {
      const idx = game.discard.findIndex(c => game.getDef(c).type === 'soldier' && ((c.costOverride ?? game.getDef(c).cost) || 0) === cost);
      if (idx < 0) continue;
      const [card] = game.discard.splice(idx, 1);
      const t = game.makeInstance(card.defId);
      game._index.set(t.instanceId, t);
      game.enterBattle(player, t, 'summoned');
    }
  },
  buffWeapon(ctx, e) {
    const w = ctx.player.equipment.weapon;
    if (w) w.attack = (w.attack || 0) + (e.amount || 0);
  },
  sumOrionAgents(ctx, e) {
    const { game, player } = ctx;
    for (let k = 0; k < (e.count || 1); k++) {
      const t = game.makeInstance('v_b33_7');
      game._index.set(t.instanceId, t);
      game.enterBattle(player, t, 'summoned');
    }
  },
  reshuffleHandCostDown(ctx, e) {
    const { game, player } = ctx;
    for (const id of player.hand) {
      const c = game.cardInstance(id);
      if (!c) continue;
      c.costOverride = Math.max(0, (game.getDef(c).cost || 0) - (e.amount || 0));
      game.deck.push(c);
      game._index.set(c.instanceId, c);
    }
    player.hand = [];
    player.handOrder = [];
    for (const c of game.deck) c.costOverride = Math.max(0, (game.getDef(c).cost || 0) - (e.amount || 0));
    game.deck = game.shuffle(game.deck);
  },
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
// 选择型效果返回 { paused:true } 时立刻停止；剩余效果写入
// pendingChoice.continuation，resolveChoice 选完后从下一项继续。
export function applyEffects(game, player, effects, opts={}){
  opts={...opts,target:toTarget(opts.target)};
  const list = Array.isArray(effects) ? effects : (effects ? [effects] : []);
  for(let i=0;i<list.length;i++){
    const e=list[i];
    const kind=e.kind==='removeDeckTop' ? null : game.normalizeTargetKind(e.target, opts.source ? game.getDef(opts.source).text : '');
    if (kind) {
      const targets=game.validTargets(player,kind).filter(t=>{
        const s=game.cardInstance(t.instanceId);
        if(opts.isSpell && s?.dispelMagic)return false;
        if(e.onlyTaunt&&!s?.taunt)return false;
        if(e.onlyWounded&&(!s||s.hp>=s.maxHp))return false;
        return true;
      });
      const valid=targets.some(t=>t.type===opts.target?.type && (t.type==='unit'?t.instanceId===opts.target.instanceId:t.playerId===opts.target.playerId));
      if(!valid){
        if(!targets.length)continue;
        game.choice={playerId:player.id,kind:'target',targets,
          cardName:opts.source?game.getDef(opts.source).name:'选择效果目标',
          pendingOption:{effects:list.slice(i),source:opts.source||null,isSpell:!!opts.isSpell,bonus:opts.bonus||0}};
        return {paused:true};
      }
    }
    const handler=EFFECT_HANDLERS[e.kind];
    let result;
    if (handler) {
      result=handler({game,player,source:opts.source||null,target:opts.target||null,
        isSpell:!!opts.isSpell,bonus:opts.bonus||0,choice:opts.choice,damage:opts.damage,opponentId:opts.opponentId},e);
    } else if (typeof game.resolveEffect === 'function') {
      // 旧 kind 没有新 handler 时走引擎旧 switch；它不是占位实现。
      // 已选分支通过 opts.choice 明确传入，避免旧路径再次当作未选择。
      const beforePending = game.pendingChoices?.length || 0;
      game.resolveEffect(player, e, opts.target || null, opts.choice, opts.bonus || 0, !!opts.isSpell);
      result = (game.pendingChoices?.length || 0) > beforePending ? { paused: true } : undefined;
    } else {
      result=EFFECT_HANDLERS._todo({game,player,source:opts.source||null,target:opts.target||null,isSpell:!!opts.isSpell,bonus:opts.bonus||0,choice:opts.choice},e);
    }
    if(result?.paused){
      const pending=game.pendingChoices?.findLast(c=>c.playerId===player.id && !c.continuation);
      if(pending){
        pending.continuation={
          playerId: player.id,
          effects: list.slice(i+1),
          source: opts.source || null,
          target: opts.target || null,
          isSpell: !!opts.isSpell,
          bonus: opts.bonus || 0,
        };
      }
      return { paused:true };
    }
  }
  return { paused:false };
}
