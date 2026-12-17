// 终末传说 V — 规则引擎（按《终末V-词条手册》实现）
// 伤害链：绝对免疫 → 免疫 → 圣盾 → 抗性 → 护盾 → 血量
// 真伤：被免疫/圣盾挡（若目标有），绕过抗性与护盾
// 词条实现以 cards_v.json 的 keywords + text 为数据源

import { createRng, shuffle } from './rng.js';
import { applyEffects, EFFECT_HANDLERS } from './effects.js';
import { CARD_DEFS } from './card_defs.js';
import cardsData from './cards_v.json' with { type: 'json' };

const CARD_BY_ID = Object.fromEntries(cardsData.cards.map(c => {
  const exact = CARD_DEFS[c.id];
  return [c.id, exact ? { ...c, triggers:{}, effect:undefined, skill:undefined, ...exact } : c];
}));
// 隐藏奥秘的占位卡（敌方视图使用，不在卡表中）
CARD_BY_ID['secret_hidden'] = {
  id: 'secret_hidden', name: '未知奥秘', type: 'unknown', cost: 0,
  text: '敌方无法查看这张奥秘的具体内容。',
};
export function getCardDef(id) { return CARD_BY_ID[id] || {}; }
export const ALL_CARDS = cardsData.cards;

let nextInstanceId = 1;
export function makeInstance(defId) {
  const d = CARD_BY_ID[defId] || {};
  return {
    instanceId: `c${nextInstanceId++}`,
    defId,
    hp: d.hp ?? null,
    maxHp: d.hp ?? null,
    attack: d.attack ?? null,
    baseAttack: d.attack ?? null,
    armor: 0,               // 护盾（按量）
    holyShield: 0,          // 圣盾层数（按次）
    resist: 0,              // 抗性 N（折映，持续）
    immune: false,          // 免疫（挡真伤，秒杀/绝对真伤/移出穿透）
    absoluteImmune: false,  // 绝对免疫（除移出外全挡）
    dispelMagic: false,     // 扰魔（法术伤害+非伤害无效，无法被法术选中）
    stealth: false,         // 潜行（无法被单体选中，法术不能解除）
    taunt: false,           // 嘲讽
    durability: d.durability ?? null,
    // 状态
    frozen: 0, dormant: 0,
    undyingTurns: 0,        // 不屈N：0血留场N回合
    reborn: false,          // 复生
    immortalPending: false, // 悖论：你死亡则你胜利
    poisonUsed: false,
    secretRevealed: false,
    attackUsedThisTurn: false,
    extraActions: 0,        // 连击：额外行动次数
    windfuryHits: 0,        // 风怒剩余次数（本次行动内）
    canAttackTurn: null,
    entrySource: null,
    slot: d.slot || null,
    skillUsedRound: -1,     // 技能频率
    resonanceUses: 0,       // 回响计数
    echoed: false,          // 回响标记（本次使用次数）
    infection: 0,           // 焚烧层数
    echoes: [],             // 回溯快照
    enchantment: 0,         // 注能储备（玩家）
    keywords: [...(d.keywords || [])],
  };
}

function def(inst) { return CARD_BY_ID[inst.defId] || {}; }
function hasKw(inst, kw) { return (inst?.keywords || []).includes(kw); }

export const DEFAULT_CONFIG = {
  initialHp: 30,
  maxSoldiers: 10,
  maxBuildings: 3,
  handLimit: 20,
  reshuffleThreshold: 100, // 用户指定：针对 380 张牌的阈值，保留
  deckCopies: 1,           // 382 张卡各 1 张（牌库公用，无归属）
  blockWindowMs: 10_000,
  turnSeconds: 90,
};

export class GameV {
  constructor({ config = {}, seed = Date.now(), players = [] } = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.initialHp = this.config.initialHp;
    this.rng = createRng(seed);
    this.players = players.map((p, i) => ({
      id: p.id, name: p.name || `玩家${i + 1}`,
      hp: this.initialHp, alive: true, connected: true,
      crystalBox: 10, crystalQuota: 0, crystal: 0,
      appliedBonus: 0,
      enchantment: 0,        // 注能储备（下一张法术+N，触发即清空）
      overloadNext: 0,       // 下回合结晶减少N
      seatIndex: i,
      hand: [], handOrder: [],
      soldiers: [], buildings: [], equipment: {},
      noDrawFlag: false, spectator: false,
      deathChoice: null,
      victoryConfirmed: false,
      turnsStarted: 0,
      // 成就/对局摘要统计（不影响玩法）
      stat: { damageDealt:0, damageTaken:0, cardsPlayed:0, summons:0, resonanceUses:{}, maxCrystal:0, maxCrystalBox:0, playsThisTurn:0 },
    }));
    const pool = [];
    for (let i = 0; i < this.config.deckCopies; i++)
      for (const c of ALL_CARDS) if (c.type !== 'token' && c.cost >= 0) pool.push(makeInstance(c.id));
    this.deck = shuffle(pool, this.rng); // 末端为顶
    this.discard = [];
    this.removed = [];
    this._index = new Map();
    for (const c of this.deck) this._index.set(c.instanceId, c);
    this.current = 0;
    this.round = 1;
    this.turnCount = 0;
    this.pending = null;     // 格挡响应
    this.choice = null;      // 出牌选择
    this.pendingChoices = []; // 选择型效果的待决队列（探底/抉择/发现）
    this.events = [];
    this.allEvents = [];   // 全程事件流（不被 beginEvents 清空，供对局摘要/成就上报）
    this.log = [];
    this.over = false;
    this.winner = null;
  }

  pushLog(t) { this.log.push({ t: Date.now(), text: t }); if (this.log.length > 300) this.log.shift(); }
  pushEvent(type, data = {}) {
    const ev = { type, ...data };
    this.events.push(ev);
    this.allEvents.push(ev);
    // 成就统计（不影响玩法）
    if (type === 'resonance' && data.playerId) {
      const pl = this.players.find(x => x.id === data.playerId);
      if (pl && data.defId) pl.stat.resonanceUses[data.defId] = (pl.stat.resonanceUses[data.defId] || 0) + 1;
    }
    if (type === 'deploy' && data.playerId) {
      const pl = this.players.find(x => x.id === data.playerId);
      if (pl) pl.stat.summons += 1;
    }
    if (this.onEvent) this.onEvent(type, data);
  }
  beginEvents() { this.events = []; }
  get currentPlayer() { return this.players[this.current]; }
  cardInstance(id) { return this._index.get(id) || null; }
  // 供 effects.js 使用
  makeInstance(id) { return makeInstance(id); }
  getDef(i) { return def(i); }
  shuffle(a) { return shuffle(a, this.rng); }
  battlefield(p) { return [...p.soldiers, ...p.buildings, ...Object.values(p.equipment).filter(Boolean)]; }
  enemyTurnLifeLoss(p) {
    const amount=this.players.filter(o=>o.alive&&o.id!==p.id).reduce((n,o)=>n+o.soldiers.reduce((m,s)=>m+(s.enemyTurnLifeLoss||0),0),0);
    if(amount)for(const s of p.soldiers){s.hp-=amount;this.pushEvent('damage',{target:'unit',instanceId:s.instanceId,amount});}
    this.checkDeaths();
  }

  // 选择型效果的唯一入口：进入队列后停止当前结算，后续由 resolveChoice 续演。
  queueChoice(choice) {
    if (!choice?.playerId || !choice?.kind) return false;
    this.pendingChoices.push(choice);
    this.pushEvent('choiceRequested', {
      playerId: choice.playerId,
      kind: choice.kind,
      cardName: choice.cardName || choice.label || '',
    });
    return true;
  }

  currentPendingChoice(playerId) {
    return this.pendingChoices.find(c => c.playerId === playerId) || null;
  }

  // 客户端回传选择后继续效果链。choiceIndex 是选项或候选牌索引。
  resolveChoice(playerId, choiceIndex) {
    if (this.over) return { ok: false, error: '对局已结束' };
    const idx = this.pendingChoices.findIndex(c => c.playerId === playerId);
    if (idx < 0) return { ok: false, error: '没有待决选择' };
    const choice = this.pendingChoices[idx];
    const numericIndex = Number(choiceIndex);
    if (!Number.isInteger(numericIndex) || numericIndex < 0) return { ok: false, error: '选择无效' };
    const player = this.players.find(p => p.id === playerId);
    if (!player?.alive) return { ok: false, error: '玩家已出局' };
    if(choice.kind==='deckReorder'){
      const order=choice.options?.[numericIndex]?.order;
      if(!order||!order.every(id=>this.deck.slice(-order.length).some(c=>c.instanceId===id)))return {ok:false,error:'牌库顶已变化'};
      this.deck.splice(-order.length,order.length,...order.map(id=>this.cardInstance(id)).reverse());
      this.pendingChoices.splice(idx,1);return {ok:true};
    }
    if(choice.kind==='swapPick'){
      const c=this.cardInstance(choice.cards?.[numericIndex]);
      if(!c||!player.hand.includes(c.instanceId))return {ok:false,error:'手牌目标已失效'};
      const foes=this.players.filter(pp=>pp.id!==player.id&&pp.alive);
      const enemySoldiers=foes.flatMap(pp=>pp.soldiers.map(s=>({inst:s,owner:pp.id})));
      if(!enemySoldiers.length)return {ok:false,error:'没有敌方士兵可交换'};
      this.pendingChoices.splice(idx,1);
      this.pendingChoices.push({playerId,kind:'swapPick2',cardName:'等价代换',handId:c.instanceId,
        options:enemySoldiers.map(x=>({label:`${x.inst.name||def(x.inst).name}（${this.players.find(p=>p.id===x.owner).name}）`,instanceId:x.inst.instanceId})),
        continuation:choice.continuation});
      return {ok:true};
    }
    if(choice.kind==='swapPick2'){
      const id=choice.options?.[numericIndex]?.instanceId;
      const eInst=this.cardInstance(id);
      if(!eInst)return {ok:false,error:'敌方目标已失效'};
      const owner=this.ownerOf(eInst);
      if(!owner||owner.id===player.id)return {ok:false,error:'敌方目标已失效'};
      const hId=choice.handId, hInst=this.cardInstance(hId);
      if(!hInst||!player.hand.includes(hId))return {ok:false,error:'手牌目标已失效'};
      // 交换：我方手牌士兵 ↔ 敌方场上士兵
      owner.soldiers=owner.soldiers.filter(s=>s!==eInst);
      player.hand=player.hand.filter(x=>x!==hId);
      player.handOrder=player.handOrder.filter(x=>x!==hId);
      player.hand.push(eInst.instanceId);player.handOrder.push(eInst.instanceId);
      this.enterBattle(player,hInst,'placed');
      this.pendingChoices.splice(idx,1);
      this.pushEvent('swap',{a:hId,b:id});
      if(choice.continuation)this.continuePending(choice.continuation,{choice:numericIndex});
      this.checkDeaths();
      return {ok:true};
    }
    if(choice.kind==='opponentPick'){
      const o=choice.options?.[numericIndex]?.opponentId;
      const target=this.players.find(pp=>pp.id===o&&pp.alive);
      if(!target)return {ok:false,error:'对手已不在场'};
      this.pendingChoices.splice(idx,1);
      applyEffects(this,player,choice.effects||[],{opponentId:o});
      if(choice.continuation)this.continuePending(choice.continuation,{choice:numericIndex});
      this.checkDeaths();
      return {ok:true};
    }
    if(choice.kind==='handTarget'){
      const id=choice.cards?.[numericIndex],c=this.cardInstance(id);
      if(!c||!player.hand.includes(id)||def(c).type!=='soldier')return {ok:false,error:'手牌目标已失效'};
      c.grantedBattlecry={effects:[{kind:'damage',amount:choice.damage,target:'enemy_unit_or_hero'},{kind:'draw',amount:choice.draw}],expiresTurn:this.turnCount};
      this.pendingChoices.splice(idx,1);
      if(choice.continuation)this.continuePending(choice.continuation);
      return {ok:true};
    }
    if(choice.kind==='armorDiscard'){
      if(numericIndex===0){this.pendingChoices.splice(idx,1);if(choice.continuation)this.continuePending(choice.continuation);return {ok:true};}
      const id=choice.options?.[numericIndex]?.cardId;
      if(!id||!player.hand.includes(id))return {ok:false,error:'弃牌选项已失效'};
      player.hand=player.hand.filter(x=>x!==id);player.handOrder=player.handOrder.filter(x=>x!==id);this.discardCard(this.cardInstance(id));
      applyEffects(this,player,[{kind:'gainArmor',amount:3}],{});
      choice.options=choice.options.filter(o=>o.cardId!==id);
      return {ok:true};
    }

    if (choice.kind === 'bottomPick') {
      const pickedId = choice.cards?.[numericIndex];
      if (!pickedId) return { ok: false, error: '没有这张候选牌' };
      const pickedAt = this.deck.findIndex(c => c.instanceId === pickedId);
      if (pickedAt < 0) return { ok: false, error: '候选牌已不在牌库底部' };
      const [picked] = this.deck.splice(pickedAt, 1);
      player.hand.push(picked.instanceId);
      player.handOrder.push(picked.instanceId);
      this.pendingChoices.splice(idx, 1);
      this.pushEvent('choiceResolved', { playerId, kind: choice.kind, index: numericIndex, card: pickedId });
      // 探底后通常没有后续效果；若有 continuation，继续执行。
      if (choice.continuation) this.continuePending(choice.continuation, { choice: numericIndex });
      this.checkDeaths();
      return { ok: true };
    }

    if (choice.kind === 'handPick') {
      const pickedId = choice.cards?.[numericIndex];
      if (!pickedId) return { ok: false, error: '没有这张候选牌' };
      const owner = this.players.find(pp => pp.hand.includes(pickedId));
      if (!owner) return { ok: false, error: '该牌已不在手牌中' };
      owner.hand = owner.hand.filter(id => id !== pickedId);
      owner.handOrder = owner.handOrder.filter(id => id !== pickedId);
      const card = this.cardInstance(pickedId);
      this.removeCard(card); this.stripFromZones(card);
      this.pendingChoices.splice(idx, 1);
      this.pushEvent('choiceResolved', { playerId, kind: choice.kind, index: numericIndex, card: pickedId });
      this.pushEvent('remove', { instanceId: pickedId });
      if (choice.continuation) this.continuePending(choice.continuation, { choice: numericIndex });
      this.checkDeaths();
      return { ok: true };
    }

    if (choice.kind === 'opponentDiscardPick') {
      const owner = this.players.find(pp => pp.id === choice.opponentId) || this.players.find(pp => pp.id !== playerId && pp.alive);
      if (owner && owner.hand.length) {
        const ri = Math.floor(this.rng() * owner.hand.length);
        const id = owner.hand.splice(ri, 1)[0];
        owner.handOrder = owner.handOrder.filter(x => x !== id);
        this.discardCard(this.cardInstance(id));
        this.pushEvent('discard', { playerId: owner.id, card: id });
      }
      this.pendingChoices.splice(idx, 1);
      this.pushEvent('choiceResolved', { playerId, kind: choice.kind, index: numericIndex });
      if (choice.continuation) this.continuePending(choice.continuation, { choice: numericIndex });
      this.checkDeaths();
      return { ok: true };
    }

    if (choice.kind === 'option') {
      const option = choice.options?.[numericIndex];
      if (!option) return { ok: false, error: '没有这个抉择选项' };
      this.pendingChoices.splice(idx, 1);
      this.pushEvent('choiceResolved', { playerId, kind: choice.kind, index: numericIndex, label: option.label || '' });
      const source = choice.sourceInstanceId ? this.cardInstance(choice.sourceInstanceId) : null;
      // 「先选选项 → 再选目标」：分支效果需要目标但还没有目标时，先挂起等玩家点目标
      if (!choice.target) {
        const tk = this.effectsTargetKind(option.effects || [], (source ? def(source).text : '') || '');
        if (tk) {
          const targets = this.validTargets(player, tk);
          if (targets.length) {
            this.choice = { playerId, kind:'target', cardName: choice.cardName || '', targets,
              pendingOption: { effects: option.effects || [], source, isSpell: !!choice.isSpell, bonus: choice.bonus || 0, rest: choice.continuation || null, choice: numericIndex } };
            return { ok:true };
          }
        }
      }
      // 先执行选中的分支；分支若再次暂停，它会把自身后续和原续演合并。
      const branchResult = this.continuePending({ playerId, effects: option.effects || [], source, target: choice.target || null, isSpell: !!choice.isSpell, bonus: choice.bonus || 0 }, { choice: numericIndex });
      if (branchResult?.paused && choice.continuation) {
        const nested = this.pendingChoices.find(c => c.playerId === playerId);
        if (nested) {
          const existing = nested.continuation?.effects || [];
          nested.continuation = {
            ...(nested.continuation || {}),
            playerId,
            effects: [...existing, ...(choice.continuation.effects || ([]))],
          };
        }
      } else if (choice.continuation) {
        this.continuePending(choice.continuation, { choice: numericIndex });
      }
      this.checkDeaths();
      return { ok: true };
    }

    return { ok: false, error: '未知选择类型' };
  }

  // 执行一段被选择暂停的效果；执行中遇到新的选择会再次入队并停止。
  continuePending(continuation, opts = {}) {
    if (!continuation) return;
    const player = continuation.player || this.players.find(p => p.id === continuation.playerId) || this.players.find(p => p.id === opts.playerId);
    if (!player) return;
    const effects = continuation.effects || continuation.effect || [];
    const list = Array.isArray(effects) ? effects : [effects];
    const previousResolved = player.__choiceResolved;
    if (opts.choice !== undefined && opts.choice !== null) player.__choiceResolved = true;
    try {
      if (Array.isArray(effects)) {
        return applyEffects(this, player, list, {
          source: continuation.source || null,
          target: continuation.target || null,
          isSpell: !!continuation.isSpell,
          bonus: continuation.bonus || 0,
          choice: opts.choice,
        });
      }
      this.resolveEffect(player, list[0], continuation.target || null, opts.choice, continuation.bonus || 0, !!continuation.isSpell);
      return { paused: this.pendingChoices.some(c => c.playerId === player.id) };
    } finally {
      player.__choiceResolved = previousResolved;
    }
  }

  // 通用触发：按卡定义的 triggers 表执行
  trigger(triggerName, inst, opts = {}) {
    if (inst.silenced) return;
    const d = def(inst);
    const list = d.triggers?.[triggerName];
    if (!list || !list.length) return;
    const p = this.ownerOf(inst) || opts.player;
    if (!p) return;
    // 回响：第N次触发执行N次
    let times = hasKw(inst,'回响') ? (inst.resonanceUses + 1) : 1;
    if (hasKw(inst,'回响') && p.soldiers.some(s=>s.echoDouble)) times *= 2;
    if (hasKw(inst,'回响')) {
      inst.resonanceUses += 1;
      this.pushEvent('resonance', { playerId: p.id, defId: def(inst).id, instanceId: inst.instanceId, uses: inst.resonanceUses });
    }
    let n = times;
    if (p.battlecryDouble && triggerName === 'battlecry') { n *= 2; p.battlecryDouble = false; }
    if (triggerName === 'battlecry' && p.soldiers.some(s => s.battlecryDouble)) n *= 2;
    for (let k = 0; k < n; k++) {
      const effs = list.filter((e, i) => !e.once || !(inst._onceUsed && inst._onceUsed[triggerName + ':' + i]));
      list.forEach((e, i) => { if (e.once) { inst._onceUsed = inst._onceUsed || {}; inst._onceUsed[triggerName + ':' + i] = true; } });
      applyEffects(this, p, effs, { ...opts, source: inst });
    }
    // 触发效果可能再次造成伤害，触发结束后统一处理死亡（重入时由标志跳过）
    this.checkDeaths();
  }

  // ── 奥秘：挂起 → 条件满足时触发 → 揭示 ─────────────────────
  revealSecret(s, owner, target, reason = null) {
    if (s.secretRevealed) return;
    s.secretRevealed = true;
    const pl = owner || this.ownerOf(s);
    this.pushEvent('secretReveal', { instanceId: s.instanceId, defId: s.defId, name: def(s).name,
      playerId: pl?.id || null, reason, countered: reason === 'enemySpell' && s.defId === 'v_magic_counter' });
    this.trigger('secret', s, target ? { target } : {});
    if (pl) {
      pl.soldiers = pl.soldiers.filter(x => x !== s);
      pl.buildings = pl.buildings.filter(x => x !== s);
      for (const k of Object.keys(pl.equipment)) if (pl.equipment[k] === s) delete pl.equipment[k];
    }
    this.discardCard(s);
    this.checkDeaths();
  }

  // 在关键时机检查所有未揭示奥秘是否满足条件；event 为事件名
  checkSecrets(event, data = {}) {
    let countered = false;
    for (const pl of this.players) {
      if (!pl.alive) continue;
      const zone = [...pl.soldiers, ...pl.buildings, ...Object.values(pl.equipment).filter(Boolean)];
      for (const s of zone) {
        if (s.secretRevealed || !hasKw(s, '奥秘') || !def(s).passive?.secret) continue;
        const id = s.defId;
        let fire = false, target = null;
        if (id === 'v_vengeance') {
          fire = event === 'beforeAttack' && !!data.attackerOwnerId && data.attackerOwnerId !== pl.id;
          if (fire && data.attackerId) target = { type:'unit', instanceId: data.attackerId };
        } else if (id === 'v_b36_4') {
          // 他者戒律：下一个敌方士兵进行攻击前，将其移出对战
          fire = event === 'beforeAttack' && !!data.attackerOwnerId && data.attackerOwnerId !== pl.id;
          if (fire && data.attackerId) target = { type:'unit', instanceId: data.attackerId };
        } else if (id === 'v_ninja') {
          if (event === 'beforeAttack' && data.attackerId === s.instanceId) {
            s.secretRevealed = true;
            this.pushEvent('secretReveal', { instanceId: s.instanceId, defId: s.defId, name: def(s).name });
          }
          continue;
        } else if (id === 'v_evasion_device') {
          fire = false; // 由 dealDamage 的护盾吸收处揭示
        } else if (id === 'v_counter_firebomb') {
          fire = event === 'turnEnd' && data.playerId === pl.id && !pl.tookDamageThisTurn;
        } else if (id === 'v_walls_have_eyes') {
          fire = event === 'otherDraw' && data.playerId !== pl.id;
        } else if (id === 'v_frost_ward') {
          fire = event === 'heroDamage' && data.playerId === pl.id;
        } else if (id === 'v_magic_counter') {
          fire = event === 'enemySpell' && data.playerId !== pl.id;
        } else if (id === 'v_nuke') {
          fire = (event === 'heroAttacked' && data.playerId === pl.id) || (event === 'turnStart' && this.round - (s.secretArmedRound || 0) >= 3);
        } else if (id === 'v_war_drum') {
          fire = event === 'enemySpell' && data.playerId !== pl.id;
        } else if (id === 'v_b21_3') {
          fire = event === 'turnStart' && this.round > (s.secretArmedRound || 0);
        } else if (id === 'v_b26_4') {
          fire = event === 'summon' && data.playerId !== pl.id;
          if (fire && data.instanceId) target = { type:'unit', instanceId: data.instanceId };
        } else if (id === 'v_b31_6') {
          fire = event === 'enemySpell' && data.playerId === pl.id && !!data.isFire;
        } else if (id === 'v_b32_4') {
          const summoner=this.players.find(p=>p.id===data.playerId);
          fire = event === 'summon' && data.playerId !== pl.id && summoner?.soldiers.length >= 4;
          if(fire)target={type:'unit',instanceId:data.instanceId};
        } else if (id === 'v_b32_10') {
          fire = event === 'turnStart' && this.round - (s.secretArmedRound || 0) >= 3;
        } else if (id === 'v_b33_6') {
          fire = event === 'turnEnd' && data.playerId === pl.id;
        } else if (id === 'v_b37_5') {
          fire = event === 'turnEnd' && data.playerId !== pl.id;
        }
        if (!fire) continue;
        if (id === 'v_magic_counter') countered = true;
        this.revealSecret(s, pl, target, event);
      }
    }
    if (countered) data.countered = true;
    return data;
  }

  // ---------- 魔能（结晶）按轮次 ----------
  seatBonus(p) { return Math.min(p.seatIndex, 3); }
  refill(p, round) {
    const target = p.crystalBox - 10;
    if (p.appliedBonus < target) p.appliedBonus += 1;
    else if (p.appliedBonus > target) p.appliedBonus -= 1;
    const base = Math.min(3 + (round - 1), 10);
    let q = round === 1 ? Math.min(3 + this.seatBonus(p), p.crystalBox)
                        : base + p.appliedBonus;
    q = Math.max(0, q - p.overloadNext); // 过载只影响下回合
    p.overloadNext = 0;
    // 心脏起搏器：终末结晶获得/消耗翻倍（载荷不翻倍）
    if (p.crystalDouble) q *= 2;
    p.crystalQuota = Math.min(q, p.crystalBox);
    p.crystal = p.crystalQuota;
    p.stat.maxCrystal = Math.max(p.stat.maxCrystal, p.crystal);
    p.stat.maxCrystalBox = Math.max(p.stat.maxCrystalBox, p.crystalBox);
  }
  // 载荷变化后立即检查结晶
  changeCrystalBox(p, delta) {
    p.crystalBox = Math.max(1, p.crystalBox + delta);
    p.stat.maxCrystalBox = Math.max(p.stat.maxCrystalBox, p.crystalBox);
    if (p.crystal > p.crystalBox) p.crystal = p.crystalBox;
  }

  draw(p, n = 1, filter = null) {
    const cards = [];
    for (let i = 0; i < n; i++) {
      if (p.noDrawFlag || p.noDrawForever || p.soldiers.some(s => s.noDraw) || !this.deck.length) break;
      const idx = filter ? this.deck.findLastIndex(filter) : this.deck.length - 1;
      if (idx < 0) break;
      const [c] = this.deck.splice(idx, 1);
      p.hand.push(c.instanceId); p.handOrder.push(c.instanceId);
      cards.push(c.instanceId);
    }
    if (cards.length) {
      this.pushEvent('draw', { playerId: p.id, cards }); this.checkSecrets('otherDraw', { playerId: p.id, amount: cards.length });
      this.echoOneInDrawDiscard(p);
    }
    // 隔墙有眼：其他玩家摸牌时，你摸等量
    for (const other of this.players) {
      if (other.id === p.id) continue;
      if (other.copyNextOtherDraw && cards.length) {
        other.copyNextOtherDraw = false;
        this.draw(other, cards.length);
      }
    }
    return cards.length;
  }

  start() {
    for (const p of this.players) { this.snapshotEchoes(p); this.draw(p, 5); this.refill(p, 1); p.turnsStarted = 1; }
    this.pushLog('对局开始：起手5张，首轮不额外摸牌。');
  }

  // ---------- 牌库洗回 ----------
  checkReshuffle() {
    if (this.deck.length <= this.config.reshuffleThreshold && this.discard.length) {
      this.deck = [...this.deck, ...shuffle(this.discard, this.rng)];
      this.discard = [];
      this.pushEvent('reshuffle', {});
    }
  }

  // ---------- 区域工具 ----------
  discardCard(inst) {
    this.discard.push(inst);
    const owner = inst ? this.ownerOf(inst) : null;
    if (owner) this.echoOneInDrawDiscard(owner);
  }
  // 回响 I：每在你的回合内进行 2 次额外抽牌/弃牌，随机施放 1 个消耗≤6 的法术
  echoOneInDrawDiscard(p) {
    const src = p.soldiers.find(s => s.spellOnExtraDrawDiscard);
    if (!src || this.currentPlayer?.id !== p.id) return;
    p.echoOneCounter = (p.echoOneCounter || 0) + 1;
    if (p.echoOneCounter < 2) return;
    p.echoOneCounter = 0;
    const spells = this.deck.filter(c => { const d = def(c); return d.type === 'spell' && (d.cost ?? 99) <= 6; });
    if (!spells.length) return;
    const card = spells[Math.floor(this.rng() * spells.length)];
    this.deck = this.deck.filter(c => c !== card);
    this._index.set(card.instanceId, card);
    const d = def(card);
    this.pushLog(`${p.name} 的回响 I 随机施放：${d.name}。`);
    const effect = d.effect || this.inferEffect(card);
    this.applyEffectList(p, effect, null, null, 0, true, card);
    this.discardCard(card);
    this.checkDeaths();
  }
  removeCard(inst) {
    inst.removed = true;
    this.removed.push(inst);
    // 被移除时触发（疫病载体等）
    this.trigger('onRemove', inst, {});
  }
  stripFromZones(inst) {
    for (const p of this.players) {
      p.hand = p.hand.filter(id => id !== inst.instanceId);
      p.handOrder = p.handOrder.filter(id => id !== inst.instanceId);
      p.soldiers = p.soldiers.filter(c => c !== inst);
      p.buildings = p.buildings.filter(c => c !== inst);
      for (const k of Object.keys(p.equipment)) if (p.equipment[k] === inst) delete p.equipment[k];
    }
    this.discard = this.discard.filter(c => c !== inst);
  }
  ownerOf(inst) {
    if (!inst) return null;
    for (const p of this.players) {
      if (p.hand.includes(inst.instanceId) || p.soldiers.includes(inst) ||
          p.buildings.includes(inst) || Object.values(p.equipment).includes(inst)) return p;
    }
    return null;
  }

  // ============ 伤害结算（核心） ============
  // 顺序：绝对免疫 → 免疫 → 圣盾 → 抗性 → 护盾 → 血量
  // 真伤：绕过抗性与护盾，但仍被免疫/圣盾/绝对免疫挡
  dealDamage({ amount, source, target, tags = {}, fromSpell = false }) {
    const tInst = target.type === 'unit' ? this.cardInstance(target.instanceId) : null;
    const defendingOwner = this.ownerOf(tInst);
    const tHero = target.type === 'hero' ? this.players.find(p => p.id === target.playerId) : null;
    const srcPlayer = this.players.find(p => p.id === (source.playerId || this.ownerOf(this.cardInstance(source.instanceId))?.id));
    const isTrue = !!tags.trueDamage || !!tags.absoluteTrue;
    const isAbsolute = !!tags.absoluteTrue;

    // 秒杀 / 移出：最高优先级
    if (tags.instantKill) {
      if (tInst) {
        this.instantKill(tInst);
        this.pushEvent('remove', { instanceId: tInst.instanceId });
        this.pushEvent('kill', { sourcePlayerId: srcPlayer?.id || null, victimId: tInst.instanceId, method:'instantKill', overkill:0 });
      }
      return { blocked:false, killed:true };
    }
    if (tags.removeFromGame) {
      if (tInst) {
        this.removeCard(tInst); this.stripFromZones(tInst);
        this.pushEvent('remove', { instanceId: tInst.instanceId });
        this.pushEvent('kill', { sourcePlayerId: srcPlayer?.id || null, victimId: tInst.instanceId, method:'removeFromGame', overkill:0 });
      }
      return { removed:true };
    }

    // 扰魔：法术全部效果无效（含非伤害）
    if (fromSpell && tInst && tInst.dispelMagic) {
      this.pushLog(`${def(tInst).name} 扰魔，免疫法术效果。`);
      return { dispelled:true };
    }
    if (fromSpell && tHero?.heroDispelTurns > 0) return { dispelled:true };
    if(fromSpell && tInst && srcPlayer?.spellsPoison && !srcPlayer.spellPoisonUsedThisCast){
      srcPlayer.spellPoisonUsedThisCast=true;
      if(!tInst.absoluteImmune)this.instantKill(tInst);
      return {poisoned:!tInst.absoluteImmune};
    }
    // 绝对免疫（除移出外全挡）
    if (tInst?.absoluteImmune) { this.pushLog('绝对免疫：伤害无效。'); return { immune:true }; }
    // 免疫（挡真伤；秒杀/绝对真伤/移出穿透——秒杀已在上面处理）
    if (tInst?.immune && !isAbsolute) { this.pushLog('免疫：伤害无效。'); return { immune:true }; }
    // 不吃这套：绝对真伤（或秒杀/移出）穿透了带免疫的目标
    if (isAbsolute && tInst?.immune) {
      this.pushEvent('immuneBypass', { sourcePlayerId: srcPlayer?.id || null, victimId: tInst.instanceId, method:'absoluteTrue' });
    }
    // 圣盾（按次，可挡真伤；绝对真伤穿透）
    if (!isAbsolute && tInst && tInst.holyShield > 0) {
      tInst.holyShield -= 1;
      this.pushEvent('shieldBreak', { instanceId: tInst.instanceId, amount, sourcePlayerId: srcPlayer?.id || null,
        targetFinalHp: (tInst.hp || 0) - amount });
      this.pushLog('圣盾抵消一次伤害。');
      return { shielded:true };
    }
    // 格挡窗口（只对带格挡词条士兵，且伤害可格挡）
    if (tInst && hasKw(tInst, 'block') && !tags.noBlock && !isAbsolute) {
      this.pending = { type:'block', defenderId: this.ownerOf(tInst)?.id,
        targetId: tInst.instanceId, damage:{ amount, source, target, tags, fromSpell } };
      this.pushEvent('blockWindow', { defenderId: this.ownerOf(tInst)?.id });
      return { pending:true };
    }

    let dmg = amount;
    // 回声公司效能部长：你的所有士兵伤害×2
    if (source.type === 'unit') {
      const srcOwner = this.ownerOf(this.cardInstance(source.instanceId));
      if (srcOwner && srcOwner.soldiers.some(s => s.friendlyDamageDouble)) dmg *= 2;
    }
    // 抗性（折映）：对真伤无效
    if (!isTrue && tInst && tInst.resist > 0) {
      dmg = Math.max(0, dmg - tInst.resist);
    }
    // 护盾（按量）：真伤绕过
    if (!isTrue && tInst && tInst.armor > 0) {
      const a = Math.min(tInst.armor, dmg);
      tInst.armor -= a; dmg -= a;
    }
    // 奥秘：英雄即将受击（寒冰护体）
    if (tHero && dmg > 0) this.checkSecrets('heroDamage', { playerId: tHero.id, amount: dmg });
    // 英雄的护甲（装备）
    if (!isTrue && tHero) {
      const arm = tHero.equipment.armor;
      if (arm) {
        const av = arm.armor || 0;
        const a = Math.min(av, dmg);
        dmg -= a; arm.durability -= 1;
        if (arm.durability <= 0) { delete tHero.equipment.armor; this.discardCard(arm); }
      }
    }
    // 探索安戈洛：当你即将被伤害时，改为从公共牌库"发现"1张牌（每次伤害替代一次）。
    if (tHero && tHero.discoverInsteadOfDamage && dmg > 0) {
      tHero.discoverInsteadOfDamage = false;
      const idx = this.deck.findIndex(() => true);
      if (idx >= 0) {
        const found = this.deck.splice(idx, 1)[0];
        tHero.hand.push(found.instanceId);
        tHero.handOrder.push(found.instanceId);
        this.pushEvent('discoverInsteadOfDamage', { playerId: tHero.id, card: found.instanceId });
        return { discovered: true };
      }
    }
    // 皇家卫队：友方士兵为英雄承担伤害（优先由带 absorbForHero 的士兵承伤）
    if (tHero && dmg > 0) {
      const guard = tHero.soldiers.find(s => s.absorbForHero && s.hp > 0);
      if (guard) {
        const taken = Math.min(dmg, Math.max(0, guard.hp));
        guard.hp -= dmg;
        this.pushEvent('absorbForHero', { instanceId: guard.instanceId, amount: dmg });
        this.checkDeaths();
        return { absorbed: true };
      }
    }
    // 紧急回避装置：吸收 1 次大于阈值的伤害
    if (tHero && dmg > 5) {
      const evade = tHero.equipment?.armor;
      if (evade?.absorbBigDamage) {
        evade.absorbBigDamage = 0;
        this.pushEvent('absorbBigDamage', { playerId: tHero.id, amount: dmg });
        if (hasKw(evade,'奥秘') && !evade.secretRevealed) { evade.secretRevealed = true; this.pushEvent('secretReveal', { instanceId: evade.instanceId, defId: evade.defId, name: def(evade).name }); }
        return { absorbed: true };
      }
    }
    // 扣血
    if (tInst) {
      // 吸收伤害转攻击（阳雷狮鹫）
      if (tInst.absorbDamageToAttack) { const absorbed=Math.min(dmg,tInst.absorbDamageToAttack); tInst.attack=(tInst.attack||0)+absorbed; tInst.baseAttack=(tInst.baseAttack||0)+absorbed; dmg-=absorbed; }
      tInst.hp -= dmg;
      if (dmg > 0) {
        this.pushEvent('damage', { target:'unit', instanceId: tInst.instanceId, amount: dmg,
          sourcePlayerId: srcPlayer?.id || null, trueDamage: isTrue, absolute: isAbsolute,
          overkill: Math.max(0, (tInst.hp||0) < 0 ? -(tInst.hp||0) : 0), targetFinalHp: tInst.hp });
        if (srcPlayer) srcPlayer.stat.damageDealt += dmg;
        if (defendingOwner) defendingOwner.stat.damageTaken += dmg;
      }
      tInst.lastOverkill = dmg > 0 && tInst.hp < 0 ? -tInst.hp : 0;
      // 霜之哀伤：吞噬被它杀死的士兵（获得攻击力，移出对战不进弃牌）
      if (tInst.hp <= 0) {
        const wielder = srcPlayer?.equipment?.weapon;
        if (wielder?.devourKilled) {
          wielder.attack = (wielder.attack || 0) + (tInst.baseAttack || tInst.attack || 0);
          tInst.devoured = true;
        }
      }
      // 被击中原地消灭（诅咒之刃持有者被击中即死）
      if (tInst.dieOnHit && dmg>0) { this.instantKill(tInst); }
      // 受击后自毁（被装在套子中的人之类）
      if (tInst.destroyOnDamaged && dmg>0) { this.instantKill(tInst); }
      // 受击后分裂（腕足）
      if (tInst.splitOnDamaged) this.trigger('turnEnd',tInst,{});
      // 击杀归属：记录是谁打死的，供 checkDeaths 触发 onKill
      if (dmg > 0 && tInst.hp <= 0) tInst._killedBy = source;
    }
    if (tHero) {
      tHero.hp -= dmg;
      if (dmg > 0) {
        tHero.tookDamageThisTurn = true;
        this.pushEvent('damage', { target:'hero', playerId: tHero.id, amount: dmg,
          sourcePlayerId: srcPlayer?.id || null, trueDamage: isTrue, absolute: isAbsolute,
          overkill: Math.max(0, tHero.hp < 0 ? -tHero.hp : 0), targetFinalHp: tHero.hp });
        if (srcPlayer) srcPlayer.stat.damageDealt += dmg;
        tHero.stat.damageTaken += dmg;
        if (!tHero.alive && (srcPlayer?.id !== tHero.id)) {
          this.pushEvent('kill', { sourcePlayerId: srcPlayer?.id || null, victimId: tHero.id, method:'damage', overkill: Math.max(0, -tHero.hp) });
        }
      }
    }
    // 受击触发：onDamaged（本单位）/ onAnyDamaged（全场士兵）
    if (tInst && dmg > 0) {
      this.trigger('onDamaged', tInst, { source });
      for (const pl of this.players) {
        for (const s of [...pl.soldiers]) {
          this.trigger('onAnyDamaged', s, { target: tInst, damage: dmg });
        }
      }
    }

    // 反击（来自单位/英雄的攻击，非法术；被反击者不再反击）
    const srcInstForCounter = source.type === 'unit' ? this.cardInstance(source.instanceId) : null;
    const noCounter = srcInstForCounter?.ignoreCounter || tInst?.cannotBeCountered;
    let counterDamage = 0;
    if (!fromSpell && !tags.counter && tInst && !noCounter) {
      const atk = tInst.attack || 0;
      if (atk > 0) {
        const counterTarget = source.type === 'hero' ? { type:'hero', playerId: source.playerId }
                                                     : { type:'unit', instanceId: source.instanceId };
        this.pushEvent('counter', { from: tInst.instanceId, to: counterTarget });
        const counterResult = this.dealDamage({ amount: atk, source:{ type:'unit', instanceId: tInst.instanceId },
          target: counterTarget, tags:{ counter:true, noBlock:true } });
        counterDamage = counterResult.damage || 0;
      }
    }
    // 吸血（受击时按反击伤害回血；反击/法术伤害不触发，反击本身不带词条）
    if (tInst && hasKw(tInst, '吸血') && !fromSpell && !tags.counter) {
      if (defendingOwner) defendingOwner.hp = Math.min(this.initialHp, defendingOwner.hp + counterDamage);
    }
    // 亡语触发条件：血量归零且进入弃牌堆（由 checkDeaths 处理）
    this.checkDeaths();
    return { damage: dmg };
  }

  resolveBlock(accept) {
    const p = this.pending;
    if (!p || p.type !== 'block') return;
    this.pending = null;
    const defender = this.players.find(x => x.id === p.defenderId);
    const d = p.damage;
    if (accept && defender && defender.crystal >= 1) {
      defender.crystal -= 1;
      this.pushLog(`${defender.name} 消耗1结晶格挡。`);
      return;
    }
    this.dealDamage({ ...d, tags:{ ...d.tags, noBlock:true } });
  }

  instantKill(inst) { inst.instantKilled=true; this.removeCard(inst); this.stripFromZones(inst); }
  // 沉默：清掉全部词条以及由词条派生的状态（嘲讽/潜行/扰魔/圣盾/抗性/复生）
  silenceInst(inst) {
    if (!inst) return;
    delete inst.silenceRestore;
    inst.silenced = true;
    for (const k of Object.keys(def(inst).passive || {})) delete inst[k];
    inst.keywords = [];
    inst.taunt = false;
    inst.holyShield = 0;
    inst.resist = 0;
    inst.reborn = false;
    inst.dispelMagic = false;
    inst.stealth = false;
    inst.immune = false;
    inst.absoluteImmune = false;
    inst.undyingTurns = 0;
    inst.extraActions = 0;
    delete inst.copiedDeathrattleEffects;
    delete inst.extraDeathrattle;
    delete inst.grantedBattlecry;
    if (inst.secretRevealed === false) inst.secretRevealed = true;
  }

  // 消灭：视同秒杀（无视护盾/免疫等防御），但走死亡流程 → 进弃牌堆（可触发亡语）
  destroyUnit(inst) {
    if (!inst) return;
    inst.hp = 0;
    this.checkDeaths();
  }

  // ============ 死亡分支 ============
  checkDeaths() {
    if (this._checkingDeaths) return; // 防止死亡递归（亡语内再次造成伤害）
    this._checkingDeaths = true;
    try {
    let deathPasses = 0;
    do {
    for (const p of this.players) {
      for (const inst of [...p.soldiers]) {
        if (typeof inst.hp === 'number' && inst.hp <= 0 && inst.undyingTurns <= 0) {
          // 复生：1 血复活，词条保留（含复生自身 → 可无限复生）
          if (inst.reborn) {
            inst.hp = 1;
            this.pushEvent('reborn', { instanceId: inst.instanceId });
            continue;
          }
          // 亡语（仅被击杀致死：hp归零且进弃牌堆）
          if (!inst.instantKilled && def(inst).triggers?.deathrattle) {
            this.trigger('deathrattle', inst, {});
          }
          // 复制来的亡语（厄运轮回）：随该士兵死亡一起触发
          if (!inst.instantKilled && inst.copiedDeathrattleEffects?.length) {
            applyEffects(this, p, inst.copiedDeathrattleEffects, { source: inst, target: null });
          }
          // 额外授予的亡语（守夜人誓言等）
          if (!inst.instantKilled && inst.extraDeathrattle) {
            applyEffects(this, p, [inst.extraDeathrattle], { source: inst, target: null });
          }
          p.soldiers = p.soldiers.filter(c => c !== inst);
          if (!this.deck.includes(inst) && !this.removed.includes(inst)) this.discardCard(inst);
          // 本轮死亡士兵记录（永冬统领等按"本轮次内所有死亡士兵"结算）
          this.deathsThisRound = this.deathsThisRound || [];
          this.deathsThisRound.push({ defId: inst.defId, ownerId: p.id, instanceId: inst.instanceId });
          this.pushEvent('death', { instanceId: inst.instanceId });
          for (const observer of this.players) if (observer.id !== p.id && observer.drawOnEnemyDeathThisTurn) this.draw(observer, 1);
          // 击杀触发：击杀者（若仍在场）的 onKill
          const killerSrc = inst._killedBy;
          if (killerSrc?.type === 'unit' && killerSrc.instanceId) {
            const killer = this.cardInstance(killerSrc.instanceId);
            if (killer && this.ownerOf(killer)) {
              // 我不服！：不屈单位在 0 血状态杀敌
              if (killer.hp <= 0 && killer.undyingTurns > 0) {
                this.pushEvent('undyingKill', { sourcePlayerId: this.ownerOf(killer)?.id || null, killerId: killer.instanceId });
              }
              this.trigger('onKill', killer, { target: inst });
            }
          }
          // 统一击杀事件（成就上报用；不屈单位杀敌时不算普通击杀）
          if (killerSrc) {
            const srcP = this.players.find(x => x.id === (killerSrc.playerId || this.ownerOf(this.cardInstance(killerSrc.instanceId))?.id));
            const killer = killerSrc.instanceId ? this.cardInstance(killerSrc.instanceId) : null;
            const undying = killer && killer.hp <= 0 && killer.undyingTurns > 0;
            this.pushEvent('kill', { sourcePlayerId: srcP?.id || null, victimId: inst.instanceId,
              method: killerSrc.type === 'spell' ? 'spell' : 'attack', overkill: inst.lastOverkill || 0, undying: !!undying });
          }
          // 任意士兵死亡触发
          for (const pl2 of this.players) for (const s2 of [...pl2.soldiers]) this.trigger('onAnyDeath', s2, { dead: inst });
        }
      }
      for (const inst of [...p.buildings]) {
        if (typeof inst.hp === 'number' && inst.hp <= 0) {
          p.buildings = p.buildings.filter(c => c !== inst);
          this.discardCard(inst);
        }
      }
      if (p.hp <= 0 && p.alive) {
        p.alive = false; p.hp = 0;
        if(p.fateRewritePermanent){this.over=true;this.winner=p.id;this.pushEvent('gameOver',{winnerId:p.id});}
        this.applyDeathChoice(p, 'surrender');
      }
    }
    // onNoOtherFriendly：没有其他友方士兵时触发（猎户座战车）
    for (const pl of this.players) {
      for (const s of [...pl.soldiers]) {
        if (def(s).triggers?.onNoOtherFriendly && pl.soldiers.filter(x=>x!==s).length === 0) {
          this.trigger('onNoOtherFriendly', s, {});
        }
      }
    }
    } while (++deathPasses < 100 && this.players.some(p => p.soldiers.some(s => s.hp <= 0 && s.undyingTurns <= 0)));
    this.checkWin();
    } finally { this._checkingDeaths = false; }
  }
  // 对局摘要：仅供成就判定/统计，不影响玩法
  buildMatchSummary(meta = {}) {
    return {
      version: 1,
      online: !!meta.online,
      at: Date.now(),
      gameVersion: '27.0-beta',
      winnerId: this.winner || null,
      initialHp: this.initialHp,
      rounds: this.round,
      turns: this.turnCount,
      roomId: meta.roomId || null,
      players: this.players.map(p => ({
        id: p.id, name: p.name, seatIndex: p.seatIndex,
        hp: p.hp, alive: p.alive, won: this.winner === p.id,
        uuid: meta.uuids?.[p.id] || null,
        stat: JSON.parse(JSON.stringify(p.stat || {})),
      })),
      events: this.allEvents.map(e => ({ ...e })),
    };
  }

  checkWin() {
    if (this.over) return;
    const alive = this.players.filter(p => p.alive);
    if (alive.length <= 1) {
      this.over = true;
      this.winner = alive[0]?.id || null;
      this.pushEvent('gameOver', { winnerId: this.winner });
    }
  }
  applyDeathChoice(p, choice) {
    if (this.onEvent) this.onEvent('playerOut', { playerId: p.id, name: p.name, winnerId: this.winner || null });
    const cards = [...p.hand.map(id => this.cardInstance(id)).filter(Boolean),
      ...p.soldiers, ...p.buildings, ...Object.values(p.equipment).filter(Boolean)];
    for (const inst of cards) choice === 'surrender' ? this.discardCard(inst) : this.removeCard(inst);
    p.hand = []; p.soldiers = []; p.buildings = []; p.equipment = {};
  }
  playerLeave(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || this.over) return { ok:false };
    p.alive = false; p.hp = 0;
    this.applyDeathChoice(p, 'defiant');
    this.pushEvent('leave', { playerId, name:p.name });
    if (this.currentPlayer?.id === playerId) this.advanceTurn();
    this.checkWin();
    return { ok:true };
  }
  advanceTurn() {
    let n = (this.current + 1) % this.players.length, g = 0;
    while (!this.players[n].alive && g++ < this.players.length) n = (n + 1) % this.players.length;
    this.current = n;
  }

  // ============ 玩家动作 ============
  // 效果里写的 target 字段（enemy / unit / unit_or_hero ...）→ validTargets 的 kind
  normalizeTargetKind(t, text = '') {
    if (t === 'friendly' || t === 'friendly_unit') return 'friendly_unit';
    if (t === 'woundedUnit') return 'wounded_unit';
    if (t === 'enemy') return /士兵/.test(text) ? 'enemy_unit' : 'enemy_unit_or_hero';
    if (t === 'unit_or_self') return 'friendly_unit_or_self';
    if (t === 'unit_or_hero') return 'unit_or_hero';
    if (t === 'unit') return 'unit';
    if (t === 'enemy_unit') return 'enemy_unit';
    if (t === 'enemy_unit_or_hero') return 'enemy_unit_or_hero';
    if (t === 'friendly_unit_or_self') return 'friendly_unit_or_self';
    return null; // hero / self 之类不需要玩家选
  }

  // 给定效果列表，判断是否有需要玩家选目标的效果；返回 kind 或 null
  effectsTargetKind(list, text = '') {
    for (const e of list || []) {
      if (!e || !e.target || e.target === 'self' || e.target === 'hero') continue;
      const k = this.normalizeTargetKind(e.target, text);
      if (k) return k;
    }
    return null;
  }

  // 战吼是否需要玩家选目标；需要则返回目标 kind（null = 不需要）
  // 抉择类不在这里预选：先在 resolveChoice 选选项，之后再对需要的分支选目标。
  battlecryTargetKind(inst) {
    const d = def(inst);
    const list = [...(d.triggers?.battlecry || []),...(inst.grantedBattlecry?.expiresTurn>=this.turnCount?inst.grantedBattlecry.effects:[])];
    for (const e of list) {
      if (e.kind === 'choice') continue;
      if (e.kind === 'dormantTarget') return 'unit';
      if (e.kind === 'buffFaction') return 'friendly_unit';
      if (e.target && e.target !== 'self' && e.target !== 'hero') {
        const k = this.normalizeTargetKind(e.target, d.text || '');
        if (k) return k;
      }
    }
    return null;
  }

  validTargets(p, kind) {
    const out = [];
    for (const pl of this.players) {
      if (!pl.alive) continue;
      // 注意：嘲讽只限制「攻击」（attack() 里已单独校验），法术/战吼选目标不受嘲讽限制
      if (kind === 'unit_or_hero' || kind === 'unit' || kind === 'wounded_unit' || (kind === 'friendly_unit' && pl.id === p.id)) {
        if (kind === 'unit_or_hero' && pl.id !== p.id) out.push({ type:'hero', playerId:pl.id, name:`${pl.name}（英雄）` });
        for (const s of pl.soldiers) {
          if (s.stealth) continue; // 潜行不可被单体选中
          if (kind === 'wounded_unit' && s.hp >= s.maxHp) continue;
          out.push({ type:'unit', instanceId:s.instanceId, name:def(s).name });
        }
      }
      if (kind === 'friendly_unit') {
        if (pl.id !== p.id) continue;
        for (const s of pl.soldiers) if (!s.stealth) out.push({ type:'unit', instanceId:s.instanceId, name:def(s).name });
        continue;
      }
      if (kind === 'enemy_unit' || kind === 'enemy_unit_or_hero') {
        if (pl.id === p.id) continue;
        if (kind === 'enemy_unit_or_hero') out.push({ type:'hero', playerId:pl.id, name:`${pl.name}（英雄）` });
        for (const s of pl.soldiers) {
          if (s.stealth) continue;
          out.push({ type:'unit', instanceId:s.instanceId, name:def(s).name });
        }
      }
      if (kind === 'enemy_secret' && pl.id !== p.id) {
        for (const s of [...pl.soldiers, ...pl.buildings])
          if (!s.secretRevealed && hasKw(s,'奥秘')) out.push({ type:'unit', instanceId:s.instanceId, name:'奥秘' });
      }
      if (kind === 'friendly_unit_or_self') {
        if (pl.id === p.id) out.push({ type:'hero', playerId:pl.id, name:`${pl.name}（自己）` });
        for (const s of pl.soldiers) if (pl.id === p.id) out.push({ type:'unit', instanceId:s.instanceId, name:def(s).name });
      }
    }
    return out;
  }

  cardTargets(p, inst, kind) {
    const d = def(inst);
    const list = d.triggers?.battlecry || (Array.isArray(d.effect) ? d.effect : [d.effect]).filter(Boolean);
    return this.validTargets(p, kind).filter(t => {
      const s = this.cardInstance(t.instanceId);
      if (d.type === 'spell' && (s?.dispelMagic || (t.type === 'hero' && this.players.find(x => x.id === t.playerId)?.heroDispelTurns > 0))) return false;
      if (list.some(e => e.onlyTaunt) && !s?.taunt) return false;
      if (list.some(e => e.onlyWounded) && (!s || s.hp >= s.maxHp)) return false;
      return true;
    });
  }

  // 实际费用：基础费用 + 覆盖值 + 各类费用修正被动/光环
  costOf(p, inst) {
    const d = def(inst);
    // 镜花水月：消耗 = 弃牌堆顶部那张牌的消耗 + 1
    if (inst.defId === 'v_mirror_flower') {
      const top = this.discard[this.discard.length - 1];
      if (top) return (def(top).cost ?? 0) + 1;
    }
    let cost = inst.costOverride ?? (hasKw(inst,'可变消耗') ? (inst.mirrorCost ?? 0) : (d.cost ?? 0));
    // 手牌费用减免光环（研究助理专员等）
    if (d.type === 'spell') cost -= (p.spellCostDown || 0) + p.soldiers.reduce((n, s) => n + (s.spellCostDown || 0), 0);
    if (p.handCostReduce) cost -= p.handCostReduce;
    // 费用随场上友方/敌方数量变化
    const passive = inst.silenced ? {} : (d.passive || {});
    const perFriendly = inst.costDownPerFriendly ?? passive.costDownPerFriendly;
    const perRound = inst.costDownPerRound ?? passive.costDownPerRound;
    if (perFriendly) cost -= p.soldiers.length * perFriendly;
    if (perRound) cost -= Math.max(0, this.round - 1) * perRound;
    // 若本回合受过伤害则费用为 0（血瓣花）
    if ((inst.freeIfDamagedThisTurn ?? passive.freeIfDamagedThisTurn) && p.tookDamageThisTurn) cost = 0;
    // 手中有指定种族牌则减费（恐龙学家）
    if (inst.costReduceIfFaction?.faction) {
      const fs = inst.costReduceIfFaction.factions || [inst.costReduceIfFaction.faction];
      const has = p.hand.some(id => {
        const c = this.cardInstance(id);
        return c && fs.includes(def(c).faction);
      });
      if (has) cost -= inst.costReduceIfFaction.amount;
    }
    // 血色荆棘：本牌消耗生命（不耗结晶）
    if ((d.text||'').includes('本牌消耗生命')) return 0;
    // 额外费用（莫因舍弃而哭泣：每个士兵 +N）
    if (inst.costExtra) cost += inst.costExtra;
    if (inst.extraCost) cost += inst.extraCost;
    const effects = Array.isArray(d.effect) ? d.effect : [d.effect].filter(Boolean);
    for (const e of effects) {
      if (e.extraCostIfFriendlySoldier) cost += p.soldiers.length * e.extraCostIfFriendlySoldier;
      if (e.freeIfSpellsPlayed && (p.spellsPlayedThisTurn || 0) >= e.freeIfSpellsPlayed) cost = 0;
    }
    // 猪灵蛮兵：所有敌方区域每有 1 个士兵，此卡消耗 -1
    const perEnemy = inst.costDownPerEnemySoldier ?? passive.costDownPerEnemySoldier;
    if (perEnemy) {
      const enemies = this.players.filter(x => x.id !== p.id).reduce((n,x)=>n+x.soldiers.length,0);
      cost -= enemies * perEnemy;
    }
    // 黑市商人：其在场时，手牌中消耗≥6 的牌打出时消耗 -2
    const merchant = p.soldiers.find(x => x.costReduceHighCost);
    if (merchant && (d.cost ?? 0) >= (merchant.minCost || 6)) cost -= merchant.costReduceHighCost;
    // 心脏起搏器：结晶翻倍（本局有效）
    if (p.crystalDouble) cost *= 2;
    // 敌方技能费用提升（对技能生效，出牌不受影响）
    return Math.max(0, cost);
  }

  preparePlay(playerId, instanceId) {
    if (this.over || this.choice || this.pending || this.pendingChoices.length) return { ok:false, error:'当前无法出牌：请先完成待决选择' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.hand.includes(instanceId)) return { ok:false, error:'手牌中没有这张卡' };
    const d = def(inst);
    // 镜中故我：消耗动态取上次法术的消耗
    const cost = this.costOf(p, inst);
    if (p.crystal < cost) return { ok:false, error:'结晶不足' };
    // 战吼（triggers.battlecry）需要目标时：先让玩家选目标（之前是自动拿 ts[0]）
    const bcKind = this.battlecryTargetKind(inst);
    if (bcKind) {
      const targets = this.cardTargets(p, inst, bcKind);
      if (!targets.length) return { ok:false, error:'没有合法目标' };
      this.choice = { playerId, instanceId, kind:'target', cardName:d.name, effectTarget:bcKind, targets };
      return { ok:true, needsChoice:true };
    }
    // 需选目标（d.effect 可能是数组，要扫所有子效果里的 target）
    if(d.type!=='spell')return this.playCard(playerId,instanceId,null,null);
    // 有 triggers.battlecry 的卡不走这里（目标选择在战吼/抉择流程里处理，避免 inferEffect 误判）
    if (d.triggers?.battlecry?.length) return this.playCard(playerId, instanceId, null, null);
    const effect = d.effect || this.inferEffect(inst);
    const effList = Array.isArray(effect) ? effect : (effect ? [effect] : []);
    for (const e of effList) {
      if (!e?.target || e.target === 'self' || e.target === 'hero') continue;
      const tk = this.normalizeTargetKind(e.target, d.text || '');
      if (!tk) continue;
      const targets = this.cardTargets(p, inst, tk);
      if (!targets.length) return { ok:false, error:'没有合法目标' };
      this.choice = { playerId, instanceId, kind:'target', cardName:d.name, effectTarget:tk, targets };
      return { ok:true, needsChoice:true };
    }
    return this.playCard(playerId, instanceId, null, null);
  }

  cancelPlay(playerId) {
    if (this.choice?.playerId !== playerId) return { ok:false };
    this.choice = null; return { ok:true };
  }
  confirmPlay(playerId, target, index) {
    const c = this.choice;
    if (!c || c.playerId !== playerId) return { ok:false, error:'没有待确认的选择' };
    const sameTarget = t => t.type === target?.type && (t.type === 'unit' ? t.instanceId === target.instanceId : t.playerId === target.playerId);
    if (!c.targets?.some(sameTarget)) return { ok:false, error:'目标不合法' };
    if (c.instanceId) {
      const p = this.players.find(x => x.id === playerId);
      if (!this.cardTargets(p, this.cardInstance(c.instanceId), c.effectTarget).some(sameTarget)) return { ok:false, error:'目标已失效' };
    }
    this.choice = null;
    if (c.pendingOption) {
      // 抉择分支选完目标后的续演
      const po = c.pendingOption;
      this.continuePending({ playerId, effects: po.effects, source: po.source, target, isSpell: po.isSpell, bonus: po.bonus }, { choice: po.choice });
      if (po.rest) this.continuePending(po.rest, { choice: po.choice });
      this.checkDeaths();
      return { ok:true };
    }
    return this.playCard(playerId, c.instanceId, target, index);
  }

  // 效果编译器：把卡面文本解析成结构化效果（数据驱动，覆盖常见模式）
  inferEffect(inst) {
    const d = def(inst); const text = d.text || '';
    if (d.effect) return d.effect; // 卡表显式定义优先
    let m;
    const num = (s) => s ? +s : 0;
    // 真伤 / 绝对真伤的伤害
    if (m = text.match(/造成(\d+)点(绝对)?真伤/)) return { kind:'damage', amount:num(m[1]), target:'unit_or_hero', absolute:m[2] ? true : false, true:true };
    // 对所有敌人造成伤害（AOE）
    if (m = text.match(/对所有(?:敌方|)敌人?士兵?造成(\d+)点伤害/))
      return { kind:'aoeDamage', amount:num(m[1]), scope:'enemy' };
    // 对所有友方造成（负面）
    if (m = text.match(/对所有友方(?:士兵|单位)造成(\d+)点伤害/))
      return { kind:'aoeDamage', amount:num(m[1]), scope:'friendly' };
    // 对1个目标造成伤害
    if (m = text.match(/对1个(?:受伤的)?(?:敌方)?士兵?造成(\d+)点伤害/))
      return { kind:'damage', amount:num(m[1]), target:'unit_or_hero' };
    // 造成N点伤害（通用兜底）
    if (m = text.match(/造成(\d+)点伤害/)) return { kind:'damage', amount:num(m[1]), target:'unit_or_hero' };
    // 治疗
    if (m = text.match(/恢复(\d+)点生命/)) return { kind:'heal', amount:num(m[1]), target:'friendly_unit_or_self' };
    if (m = text.match(/生命\+(\d+)/)) return { kind:'buffSelf', hp:num(m[1]) };
    // 抽牌
    if (m = text.match(/抽(\d+)张牌/)) return { kind:'draw', amount:num(m[1]) };
    if (text.includes('摸1张牌') || text.includes('抽1张牌')) return { kind:'draw', amount:1 };
    // 获得结晶 / 载荷
    if (m = text.match(/获得(\d+)个?(?:终末)?结晶/)) return { kind:'gainCrystal', amount:num(m[1]) };
    if (m = text.match(/获得(\d+)个?结晶载荷/)) return { kind:'gainCrystalBox', amount:num(m[1]) };
    // 护甲
    if (m = text.match(/获得(\d+)点护甲/)) return { kind:'gainArmor', amount:num(m[1]) };
    // 过载
    if (m = text.match(/过载(\d+)/)) return { kind:'overload', amount:num(m[1]) };
    // 冻结
    if (text.includes('冻结')) return { kind:'freeze', target:'unit_or_hero' };
    // 沉默
    if (text.includes('沉默')) return { kind:'silence', target:'unit_or_hero' };
    // 召唤 token
    if (m = text.match(/召唤2个骷髅兵/)) return { kind:'summonToken', tokenId:'v_skeleton', count:2 };
    // 发现
    if (m = text.match(/发现(\d+)?张?(?:牌|士兵|法术)?/)) return { kind:'discover', count:num(m[1]||1) };
    // 探底
    if (text.includes('探底')) return { kind:'bottomPick', count:3 };
    // 双方抽牌
    if (text.includes('双方抽') || text.includes('双方各摸')) return { kind:'drawBoth', amount:1 };
    // 特定：斩杀/处决类（消灭1个士兵）
    if (text.includes('消灭1个士兵') || text.includes('消灭一个士兵')) return { kind:'destroy', target:'unit' };
    if (text.includes('消灭1个嘲讽')) return { kind:'destroyTaunt', target:'unit' };
    if (text.includes('消灭1个受伤')) return { kind:'destroyWounded', target:'unit' };
    // 获得幸运币
    if (text.includes('幸运币')) return { kind:'gainCoin', count:1 };
    // 抽法术牌
    if (text.match(/抽(\d+)张法术牌/)) return { kind:'drawSpell', amount:+text.match(/抽(\d+)张法术牌/)[1] };
    if (text.includes('法术牌') && text.includes('抽')) return { kind:'drawSpell', amount:1 };
    // 弃牌再抽等量
    if (text.includes('弃掉所有手牌')) return { kind:'discardHandDraw' };
    if (text.match(/弃(\d+)张牌，抽(\d+)/)) return { kind:'discardDraw', discard:+text.match(/弃(\d+)张牌/)[1], draw:+text.match(/抽(\d+)/)[1] };
    // 生命上限变为1
    if (text.includes('生命上限变为1')) return { kind:'setMaxHp1', target:'unit' };
    // 复制上一张法术（镜中故我）
    if (text.includes('视为你使用的上一张法术')) return { kind:'mirrorSpell' };
    // Buff一个士兵
    if (m = text.match(/生命\+(\d+)[，,]?\s*攻击\+(\d+)/)) return { kind:'buff', hp:+m[1], attack:+m[2], target:'unit' };
    // 双方英雄扣血
    if (m = text.match(/双方英雄生命-(\d+)/)) return { kind:'bothHeroDamage', amount:+m[1] };
    // 摸牌+弃牌（聚变反应等）
    if (text.includes('摸2张牌，弃2张牌') || text.includes('抽2张牌，弃2张牌')) return { kind:'drawThenDiscard', draw:2, discard:2 };
    // 抽1/2/3费牌各一张（基因编辑）
    if (text.includes('抽消耗为1、2、3的牌各1张')) return { kind:'drawByCost', costs:[1,2,3] };
    // 复活低费士兵（亡者进军）
    if (text.includes('复活消耗为1、2、3的士兵')) return { kind:'reviveByCost', costs:[1,2,3] };
    // 武器加攻
    if (text.includes('武器伤害+2')) return { kind:'buffWeapon', amount:2 };
    // 士兵变8/8冲锋（为了帝国）
    if (text.includes('变成8血8攻')) return { kind:'setHpAttackCharge', hp:8, attack:8, target:'unit' };
    // 消灭所有士兵
    if (text.includes('消灭所有士兵')) return { kind:'destroyAllSoldiers' };
    // 手牌洗回牌库+消耗-3（再创世）
    if (text.includes('所有手牌洗回牌库')) return { kind:'reshuffleHandCostDown', amount:3 };
    // 给所有友方士兵剧毒（渊环）
    if (text.includes('所有法术拥有剧毒')) return { kind:'spellsPoison' };
    // 回响/抽牌简化
    if (text.includes('回响')&&text.includes('抽')) return { kind:'draw', amount:1 };
    return null;
  }

  playCard(playerId, instanceId, target = null, index = null) {
    if (this.choice || this.pendingChoices.length) return { ok:false, error:'请先完成当前选择' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.hand.includes(instanceId)) return { ok:false, error:'手牌中没有这张卡' };
    const d = def(inst);
    const cost = this.costOf(p, inst);
    if (p.crystal < cost) return { ok:false, error:'结晶不足' };
    const targetKind=this.battlecryTargetKind(inst)||this.effectsTargetKind(Array.isArray(d.effect)?d.effect:[d.effect].filter(Boolean),d.text);
    if(target && targetKind && !this.cardTargets(p,inst,targetKind).some(t=>t.type===target.type&&(t.type==='unit'?t.instanceId===target.instanceId:t.playerId===target.playerId)))return {ok:false,error:'目标不合法'};
    if (this.over) return { ok:false, error:'对局已结束' };
    if (d.type === 'soldier' && p.soldiers.length >= (p.maxSoldiers ?? this.config.maxSoldiers)) return { ok:false, error:'士兵区已满' };
    if ((d.type === 'building' || d.type === 'landmark' || (d.type === 'spell' && hasKw(inst,'奥秘'))) && p.buildings.length >= this.config.maxBuildings) return { ok:false, error:'建筑区已满' };
    p.crystal -= cost;
    if ((d.text||'').includes('本牌消耗生命')) { p.hp -= (d.cost||0); this.pushEvent('damage',{target:'hero',playerId:p.id,amount:d.cost||0}); if (p.hp<=0 && p.alive) this.checkDeaths(); }
    p.hand = p.hand.filter(id => id !== instanceId);
    p.handOrder = p.handOrder.filter(id => id !== instanceId);
    const isSecret = hasKw(inst,'奥秘');
    p.stat.cardsPlayed += 1;
    p.stat.playsThisTurn += 1;
    this.pushEvent('play', { playerId, instanceId, defId: isSecret ? 'secret_hidden' : inst.defId, cardType:d.type,
      isSecret, name: isSecret ? '奥秘' : d.name, target });
    this.pushLog(`${p.name} 打出 ${isSecret ? '奥秘' : d.name}。`);
    // 被装在套子中的人：手牌锁——打出任意牌时，出牌者需弃置一张牌
    if (p.handLock && p.hand.length) {
      const discardId = p.hand.shift();
      p.handOrder = p.handOrder.filter(x => x !== discardId);
      this.discardCard(this.cardInstance(discardId));
      this.pushEvent('handLockDiscard', { playerId: p.id, card: discardId });
    }
    // 传记作家：打出下张士兵牌时抽 2 张
    if (p.drawTwoOnNextSoldier && d.type === 'soldier') {
      p.drawTwoOnNextSoldier = false;
      this.draw(p, 2);
    }

    // 奥秘：不立即结算 —— 盖放。法术奥秘盖在建筑区（按用户裁定）；其余按自身类型所在区域。
    if (isSecret) {
      inst.secretRevealed = false;
      inst.secretArmedRound = this.round;
      if (d.type === 'soldier') {
        if (p.soldiers.length >= (p.maxSoldiers ?? this.config.maxSoldiers)) return { ok:false, error:'士兵区已满' };
        this.enterBattle(p, inst, 'placed');
        this.pushEvent('deploy', { playerId, instanceId });
      } else if (d.type === 'spell') {
        p.buildings.push(inst);
        this.pushEvent('deploy', { playerId, instanceId });
      } else if (d.type === 'building' || d.type === 'landmark') {
        if (p.buildings.length >= this.config.maxBuildings) return { ok:false, error:'建筑区已满' };
        p.buildings.push(inst);
        this.pushEvent('deploy', { playerId, instanceId });
      } else if (d.type === 'equipment') {
        this.enterBattle(p, inst, 'placed');
        this.pushEvent('deploy', { playerId, instanceId });
      }
      this.checkDeaths();
      this.enemyActions = (this.enemyActions || 0) + 1;
      return { ok:true };
    }

    if (d.type === 'soldier' || d.type === 'building' || d.type === 'landmark' || d.type === 'equipment') {
      if (d.type === 'soldier' && p.soldiers.length >= (p.maxSoldiers ?? this.config.maxSoldiers)) return { ok:false, error:'士兵区已满' };
      if ((d.type === 'building' || d.type === 'landmark') && p.buildings.length >= this.config.maxBuildings) return { ok:false, error:'建筑区已满' };
      this.enterBattle(p, inst, 'placed');
      this.pushEvent('deploy', { playerId, instanceId });
      if (d.passive?.enchant) p.enchantment += d.passive.enchant;
      if (d.passive?.overload) p.overloadNext += d.passive.overload;
      // 战吼（含回响计数）—— triggers.battlecry 有定义就算战吼（有些卡的 keywords 没写「战吼」）
      if (hasKw(inst,'战吼') || d.triggers?.battlecry?.length || inst.grantedBattlecry?.expiresTurn>=this.turnCount) this.triggerBattlecry(p, inst, target);
      // 装备的显式 effect（如忏悔：给敌人装备并强制攻击）
      if (d.type === 'equipment' && d.effect) this.applyEffectList(p, d.effect, target, null, 0, false, inst);
    } else if (d.type === 'spell') {
      p.spellsPlayedThisTurn = (p.spellsPlayedThisTurn || 0) + 1;
      p.spellLedger = p.spellLedger || []; p.spellLedger.push({ id: inst.instanceId, round: this.round });
      p.lastSpellPlayed = inst.instanceId;
      const effect = d.effect || this.inferEffect(inst);
      // 奥秘：对方施放法术时（魔术反制/战争鼓动/浓缩野火）
      const scData = this.checkSecrets('enemySpell', { playerId: p.id,
        isFire: /火焰/.test(d.faction || '') || /火焰/.test(d.text || '') });
      if (scData.countered) {
        this.pushEvent('spellCountered', { playerId, instanceId });
        this.pushLog(`${p.name} 的法术被奥秘反制。`);
        this.discardCard(inst);
        this.pushEvent('toDiscard', { instanceId });
        this.checkDeaths();
        this.enemyActions = (this.enemyActions || 0) + 1;
        return { ok:true };
      }
      // 注能：作用于下一张法术的所有数值
      p.spellPoisonUsedThisCast=false;
      const bonus = p.enchantment;
      p.enchantment = 0; // 触发即清空
      let times = (hasKw(inst,'回响') || d.passive?.echo || p.handSpellsEcho > 0) ? ++inst.resonanceUses : 1;
      if (times > 1 || hasKw(inst,'回响')) {
        this.pushEvent('resonance', { playerId: p.id, defId: inst.defId, instanceId: inst.instanceId, uses: inst.resonanceUses });
      }
      if ((hasKw(inst,'回响') || d.passive?.echo) && p.soldiers.some(s=>s.echoDouble)) times *= 2;
      const effectList = Array.isArray(effect) ? effect : [effect].filter(Boolean);
      this.applyEffectList(p, Array.from({length:times},()=>effectList).flat(), target, index, bonus, true, inst);
      // 记录上一张法术效果（供镜中故我复制）
      // 记录上一张法术的完整效果列表（镜中故我重放用，含多段法术）
      const recorded = (Array.isArray(effect) ? effect : [effect]).filter(Boolean);
      if (recorded.length && !(recorded.length === 1 && recorded[0].kind === 'mirrorSpell')) {
        p.lastSpellEffect = JSON.parse(JSON.stringify(recorded));
      }
      this.pushEvent('spellEffect', { playerId, instanceId, target });
      this.discardCard(inst);
      this.pushEvent('toDiscard', { instanceId });
    }
    // 镜中故我：记录本次法术的消耗（供后续镜中故我使用）
    if (d.type === 'spell') {
      for (const c of p.hand.map(id => this.cardInstance(id)).filter(Boolean))
        if (hasKw(c,'可变消耗')) c.mirrorCost = d.cost;
    }
    // 打出牌后触发：onAnyCardPlayed（己方士兵，排除本牌自身）/ onEnemyPlay（敌方士兵）/ onPlay
    for (const s of [...p.soldiers]) {
      if (s.instanceId === instanceId) continue;
      this.trigger('onAnyCardPlayed', s, { target });
    }
    if (d.type === 'soldier') {
      for (const foe of this.players) {
        if (foe.id === p.id) continue;
        for (const s of [...foe.soldiers]) this.trigger('onEnemyPlay', s, { target: { type:'unit', instanceId } });
      }
      this.trigger('onPlay', inst, { target });
    }
    this.checkDeaths();
    // 记录"敌方行动次数"（沙虫等按敌方行动成长）
    this.enemyActions = (this.enemyActions || 0) + 1;
    this.crossbowVolley();
    if (d.passive?.extraTurnRefill && p.extraTurn && !this.choice && !this.pendingChoices.length) return this.endTurn(playerId);
    return { ok:true };
  }

  enterBattle(p, inst, source, doubled = false) {
    if (['soldier','token'].includes(def(inst).type) && p.soldiers.length >= (p.maxSoldiers ?? this.config.maxSoldiers)) return false;
    if (['building','landmark'].includes(def(inst).type) && p.buildings.length >= this.config.maxBuildings) return false;
    const doubleSummon=source==='summoned'&&!doubled&&p.soldiers.some(s=>s.summonDouble);
    const summonedStats={hp:inst.hp,maxHp:inst.maxHp,attack:inst.attack,baseAttack:inst.baseAttack};
    inst.entrySource = source;
    inst.entryTurn = this.turnCount;
    inst.canAttackTurn = this.round + 1;
    const passive = def(inst).passive || {};
    // 把 passive 的全部字段复制到实例（引擎各处按需读取）
    for (const [k,v] of Object.entries(passive)) inst[k]=structuredClone(v);
    if (inst.handSpellsEcho) p.handSpellsEcho = inst.handSpellsEcho;
    if (hasKw(inst,'冲锋') || passive.charge || hasKw(inst,'突袭') || passive.rush) inst.canAttackTurn = this.round;
    inst.attackUsedThisTurn = false;
    inst.extraActions = (hasKw(inst,'连击') || passive.combo) ? 1 : 0;
    if (def(inst).type === 'soldier' || def(inst).type === 'token') {
      p.soldiers.push(inst);
      if (hasKw(inst,'嘲讽') || passive.taunt) inst.taunt = true;
      if (hasKw(inst,'圣盾') || passive.holyShield) inst.holyShield = passive.holyShield ?? 1;
      if (hasKw(inst,'抗性II')) inst.resist = 2;
      if (hasKw(inst,'抗性I')) inst.resist = 1;
      if (hasKw(inst,'复生') || passive.reborn) inst.reborn = true;
      if (hasKw(inst,'扰魔') || passive.dispelMagic) inst.dispelMagic = true;
      if (hasKw(inst,'潜行') || passive.stealth) inst.stealth = true;
      if (hasKw(inst,'休眠') || passive.dormant || passive.dormantRounds) inst.dormant = passive.dormantRounds || 1;
      if (hasKw(inst,'风怒') || passive.windfury) if(!inst.keywords.includes('风怒'))inst.keywords.push('风怒');
      if (passive.superWindfury) if(!inst.keywords.includes('超级风怒'))inst.keywords.push('超级风怒');
      if (passive.poison) if(!inst.keywords.includes('剧毒'))inst.keywords.push('剧毒');
      if (passive.lifesteal) if(!inst.keywords.includes('吸血'))inst.keywords.push('吸血');
      if (passive.echo) if(!inst.keywords.includes('回响'))inst.keywords.push('回响');
      if (passive.resist) inst.resist = passive.resist;
      if (passive.immune) inst.immune = true;
      if (passive.absoluteImmune) inst.absoluteImmune = true;
      if (passive.undying) inst.undyingTurns = passive.undying;
      if (passive.combo && passive.combo > 1) inst.extraActions = passive.combo - 1;
      if (passive.cannotAttack) inst.cannotAttack = true;
      if (passive.secret) inst.secretRevealed = false;
      if (passive.escalatingDamage) inst.escalateN = 1;
      if (passive.holyShield > 1) inst.holyShield = passive.holyShield;
      if (passive.dormantOnPlay) inst.dormant = passive.dormantOnPlay;
      // 卡面护盾值（如时波之刃 2 护盾）
      if (typeof def(inst).armor === 'number') inst.armor = (inst.armor || 0) + def(inst).armor;
    } else if (def(inst).type === 'building' || def(inst).type === 'landmark') p.buildings.push(inst);
    else if (def(inst).type === 'equipment') {
      const old = p.equipment[inst.slot];
      if (old) this.discardCard(old);
      p.equipment[inst.slot] = inst;
    }
    // 群星之卵：记录出生回合（存活 8 回合后献祭）
    if (inst.defId === 'v_star_egg') inst.starEggBornRound = this.round;
    // 奥秘：对手召唤（非手牌打出）士兵时（封锁时光流汇 / 声纹陷阱）
    if (source === 'summoned') this.checkSecrets('summon', { playerId: p.id, instanceId: inst.instanceId });
    if(doubleSummon){
      const extra=this.makeInstance(inst.defId);Object.assign(extra,summonedStats);this._index.set(extra.instanceId,extra);
      this.enterBattle(p,extra,'summoned',true);
    }
  }

  triggerBattlecry(p, inst, chosenTarget = null) {
    const d = def(inst);
    // 优先用新的 triggers 系统
    if (d.triggers?.battlecry) {
      const tk = this.battlecryTargetKind(inst);
      let tgt = chosenTarget || null;
      if (!tgt && tk) { const ts = this.validTargets(p, tk); tgt = ts[0] || null; }
      this.trigger('battlecry', inst, { target: tgt });
      if(inst.grantedBattlecry?.expiresTurn>=this.turnCount)applyEffects(this,p,inst.grantedBattlecry.effects,{source:inst,target:chosenTarget});
      return;
    } else {
      // 兼容旧 effect 字段
      const effect = inst.grantedBattlecry?.expiresTurn>=this.turnCount ? inst.grantedBattlecry.effects : (d.effect || this.inferEffect(inst));
      let target = chosenTarget || null;
      if (!target && effect?.target) { const ts = this.validTargets(p, effect.target); target = ts[0] || null; }
      const times = hasKw(inst,'回响') ? (inst.resonanceUses + 1) : 1;
      if (hasKw(inst,'回响')) {
        inst.resonanceUses += 1;
        this.pushEvent('resonance', { playerId: p.id, defId: def(inst).id, instanceId: inst.instanceId, uses: inst.resonanceUses });
      }
      let n = times;
      if (p.battlecryDouble) { n *= 2; p.battlecryDouble = false; }
      for (let i = 0; i < n; i++) this.applyEffectList(p, effect, target, null, 0, false, inst);
    }
    if (hasKw(inst,'命运改写')) inst.immortalPending = true;
  }

  applyEffectList(p, effect, target, index, bonus = 0, isSpell = false, source = null) {
    if (!effect) return;
    if (Array.isArray(effect)) {
      // 数组必须一次性进入可中断执行器：choice/bottomPick 暂停后，
      // 后面的效果保存在 continuation 中，不能被旧逐个调用越过去。
      // index 仅在续演已选分支时传数字；首次结算传 null 表示尚未选择，
      // 不能把目标索引 0 当作抉择已选第 0 项。
      const choice = typeof index === 'number' && index >= 0 && p.__choiceResolved ? index : undefined;
      return applyEffects(this, p, effect, { target, source: source || p.__source || null, isSpell, bonus, choice });
    }
    this.resolveEffect(p, effect, target, index, bonus, isSpell);
  }

  resolveEffect(p, effect, target, index, bonus = 0, isSpell = false) {
    if (!effect) return;
    // 生产级 effect 优先委托给 effects.js（新 kind 全部走这里）
    const NEW_KINDS = ['healSelf','drawForOwner','discardOpponent','transformToSnowman',
      'silenceAll','battlecryDouble','resummonEden','summon','mindControl','doubleHp',
      'choice','drawTopReduceCostIfSoldier','giveAllEnemySecretFlower','cloneSelf',
      'gainArmorEqualFriendlyAttack','grantRush','clearOverload','deckSoldiersDamage',
      'fullMoonBuff','damageEqualFriendlyRaces',
      'adjacentDamage','damageEqualArmor','buffAllFriendlyOther','returnTargetToEnemyHand',
      'copyDeathrattleToHandSoldiers','selfDestruct','thenGrantPoison',
      'extraCostIfFriendlySoldier','selfDamageIfKill','swapHandSoldierWithEnemySoldier',
      'bottomPick','delayedSummon','enemyTurnAttackBuff','crystalGainOnSpend','costCrystals',
      'giveEnemyWeapon','globalHandLock','reduceCostInHand','swapEnemyHand','swapRandomHpAttack',
      'damageEqualAttack','duelReveal','playEnemyCardFromHand','repeatWhileDeath','spiderWeb',
      'eliminate3ThenReturn','selfDormant','forceAttack','rage','buffDouble','echoDouble',
      'dormantUntilSoldiers','dormantRounds','enchant','globalHandLockPassive','copyPreviousCard','spiderWebPassive',
      'destroy','destroyAll','aoeDamage',
      'wakeHighestDamage','returnToHandReduceCost','mutualAttackAll','counterNextSpell','deathMatch',
      'transformRandomFriendly','randomDamage','peekDrawDamageEqualCost','destroyHighestAttack','destroyLast',
      'dieOnHit','poisonPassive','ignoreCounter','massive','discardAll',
      'buffAllFriendly','chainLightning','revealDeckTop','shuffleRevealed','attackLowestHpEnemy',
      'forceFriendlyAttackEnemy','selfDestroy','attackAllEnemies','reshuffleHand','extraTurn',
      'devourHandSoldierGainAttack','gainCardFromDeath','destroyOnDamaged','randomRace','inHand',
      'factionBuff','force','heroDamageBonus','overkillCarry','justDamaged1','setHpAttack',
      'devourAllWounded','meteorDamage','repeatLowestHpDamage','setAllOtherSoldiers','repeatDamage',
      'summonRandomCost','buffRandomFriendly','buffFaction','delayedAoe','evolve',
      'grantTauntDeathrattle','grantDispelMagic','grantPoison','grantWindfury','discardSelfFromDeck',
      'grantComboToDeckAndHandSoldiers','attackThatUnit','freeIfDamagedThisTurn','costReduceIfFactionInHand',
      'noDrawOnTurnStart','handLimitBonus','deckTopManipulate','preferLowCost','buff',
      'discoverSummon','fillHandWithCoins','addSoldierSlot','freezeCount','summonCostSum',
      'dormantTarget','wakeTarget','setSelfHp','setHpToTwoBeasts','returnAllSoldiersAndHand',
      'selfRemove','rewindDeckTop','randomDamageTarget3','attackRandom','attackRandomFriendlySelfDestructIfKill',
      'removeNextNonHandSoldier','grantResistToSummoner','discoverInsteadOfDamage','echoIfHitFriendly',
      'fateRewrite','costDownPerRound','noDraw',
      'drawLastUsed','fastForwardRound','conditionalDamageBuff','sendSoldiersToFuture',
      'setGlobalTurnTimer','heroDispel','delayedDamage','discoverWithDamage','shuriken',
      'lockAttack','freezeAndBurst','destroyOneEnemy','removeDeckTop','chargeIfLowHp',
      'skipAttackForBuff','silenceAttacker','attackerTakeDamage','skipAttackForDamage',
      'rewind','rewindInfinite','echoIfWounded',
      'removeDeck','reshuffleWithEffects','reviveOne','freezeAllEnemies','turnDeathToZombie',
      'damageFriendly','silenceTaunt','ignite','flipEnemyHandCard','grantWindfuryRandom',
      'silenceIfManySoldiers','sonicBarrage','untargetableBySoldiers','igniteOnFirstAttack',
      'ignitedHpBuff','ignitedDamage','adjacentAttackBuff','costDownPerFriendly',
      'autoShootOnPlayOrAttack','attackPerEnemy','windfuryFlag','undying','spellCostDown',
      'skillCostDown','summonOrionAgents','extraIfFriendly','splitTentacle','secretFormIfLowHp',
      'devourFriendlyHeal','giveAllReborn','lockEnemyHand','revealEnemyHand','superWindfury',
      'friendlyDamageDouble','doublePerTurn','skillCostDownPerUse','cannotAttackHero','immunePassive',
      'onNoOtherFriendly','attackBonusIfLowHp','onAnyDeath','onRemove','drawByCosts',
      'assimilateKilled','giveAllDeathrattle','enemySoldiersDamage','buffSelfInDeck','shuffleToEnemyDeck',
      'discardEnemy','destroyRandom','discoverOrTakeAll','healBothHeroes','friendlyAllDamage',
      'discardForArmor','discardDrawSpell','drawIfEnemyMoreCards','grantBattlecryToHandSoldier',
      'heroRewind','preventLethalOnce','absorbDamageToAttack','overkillSplash','vanilla',
      'thenSpellDamageBuff','vanishOnTurnStart','combo3','spellOnExtraDrawDiscard','delayedTarget','cannotAttack',
      'balanceWeapon','conditionalBuffSelf','noDrawTurns','destroyFriendly','buffNextSoldier',
      'grantRushAll','executeLowHp','costReduceFromHand','handSpellsEcho','summonDouble'];
    // 只要 EFFECT_HANDLERS 里有该 kind 就走新执行器（不再依赖手工白名单，
    // 避免新加的 handler 因漏加白名单而静默不生效）
    if (NEW_KINDS.includes(effect.kind) || Object.prototype.hasOwnProperty.call(EFFECT_HANDLERS, effect.kind)) {
      const choice = typeof index === 'number' && index >= 0 && p.__choiceResolved ? index : undefined;
      applyEffects(this, p, [effect], { target, source: p.__source || null, isSpell, bonus, choice });
      return;
    }
    const amt = (effect.amount || 0) + (isSpell ? bonus : 0);
    switch (effect.kind) {
      case 'damage': {
        if (!target) return;
        this.dealDamage({ amount:amt, source:{ type:isSpell?'spell':'unit', playerId:p.id },
          target, tags:{ trueDamage:!!effect.true, absoluteTrue:!!effect.absolute }, fromSpell:isSpell });
        break;
      }
      case 'heal': {
        if (!target) return;
        if (target.type === 'hero') { const hp = this.players.find(x=>x.id===target.playerId); hp.hp = Math.min(this.initialHp, hp.hp+amt); }
        else { const i = this.cardInstance(target.instanceId); if (i) i.hp = Math.min(i.maxHp, i.hp+amt); }
        break;
      }
      case 'draw': {
        if (effect.type) {
          for (let k=0;k<amt;k++) {
            const idx=this.deck.findIndex(x=>def(x).type===effect.type);
            if(idx>=0){const c=this.deck.splice(idx,1)[0];p.hand.push(c.instanceId);p.handOrder.push(c.instanceId);this._index.set(c.instanceId,c);}
            else break;
          }
        } else this.draw(p, amt);
        break;
      }
      case 'gainCrystal': p.crystal = Math.min(p.crystalBox, p.crystal + amt); break;
      case 'gainCrystalBox': this.changeCrystalBox(p, amt); break;
      case 'gainArmor': {
        if (target?.type === 'hero') { const h = this.players.find(x=>x.id===target.playerId); if (h) { const eq=h.equipment.armor; if(eq) eq.armor+=amt; else { const a=makeInstance('v_shield_guard'); a.armor=amt; a.durability=99; h.equipment.armor=a; } } }
        else { const i=this.cardInstance(target?.instanceId); if(i) i.armor+=amt; }
        break;
      }
      case 'overload': p.overloadNext += amt; break;
      case 'aoeDamage': {
        for (const pl of this.players) {
          if (!pl.alive) continue;
          const victims = effect.scope === 'enemy' ? (pl.id===p.id?[]:pl.soldiers)
                        : effect.scope === 'friendly' ? (pl.id===p.id?pl.soldiers:[])
                        : pl.soldiers;
          for (const s of [...victims]) this.dealDamage({ amount:amt,
            source:{type:'spell',playerId:p.id}, target:{type:'unit',instanceId:s.instanceId},
            tags:{}, fromSpell:true });
        }
        break;
      }
      case 'freeze': { const i=this.cardInstance(target?.instanceId); if(i) i.frozen = effect.turns||3; break; }
      case 'silence': {
        const i=this.cardInstance(target?.instanceId);
        if(i) this.silenceInst(i);
        break;
      }
      case 'summonToken': {
        for (let k=0;k<(effect.count||1);k++) {
          const t=makeInstance(effect.tokenId); this._index.set(t.instanceId,t);
          this.enterBattle(p,t,'summoned');
        }
        break;
      }
      case 'discover': {
        // 从牌堆顶往底遍历，取对应张数的满足条件的牌（非三选一）
        for (let k=0;k<(effect.count||effect.amount||1);k++) {
          const idx=this.deck.findIndex(x=>!effect.type||def(x).type===effect.type);
          if(idx>=0){const c=this.deck.splice(idx,1)[0];p.hand.push(c.instanceId);p.handOrder.push(c.instanceId);this._index.set(c.instanceId,c);}
          else break;
        }
        break;
      }
      case 'bottomPick': {
        this.queueChoice({
          playerId: p.id,
          kind: 'bottomPick',
          cardName: '探底',
          target: target || null,
          isSpell,
          bonus,
          cards: this.deck.slice(0, effect.count || 3).map(c => c.instanceId),
        });
        break;
      }
      case 'drawBoth': { this.draw(p,effect.amount||1); const o=this.players.find(x=>x.id!==p.id); if(o) this.draw(o,effect.amount||1); break; }
      case 'drawSpell': {
        for (let k=0;k<(effect.amount||1);k++) {
          const idx=this.deck.findIndex(c=>def(c).type==='spell');
          if(idx>=0){const c=this.deck.splice(idx,1)[0];p.hand.push(c.instanceId);p.handOrder.push(c.instanceId);this._index.set(c.instanceId,c);}
        }
        break;
      }
      case 'discardHandDraw': {
        const n=p.hand.length; p.hand=[]; p.handOrder=[]; this.draw(p,n); break;
      }
      case 'discardDraw': {
        for(let k=0;k<(effect.discard||0)&&p.hand.length;k++){const id=p.hand.shift();this.discardCard(this.cardInstance(id));}
        this.draw(p,effect.draw||0); break;
      }
      case 'gainCoin': {
        for(let k=0;k<(effect.count||1);k++){const c=makeInstance('v_lucky_coin');this._index.set(c.instanceId,c);p.hand.push(c.instanceId);p.handOrder.push(c.instanceId);}
        break;
      }
      case 'destroy': case 'destroyTaunt': case 'destroyWounded': {
        const i=this.cardInstance(target?.instanceId);
        if(i){
          if(effect.kind==='destroyTaunt'&&!i.taunt)break;
          if(effect.kind==='destroyWounded'&&i.hp>=i.maxHp)break;
          this.destroyUnit(i);
        }
        break;
      }
      case 'setMaxHp1': { const i=this.cardInstance(target?.instanceId); if(i){i.maxHp=1;i.hp=Math.min(i.hp,1);} break; }
      case 'mirrorSpell': {
        // 视为上一张法术：按其完整效果列表重放（消耗已在出牌时按记录值判定）
        const eff = p.lastSpellEffect;
        if (eff?.length) this.applyEffectList(p, eff, target, null, bonus, true);
        break;
      }
      case 'buff': {
        const i=this.cardInstance(target?.instanceId);
        if(i){i.hp+=(effect.hp||0);i.maxHp+=(effect.hp||0);i.attack+=(effect.attack||0);i.baseAttack+=(effect.attack||0);}
        break;
      }
      case 'buffSelf': {
        const i = this.cardInstance(target?.instanceId);
        if (i) { i.hp += effect.hp||0; i.maxHp += effect.hp||0; }
        break;
      }
      case 'addResist': { const i = this.cardInstance(target?.instanceId); if (i) i.resist += amt; break; }
      case 'setHpAttack': { const i = this.cardInstance(target?.instanceId); if (i) { i.hp=i.maxHp=amt; i.attack=i.baseAttack=amt; } break; }
      // —— 第二批效果（扫描件380卡）——
      case 'spellsPoison': p.spellsPoison = true; break;
      case 'bothHeroDamage': {
        for (const h of this.players) if (h.alive) h.hp -= (effect.amount||0);
        this.checkDeaths(); break;
      }
      case 'drawThenDiscard': {
        this.draw(p, effect.draw||0);
        for(let k=0;k<(effect.discard||0)&&p.hand.length;k++){const id=p.hand.shift();this.discardCard(this.cardInstance(id));}
        break;
      }
      case 'drawByCost': {
        for (const c of (effect.costs||[])) {
          const idx=this.deck.findIndex(x=>(def(x).cost??0)===c);
          if(idx>=0){const card=this.deck.splice(idx,1)[0];p.hand.push(card.instanceId);p.handOrder.push(card.instanceId);this._index.set(card.instanceId,card);}
        }
        break;
      }
      case 'reviveByCost': {
        for (const c of (effect.costs||[])) {
          const t=makeInstance('v_skeleton'); this._index.set(t.instanceId,t); this.enterBattle(p,t,'summoned');
        }
        break;
      }
      case 'buffWeapon': { const w=p.equipment.weapon; if(w) w.attack=(w.attack||0)+(effect.amount||0); break; }
      case 'setHpAttackCharge': {
        const i=this.cardInstance(target?.instanceId);
        if(i){i.hp=i.maxHp=effect.hp;i.attack=i.baseAttack=effect.attack;i.canAttackTurn=this.round;}
        break;
      }
      case 'destroyAllSoldiers': {
        for(const pl of this.players) for(const s of [...pl.soldiers]){this.destroyUnit(s);}
        this.checkDeaths(); break;
      }
      case 'reshuffleHandCostDown': {
        for(const id of p.hand){const c=this.cardInstance(id);if(c){c.costOverride=(def(c).cost||0)-(effect.amount||0);this.deck.push(c);this._index.set(c.instanceId,c);}}
        p.hand=[];p.handOrder=[];this.deck=shuffle(this.deck,this.rng); break;
      }
      // —— 显式战吼效果 ——
      case 'drawByType': {
        const rar=effect.rarity||[];
        for(let k=0;k<(effect.amount||1);k++){
          const idx=this.deck.findIndex(x=>def(x).type===effect.type&&rar.includes(def(x).rarity));
          if(idx>=0){const c=this.deck.splice(idx,1)[0];p.hand.push(c.instanceId);p.handOrder.push(c.instanceId);this._index.set(c.instanceId,c);}
        }
        break;
      }
      case 'discard': {
        for(let k=0;k<(effect.amount||1)&&p.hand.length;k++){const id=p.hand.shift();this.discardCard(this.cardInstance(id));}
        break;
      }
      case 'drawUntil': {
        const n=Math.max(0,(effect.count||3)-p.hand.length); this.draw(p,n); break;
      }
      case 'addToDeck': {
        for(let k=0;k<(effect.amount||1);k++){const c=makeInstance('v_skeleton');this._index.set(c.instanceId,c);this.deck.push(c);}
        this.deck=shuffle(this.deck,this.rng); break;
      }
      case 'selfDamage': {
        const me=this.players.find(x=>x.id===((this.ownerOf(this.cardInstance(target?.instanceId))||{}).id)||p.id);
        if(me){me.hp-=effect.amount;this.checkDeaths();} break;
      }
      case 'doubleHp': { const i=this.cardInstance(target?.instanceId); if(i){i.hp*=2;i.maxHp*=2;} break; }
      case 'buffNextSpell': p.enchantment+=effect.amount; break;
      case 'addToDeckTop': {
        for(let k=0;k<(effect.amount||1);k++){const c=makeInstance('v_skeleton');this._index.set(c.instanceId,c);this.deck.push(c);}
        break;
      }
      case 'mindControl': {
        const foes=this.players.filter(x=>x.id!==p.id).flatMap(x=>x.soldiers);
        const i=this.cardInstance(target?.instanceId)||foes[0];
        if(i&&foes.includes(i)){
          const old=this.ownerOf(i); old.soldiers=old.soldiers.filter(s=>s!==i); p.soldiers.push(i);
        }
        break;
      }
      case 'attackLowestHp': {
        const foes=this.players.filter(x=>x.id!==p.id).flatMap(x=>x.soldiers).sort((a,b)=>a.hp-b.hp);
        const t=foes[0];
        if(t){const a=this.cardInstance(target?.instanceId);if(a)this.dealDamage({amount:a.attack||0,source:{type:'unit',instanceId:a.instanceId},target:{type:'unit',instanceId:t.instanceId},tags:{}});}
        break;
      }
      case 'buffTarget': {
        const i=this.cardInstance(target?.instanceId);
        if(i){if(effect.taunt)i.taunt=true;if(effect.windfury)i.keywords.push('风怒');}
        break;
      }
      case 'enemySkillCostUp': {
        for(const pl of this.players) if(pl.id!==p.id) pl.skillCostUp=(pl.skillCostUp||0)+effect.amount;
        break;
      }
      case 'chaosDamage': {
        // 灰烬使徒：把你的手牌、场上友方士兵、对手手牌依次编号 1..N，
        // 对其中每个士兵按其编号造成等量伤害（手牌参与编号计数，本身不受伤）。
        const opponent = this.players.find(x => x.id !== p.id && x.alive);
        let n = 0;
        for (const _ of p.hand) n++;
        for (const s of [...p.soldiers]) {
          n++;
          this.dealDamage({ amount:n, source:{type:'spell',playerId:p.id}, target:{type:'unit',instanceId:s.instanceId}, tags:{}, fromSpell:true });
        }
        if (opponent) {
          for (const _ of opponent.hand) n++;
          for (const s of [...opponent.soldiers]) {
            n++;
            this.dealDamage({ amount:n, source:{type:'spell',playerId:p.id}, target:{type:'unit',instanceId:s.instanceId}, tags:{}, fromSpell:true });
          }
        }
        this.checkDeaths();
        break;
      }
    }
  }

  // ---------- 攻击 ----------
  attack(playerId, attackerId, target) {
    if (this.over || this.choice || this.pending || this.pendingChoices.length) return { ok:false, error:'当前无法攻击：请先完成待决选择' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    if (!target) return { ok:false, error:'没有目标' };
    const a = this.cardInstance(attackerId);
    if (!a || this.ownerOf(a)?.id !== playerId) return { ok:false, error:'不是你的单位' };
    if (!p.soldiers.includes(a)) return { ok:false, error:'士兵不在战场上' };
    if (a.frozen > 0 || a.dormant > 0) return { ok:false, error:'该士兵无法行动' };
    if (a.cannotAttack) return { ok:false, error:'该士兵无法攻击' };
    if (hasKw(a,'奥秘') && !a.secretRevealed && a.defId !== 'v_ninja') return { ok:false, error:'奥秘未揭示前不能攻击' };
    // 不能攻击英雄的标记（回声公司执行部、Tempestissimo）
    if (target.type === 'hero' && a.cannotAttackHero) return { ok:false, error:'该士兵不能攻击英雄' };
    if (target.type === 'hero' && target.playerId === playerId) return { ok:false, error:'不能攻击自己' };
    // 无法被士兵选中的目标（异鬼、Tempestissimo）
    if (target.type === 'unit') {
      const tu = this.cardInstance(target.instanceId);
      if (!tu || !this.ownerOf(tu)?.soldiers.includes(tu) || tu.stealth || tu.dormant > 0 || (tu.hp <= 0 && tu.undyingTurns > 0)) return { ok:false, error:'目标不可被攻击' };
      if (tu?.untargetableBySoldiers) return { ok:false, error:'该单位无法被士兵选中' };
      if (tu && hasKw(tu,'奥秘') && !tu.secretRevealed) return { ok:false, error:'奥秘未揭示前不能被攻击' };
    }
    // 嘲讽校验（嘲讽只限制单体点对点攻击）
    const foe = this.players.find(x => x.id === target.playerId) || this.ownerOf(this.cardInstance(target.instanceId));
    if (!foe?.alive || foe.id === playerId) return { ok:false, error:'请选择敌方目标' };
    if (target.type === 'hero' && (a.rush || hasKw(a,'突袭')) && !(a.charge || (hasKw(a,'冲锋') && !a.chargeIfLowHp) || (a.chargeIfLowHp && p.hp <= a.chargeIfLowHp)) && a.entryTurn === this.turnCount) return { ok:false, error:'突袭当回合不能攻击英雄' };
    if (foe) {
      const taunters = foe.soldiers.filter(s => s.taunt);
      if (taunters.length && !taunters.some(s=>s.untargetableBySoldiers)) {
        if (target.type === 'hero' || !taunters.some(s => s.instanceId === target.instanceId))
          return { ok:false, error:'必须先攻击带嘲讽的单位' };
      }
    }
    // 提前选择目标（Tempestissimo：必须提前1轮次选目标）
    if (a.delayedTarget) {
      if (!a.designatedTargetRound || a.designatedTargetRound > this.round) {
        if (!a.designatedTarget) { a.designatedTarget = target; a.designatedTargetRound = this.round + 1; return {ok:true, pendingTarget:true}; }
        if (JSON.stringify(a.designatedTarget) !== JSON.stringify(target)) return {ok:false, error:'目标已提前指定'};
      }
    }
    if (this.round < (a.canAttackTurn || 0) && !a.forceAttack) return { ok:false, error:'该士兵还不能攻击' };
    if (a.attackUsedThisTurn && a.extraActions <= 0) return { ok:false, error:'该士兵本回合已行动' };
    if (a.stealth) { a.stealth = false; this.pushEvent('reveal', { instanceId:a.instanceId }); }
    // 奥秘：在士兵即将攻击时（复仇 / 忍者揭示）
    this.checkSecrets('beforeAttack', { attackerOwnerId: playerId, attackerId: a.instanceId });
    if (!this.ownerOf(a)?.soldiers?.includes(a)) return { ok:true };
    if (hasKw(a,'剧毒') && !a.poisonUsed && target.type === 'unit') {
      a.poisonUsed = true;
      this.instantKill(this.cardInstance(target.instanceId));
      this.pushEvent('poison', { attackerId, targetId:target.instanceId });
    } else {
      // 跳过攻击换增益（守夜人、铁舰队）
      if (a.skipAttackForBuff) { const o=this.ownerOf(a); a.hp+=a.skipAttackForBuff; a.maxHp=Math.max(a.maxHp,a.hp); this.finishAttack(a); return {ok:true, skipped:true}; }
      if (a.skipAttackForDamage) { a.hp-=a.skipAttackForDamage; const t=this.cardInstance(target.instanceId)||this.players.find(x=>x.id===target.playerId); if(t) this.dealDamage({amount:1,source:{type:'unit',instanceId:a.instanceId},target:target,tags:{noBlock:true}}); this.checkDeaths(); this.finishAttack(a); return {ok:true}; }
      // 攻击前触发（远眺者阿纳鲁斯：友方士兵攻击前）
      for (const s of [...p.soldiers]) this.trigger('beforeAttack', s, { target: { type:'unit', instanceId: a.instanceId } });
      // 风怒：一次行动打多下，每下独立反击；连击：两次独立行动
      const hits = hasKw(a,'超级风怒') ? 3 : hasKw(a,'风怒') ? 2 : 1;
      let atk = a.attack || 0;
      if (target.type === 'hero') atk += a.heroDamageBonus || 0;
      for (const s of p.soldiers) if (s.factionBuff && def(a).faction?.split('/').includes(s.factionBuff.faction)) atk += s.factionBuff.attack || 0;
      // 攻击力随敌方士兵数增加（北境无畏者）
      if (a.attackPerEnemy) atk += this.players.filter(x=>x.id!==playerId&&x.alive).reduce((n,x)=>n+x.soldiers.length,0)*a.attackPerEnemy;
      // 攻击力随己方低血加成（双鳍鲨）
      if (a.attackBonusIfLowHp && p.hp<20) atk += a.attackBonusIfLowHp;
      // 相邻友方士兵攻击光环（前线指挥官）
      const ownIdx = p.soldiers.indexOf(a);
      for (const j of [ownIdx-1, ownIdx+1]) {
        const n = p.soldiers[j];
        if (n?.adjacentFriendlyAttackBuff) atk += n.adjacentFriendlyAttackBuff;
        if (n?.adjacentAttackBuff) atk += n.adjacentAttackBuff;
      }
      // 敌方每行动一次攻击力提升（沙虫）
      if (a.attackPerEnemyAction) atk += (this.enemyActions || 0) * a.attackPerEnemyAction;
      // 对方回合伤害+2（焦油元素）
      if (a.enemyTurnAttackBuff && this.currentPlayer?.id !== playerId) atk += a.enemyTurnAttackBuff;
      for (let h = 0; h < hits; h++) {
        if (!this.ownerOf(a)?.soldiers.includes(a) || (target.type === 'unit' && !this.ownerOf(this.cardInstance(target.instanceId))?.soldiers.includes(this.cardInstance(target.instanceId)))) break;
        this.pushEvent('attackHit', { attackerId, target, hit:h, total:hits });
        if (a.escalatingDamage) {
          const key=target.instanceId||target.playerId;
          if(a.escalateTarget!==key){a.escalateTarget=key;a.escalateN=1;}
          atk=2**a.escalateN;
        }
        const hit=this.dealDamage({ amount:atk, source:{ type:'unit', instanceId:a.instanceId }, target, tags:{} });
        if(a.escalatingDamage && hit.damage>0)a.escalateN++;
        // 攻击后自伤（攻击者伤害反弹给英雄）
        if (a.attackerTakeDamage) { p.hp-=a.attackerTakeDamage; this.pushEvent('attackerDamage',{playerId:playerId,amount:a.attackerTakeDamage}); }
        // 吸收所受伤害转为攻击（阳雷狮鹫）：在dealDamage里处理
        // 点燃（火把）
        if (a.igniteOnFirstAttack && !a.ignited) { a.ignited=true; a.hp+=(a.ignitedHpBuff||3); a.attack=a.ignitedDamage||6; }
        // 自动射击（十字弩机）
        if (a.autoShoot && target.type==='unit') this.autoShoot(a,target);
      }
      // 超杀溢出传递：把溢出伤害传到两侧
      if (a.overkillSplash && target.type==='unit') {
        const tu=this.cardInstance(target.instanceId);
        if (tu&&tu.lastOverkill>0) this.overkillSplash(a,target,tu.lastOverkill);
      }
      // 横扫：左右 N 张受相同伤害，只有中间反击（在 dealDamage 中反击已由主目标触发）
      const sweepN = a.sweep || (hasKw(a,'横扫II') ? 2 : hasKw(a,'横扫I') ? 1 : 0);
      if (sweepN > 0) this.splash(a, target, sweepN);
      // 攻击后进入休眠（激活的庇护所）
      if (a.selfDormantOnAttack || a.selfDormant) a.dormant = 1;
      // 沉默攻击者（教团）
      if (a.silenceAttacker) { const tu=this.cardInstance(target.instanceId); if(tu)this.silenceInst(tu); }
      // 攻击后分裂（腕足）
      if (a.splitOnAttack) this.trigger('turnEnd',a,{});
      // 攻击后抽牌（利润匕首）
      if (a.drawOnAttack) this.draw(p,a.drawOnAttack);
      // 攻击后弃对手牌（骨棘巨剑）
      if (a.discardEnemyOnAttack) { const o=this.players.find(x=>x.id!==playerId); if(o&&o.hand.length){const id=o.hand.shift();this.discardCard(this.cardInstance(id));} }
    }
    // 攻击后触发 onAttack（神庙守护者/火铣客/滑矛纳如等）
    this.trigger('onAttack', a, { target });
    if (target.type === 'hero') this.checkSecrets('heroAttacked', { playerId: target.playerId });
    // 沙虫：一次性打死敌方单位后可再次行动（每次都是普通攻击、都会被反击）
    const killedTarget = target.type === 'unit' && (() => { const ti=this.cardInstance(target.instanceId); return ti && !this.ownerOf(ti)?.soldiers.includes(ti); })();
    this.finishAttack(a);
    this.checkDeaths();
    this.crossbowVolley();
    if (a.killToAttackAgain && killedTarget) {
      a.attackUsedThisTurn = false;  // 允许再次选择目标攻击
      this.pushEvent('attackAgain', { instanceId: a.instanceId });
    }
    return { ok:true };
  }

  finishAttack(a) {
    if (a.attackUsedThisTurn) a.extraActions -= 1;
    else a.attackUsedThisTurn = true;
  }

  // 十字弩机：双方出牌/士兵攻击后，射出两只弩矢，自动攻击，无视反击
  crossbowVolley() {
    for (const p of this.players) {
      if (!p.alive) continue;
      const w = p.equipment?.weapon;
      if (!w || !(w.autoShootOnPlayOrAttack || w.autoShoot)) continue;
      for (let k = 0; k < 2; k++) {
        const foes = this.players.filter(x => x.alive && x.id !== p.id).flatMap(x => x.soldiers);
        if (!foes.length) break;
        const t = foes[Math.floor(this.rng() * foes.length)];
        this.dealDamage({ amount: w.attack || 0, source: { type:'unit', instanceId: w.instanceId },
          target: { type:'unit', instanceId: t.instanceId }, tags: { counter:true, noBlock:true } });
      }
    }
    this.checkDeaths();
  }

  autoShoot(src,target) {
    // 十字弩机：自动攻击另一个随机敌人，无视反击
    const foes=this.players.filter(p=>p.id!==this.ownerOf(src)?.id).flatMap(p=>p.soldiers).filter(s=>s.instanceId!==target.instanceId);
    if(foes.length){const t=foes[Math.floor(this.rng()*foes.length)];this.dealDamage({amount:src.attack||0,source:{type:'unit',instanceId:src.instanceId},target:{type:'unit',instanceId:t.instanceId},tags:{counter:true,noBlock:true}});}
  }

  overkillSplash(src,target,dmg) {
    const foe=this.ownerOf(this.cardInstance(target.instanceId));
    if(!foe)return;const idx=foe.soldiers.findIndex(s=>s.instanceId===target.instanceId);
    for(const j of [idx-1,idx+1]){const s=foe.soldiers[j];if(s)this.dealDamage({amount:dmg,source:{type:'unit',instanceId:src.instanceId},target:{type:'unit',instanceId:s.instanceId},tags:{counter:true}});}
  }

  // 英雄用武器攻击（装备区武器）
  heroAttack(playerId, target) {
    if (this.over || this.choice || this.pending || this.pendingChoices.length) return { ok:false, error:'当前无法攻击：请先完成待决选择' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    if (!target) return { ok:false, error:'没有目标' };
    const w = p.equipment.weapon;
    if (!w) return { ok:false, error:'没有装备武器' };
    // 0 攻武器也可攻击：有些武器（如火把）靠被动叠效果，攻击本身可以是 0 伤
    if (p.heroAttackUsedThisTurn) return { ok:false, error:'本回合已经用武器攻击过' };
    if (target.type === 'hero' && target.playerId === playerId) return { ok:false, error:'不能攻击自己' };
    if (target.type === 'unit') {
      const tu = this.cardInstance(target.instanceId);
      if (tu?.untargetableBySoldiers) return { ok:false, error:'该单位无法被选中' };
      if (!tu || !this.ownerOf(tu)?.soldiers.includes(tu) || tu.stealth || tu.dormant > 0) return {ok:false,error:'目标不可被攻击'};
    }
    // 嘲讽校验
    const foe = this.players.find(x => x.id === target.playerId) || this.ownerOf(this.cardInstance(target.instanceId));
    if (!foe?.alive || foe.id === playerId) return {ok:false,error:'请选择敌方目标'};
    if (foe) {
      const taunters = foe.soldiers.filter(s => s.taunt);
      if (taunters.length && !taunters.some(s=>s.untargetableBySoldiers)) {
        if (target.type === 'hero' || !taunters.some(s => s.instanceId === target.instanceId))
          return { ok:false, error:'必须先攻击带嘲讽的单位' };
      }
    }
    // 粒子束战刃：攻击满血士兵时伤害额外 +6（其被动 attackFullHpBonus）
    let wdmg = w.attack || 0;
    if (w.attackFullHpBonus && target.type === 'unit') {
      const tu = this.cardInstance(target.instanceId);
      if (tu && tu.hp === tu.maxHp) wdmg += w.attackFullHpBonus;
    }
    this.pushEvent('attack', { attackerId: w.instanceId, target });
    this.dealDamage({ amount: wdmg, source: { type:'hero', playerId }, target, tags:{} });
    // 武器耐久 -1
    if (typeof w.durability === 'number') {
      w.durability -= 1;
      if (w.durability <= 0) { this.discardCard(w); delete p.equipment.weapon; }
    }
    this.trigger('onAttack', w, { target, player:p });
    if (target.type === 'hero') this.checkSecrets('heroAttacked', { playerId: target.playerId });
    p.heroAttackUsedThisTurn = true;
    this.checkDeaths();
    return { ok:true };
  }

  // 粒子束战刃：在手中时对目标造成 2 点伤害（然后该卡进入弃牌堆）
  particleBlade(playerId, instanceId, target) {
    if (this.over || this.choice || this.pending || this.pendingChoices.length) return { ok:false, error:'当前无法行动：请先完成待决选择' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.hand.includes(instanceId)) return { ok:false, error:'手牌中没有这张卡' };
    if (inst.defId !== 'v_particle_blade') return { ok:false, error:'这张牌不能这样使用' };
    if (!target) return { ok:false, error:'没有目标' };
    if (target.type === 'hero' && target.playerId === playerId) return { ok:false, error:'不能攻击自己' };
    this.pushEvent('spellEffect', { playerId, instanceId, target });
    this.dealDamage({ amount: 2, source: { type:'spell', playerId }, target, tags:{}, fromSpell: true });
    p.hand = p.hand.filter(id => id !== instanceId);
    p.handOrder = p.handOrder.filter(id => id !== instanceId);
    this.discardCard(inst);
    this.pushEvent('toDiscard', { instanceId });
    this.checkDeaths();
    this.enemyActions = (this.enemyActions || 0) + 1;
    return { ok:true };
  }

  splash(a, target, n) {
    // 横扫只针对士兵目标；攻击英雄时不产生横扫
    if (target.type !== 'unit' || !target.instanceId) return;
    const foe = this.ownerOf(this.cardInstance(target.instanceId));
    if (!foe) return;
    const idx = foe.soldiers.findIndex(s => s.instanceId === target.instanceId);
    if (idx < 0) return;
    for (let d = 1; d <= n; d++) {
      for (const j of [idx-d, idx+d]) {
        const s = foe.soldiers[j];
        if (s) this.dealDamage({ amount:a.attack||0, source:{ type:'unit', instanceId:a.instanceId },
          target:{ type:'unit', instanceId:s.instanceId }, tags:{ counter:true } });
      }
    }
  }

  // ---------- 建筑 ----------
  useBuilding(playerId, instanceId, target) {
    if (this.choice || this.pendingChoices.length) return { ok:false, error:'请先完成当前选择' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.buildings.includes(inst)) return { ok:false, error:'建筑不在场上' };
    if(inst.defId==='v_void_rift'&&inst.lastOpenedTurn===this.turnCount)return {ok:false,error:'本回合已经开启过'};
    if(inst.defId==='v_void_rift')inst.lastOpenedTurn=this.turnCount;
    if (hasKw(inst,'奥秘') && !inst.secretRevealed) return { ok:false, error:'奥秘未揭示前不能使用' };
    if (typeof inst.durability === 'number') inst.durability -= 1;
    const d = def(inst);
    // 地标"开启"效果：triggers.onPlay 或显式 effect
    const effects = d.triggers?.onPlay || d.effect || this.inferEffect(inst);
    this.applyEffectList(p, effects, target, null, 0, false, inst);
    if (typeof inst.durability === 'number' && inst.durability <= 0 && p.buildings.includes(inst)) { p.buildings = p.buildings.filter(c => c !== inst); this.discardCard(inst); }
    this.checkDeaths();
    return { ok:true };
  }

  // ---------- 技能（主动能力） ----------
  useSkill(playerId, instanceId, target = null) {
    if (this.choice || this.pendingChoices.length) return { ok:false, error:'请先完成当前选择' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || this.ownerOf(inst)?.id !== playerId) return { ok:false, error:'不是你的单位' };
    const d = def(inst);
    if(inst.deckTopManipulate){
      if(inst.deckTopUsedTurn===this.turnCount)return {ok:false,error:'本回合已经查看排列过'};
      const top=this.deck.slice(-inst.deckTopManipulate).reverse();if(!top.length)return {ok:false,error:'牌库为空'};
      const perms=items=>items.length<=1?[items]:items.flatMap((x,i)=>perms(items.filter((_,j)=>j!==i)).map(rest=>[x,...rest]));
      this.queueChoice({playerId,kind:'deckReorder',cardName:d.name,options:perms(top).map(cards=>({label:cards.map(c=>def(c).name).join(' → '),order:cards.map(c=>c.instanceId)}))});
      inst.deckTopUsedTurn=this.turnCount;return {ok:true};
    }
    if (!d.skill) return { ok:false, error:'该单位没有技能' };
    // 频率：如"每两个你的回合限一次"=> freq=2
    if (inst.skillUsedRound >= 0 && p.turnsStarted - inst.skillUsedRound < (d.skill.freq||1))
      return { ok:false, error:'技能尚未就绪' };
    // perTurnLimit：同一回合内最多使用 N 次
    if (inst.perTurnLimit) {
      if (inst.skillUsedTurn === this.turnCount && (inst.skillUsesThisTurn||0) >= inst.perTurnLimit)
        return { ok:false, error:'本回合使用次数已达上限' };
      inst.skillUsesThisTurn = inst.skillUsedTurn === this.turnCount ? (inst.skillUsesThisTurn||0)+1 : 1;
      inst.skillUsedTurn = this.turnCount;
    }
    const skillDiscount=(p.skillCostDown||0)+Object.values(p.equipment).reduce((n,w)=>n+(w?.skillCostDown||0),0);
    const skillCost=Math.max(0,(d.skill.cost||0)+(p.skillCostUp||0)-skillDiscount)*(p.crystalDouble?2:1);
    if (p.crystal < skillCost) return { ok:false, error:'结晶不足' };
    p.crystal -= skillCost;
    inst.skillUsedRound = p.turnsStarted;
    for(const w of Object.values(p.equipment))if(w?.skillCostDownPerUse)w.skillCostDown=(w.skillCostDown||0)+w.skillCostDownPerUse;
    // 建筑技能消耗 1 点耐久（启示录：一共只能召唤 3 次）
    if (def(inst).type === 'building' || def(inst).type === 'landmark') {
      if (typeof inst.durability === 'number') {
        inst.durability -= 1;
        if (inst.durability <= 0) {
          p.buildings = p.buildings.filter(c => c !== inst);
          this.discardCard(inst);
        }
      }
    }
    const skillEffects = d.skill.effects || d.skill.effect || [];
    this.pushEvent('skill', { instanceId, effects: skillEffects });
    this.pushLog(`${p.name} 使用 ${d.name} 的技能。`);
    this.applyEffectList(p, skillEffects, target, null, 0, false, inst);
    this.checkDeaths();
    return { ok:true };
  }

  // 回溯：每个自己的回合开始时（摸牌前）为带回溯的士兵记快照；玩家可主动发动回退
  snapshotEchoes(p) {
    for (const s of p.soldiers) {
      const d = def(s);
      if (!(hasKw(s,'回溯') || s.rewind || s.rewindInfinite || d.passive?.rewind || d.passive?.rewindInfinite)) continue;
      s.echoes = s.echoes || [];
      s.echoes.push({
        hp: s.hp, maxHp: s.maxHp, attack: s.attack, baseAttack: s.baseAttack,
        keywords: [...(s.keywords||[])], taunt: !!s.taunt, holyShield: s.holyShield||0,
        resist: s.resist||0, reborn: !!s.reborn, stealth: !!s.stealth, dispelMagic: !!s.dispelMagic,
        frozen: s.frozen||0, index: p.soldiers.indexOf(s),
      });
      if (s.echoes.length > 8) s.echoes.shift();
    }
  }

  rewindUnit(playerId, instanceId) {
    if (this.over) return { ok:false, error:'对局已结束' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || this.ownerOf(inst)?.id !== playerId) return { ok:false, error:'不是你的单位' };
    const d = def(inst);
    if (!(hasKw(inst,'回溯') || inst.rewind || inst.rewindInfinite || d.passive?.rewind || d.passive?.rewindInfinite))
      return { ok:false, error:'该单位没有回溯' };
    const snap = inst.echoes?.[inst.echoes.length-1];
    if (!snap) return { ok:false, error:'没有可回溯的快照' };
    inst.hp=snap.hp; inst.maxHp=snap.maxHp; inst.attack=snap.attack; inst.baseAttack=snap.baseAttack;
    inst.keywords=[...snap.keywords]; inst.taunt=snap.taunt; inst.holyShield=snap.holyShield;
    inst.resist=snap.resist; inst.reborn=snap.reborn; inst.stealth=snap.stealth; inst.dispelMagic=snap.dispelMagic;
    if (p.soldiers.includes(inst) && typeof snap.index === 'number') {
      p.soldiers = p.soldiers.filter(x => x !== inst);
      p.soldiers.splice(Math.min(snap.index, p.soldiers.length), 0, inst);
    }
    if (!(inst.rewindInfinite || d.passive?.rewindInfinite)) inst.echoes.pop();
    this.pushEvent('rewind', { playerId, instanceId });
    this.pushLog(`${p.name} 发动回溯：${d.name} 回到上个回合开始前的状态。`);
    this.checkDeaths();
    return { ok:true };
  }

  // 群星之卵：在场上存活 8 个回合（未被沉默），移出自身并释放一次「古神在上」
  starEggCountdown() {
    for (const pl of this.players) {
      for (const s of [...pl.soldiers]) {
        if (s.defId !== 'v_star_egg') continue;
        if (!(s.keywords || []).includes('风怒')) continue; // 被沉默 → 不触发
        if (this.round - (s.starEggBornRound || 0) < 8) continue;
        this.removeCard(s); this.stripFromZones(s);
        this.pushEvent('remove', { instanceId: s.instanceId });
        this.pushLog('群星之卵存活 8 回合，释放「古神在上」。');
        applyEffects(this, pl, def({ defId: 'v_b29_10' }).effect || [{ kind:'destroyAllDrawPerKill' }], { source: s });
        this.checkDeaths();
      }
    }
  }

  // ---------- 结束回合 ----------
  endTurn(playerId) {
    if (this.choice || this.pendingChoices.length) return { ok:false, error:'请先完成当前选择' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.id !== this.currentPlayer.id || this.over) return { ok:false, error:'现在不是你的回合' };
    // 当前玩家场上单位：回合结束触发
    for (const s of this.battlefield(p)) this.trigger('turnEnd', s, {});
    this.enemyTurnLifeLoss(p);
    p.drawOnEnemyDeathThisTurn = false;
    p.spellsPlayedLastTurn = p.spellsPlayedThisTurn || 0;
    // 空城计采样：手牌打空且场上无单位，却撑过一整个对手回合
    if (p.hand.length === 0 && p.soldiers.length === 0) {
      this.pushEvent('emptyCitySurvive', { playerId: p.id, round: this.round });
    }
    p.stat.playsThisTurn = 0;
    p.spellsPlayedThisTurn = 0;
    for (const id of p.hand) { const c = this.cardInstance(id); if (c && c.tempCostOverride) { c.costOverride = c.tempCostPrev; c.tempCostOverride = false; } }
    if (p.skillCostDownTurns > 0) { p.skillCostDownTurns -= 1; if (p.skillCostDownTurns === 0) p.skillCostDown = 0; }
    p.spellsPoison = false;
    if (p.heroDispelTurns > 0) p.heroDispelTurns -= 1;
    // 回响：本回合内无限使用（使用次数本回合累积，回合结束清零）
    for (const pl of this.players) for (const s of pl.soldiers) s.resonanceUses = 0;
    // 冻结：自己回合结束才递减（3 轮次无法行动）
    for (const s of [...p.soldiers]) if (s.frozen > 0) {
      s.frozen -= 1;
      if(s.frozen===0 && s.burstOnThaw){
        const index=p.soldiers.indexOf(s), neighbors=[p.soldiers[index-1],p.soldiers[index+1]].filter(Boolean);
        const amount=s.burstOnThaw;delete s.burstOnThaw;
        for(const t of neighbors)this.dealDamage({amount,source:{type:'spell',playerId:s.burstPlayerId},target:{type:'unit',instanceId:t.instanceId},tags:{},fromSpell:true});
      }
    }
    this.checkSecrets('turnEnd', { playerId: p.id });
    // 全局状态递减（冻结/休眠/不屈/焚烧）
    for (const pl of this.players) {
      for (const s of [...pl.soldiers]) {
        if (s.dormant > 0) s.dormant -= 1;
        if (s.hiddenOneTurn > 0) { s.hiddenOneTurn -= 1; if (s.hiddenOneTurn === 0) s.hiddenOneTurn = 0; }
        if (s.undyingTurns > 0) { s.undyingTurns -= 1; if (s.undyingTurns === 0 && s.hp <= 0) { pl.soldiers=pl.soldiers.filter(x=>x!==s); this.discardCard(s); this.pushEvent('death',{instanceId:s.instanceId}); } }
        if (s.infection > 0) { s.hp -= 4 * s.infection; this.pushEvent('burn', { instanceId:s.instanceId }); }
        // 延迟召唤（克罗什之子）
        if (s.delayedSummon) { s.delayedSummon.rounds-=1; if(s.delayedSummon.rounds<=0){const t=this.makeInstance(s.delayedSummon.tokenId||s.delayedSummon.token);this._index.set(t.instanceId,t);this.enterBattle(pl,t,'summoned');delete s.delayedSummon;} }
        // 回合开始消失（Necro-呕吐者）
        if (s.vanishOnTurnStart) { this.instantKill(s); }
        // 手牌上限加成（迅龙图腾）
        if (s.handLimitBonus) pl.handLimitBonus=(pl.handLimitBonus||0)+s.handLimitBonus;
        // 费用逐轮降低（钟楼巨像）
        if (s.costDownPerRound) s.costOverride=Math.max(0,(def(s).cost||0)-(this.round*s.costDownPerRound));
        // 休眠直到场上有N个士兵（守墓石雕）
        if (s.dormantUntilSoldiers && pl.soldiers.length>=s.dormantUntilSoldiers) s.dormant=0;
      }
    }
    while (p.hand.length > this.config.handLimit) {
      const oldest = p.handOrder.find(id => p.hand.includes(id)) || p.hand[0];
      const inst = this.cardInstance(oldest);
      p.hand = p.hand.filter(id => id !== oldest);
      p.handOrder = p.handOrder.filter(id => id !== oldest);
      if (inst) this.discardCard(inst);
    }
    // 额外回合（裂隙间隙等）：不换人、不推进轮次，立即刷新结晶并抽 2 张，再次开始该玩家回合
    if (p.extraTurn) {
      p.extraTurn = false;
      p.turnsStarted += 1;
      this.deathsThisRound = [];
      this.turnCount += 1;
      this.refill(p, this.round);
      this.snapshotEchoes(p);
      if (!p.noDrawFlag) this.draw(p, 2);
      for (const s of p.soldiers) {
        s.attackUsedThisTurn = false;
        s.extraActions = hasKw(s,'连击') ? 1 : 0;
      }
      p.heroAttackUsedThisTurn = false;
      for (const s of this.battlefield(p)) this.trigger('turnStart', s, {});
      this.enemyTurnLifeLoss(p);
      this.checkSecrets('turnStart', { playerId: p.id });
      p.tookDamageThisTurn = false;
      this.starEggCountdown();
      this.checkDeaths();
      this.pushEvent('extraTurnStarted', { playerId: p.id });
      this.pushLog(`${p.name} 的额外回合开始（第${this.round}轮）。`);
      return { ok:true };
    }
    const prev = this.current;
    this.advanceTurn();
    this.deathsThisRound = [];
    this.turnCount += 1;
    if (this.current <= prev) this.round += 1;
    for(const c of this._index.values())if(c.silenceRestore?.round<=this.round){
      const state=c.silenceRestore.state;delete c.silenceRestore;Object.assign(c,state);delete c.silencedUntilRound;
    }
    const np = this.currentPlayer;
    np.turnsStarted += 1;
    for (const pl of this.players) for (const s of [...pl.soldiers]) if (s.pendingDamage) {
      const amount = s.pendingDamage; s.pendingDamage = 0;
      this.dealDamage({amount, source:{type:'spell',playerId:s.pendingDamagePlayerId},target:{type:'unit',instanceId:s.instanceId},tags:{},fromSpell:true});
    }
    // 心脏起搏器：下个回合开始自毁
    for (const pl of this.players) {
      if (pl.pacemakerSelfDestructNextTurn) {
        pl.pacemakerSelfDestructNextTurn = false;
        pl.hp = 0; pl.alive = false;
        this.applyDeathChoice(pl, 'surrender');
        this.checkWin();
      }
    }
    // 夺权君：此士兵在场时敌方玩家生命≤10 → 直接处决
    for (const pl of this.players) {
      if (!pl.alive) continue;
      const has = pl.soldiers.some(x => x.executeLowEnemyHero);
      if (has) {
        const foe = this.players.find(x => x.id !== pl.id && x.alive);
        if (foe && foe.hp <= 10) {
          foe.hp = 0; foe.alive = false;
          this.applyDeathChoice(foe, 'surrender');
          this.pushEvent('executeHero', { playerId: foe.id });
          this.checkWin();
        }
      }
    }
    // 计划效果：每回合开始对敌方造成伤害（飓风等）
    if (this.scheduledEffects?.length) {
      for (const se of [...this.scheduledEffects]) {
        if (se.kind === 'turnStartAoe') {
          const caster = this.players.find(x => x.id === se.playerId);
          const victims = this.players.filter(x => x.id !== caster?.id).flatMap(x => se.includeHeroes ? [...x.soldiers, x] : x.soldiers);
          for (const v of [...victims]) this.dealDamage({ amount: se.amount, source:{type:'spell',playerId:se.playerId}, target:v.instanceId ? {type:'unit',instanceId:v.instanceId} : {type:'hero',playerId:v.id}, tags:{}, fromSpell:true });
          se.turns -= 1;
          if (se.turns <= 0) this.scheduledEffects = this.scheduledEffects.filter(x => x !== se);
        }
      }
      this.checkDeaths();
    }
    if (np.noDrawUntil && this.round >= np.noDrawUntil) { np.noDrawFlag = false; delete np.noDrawUntil; }
    this.snapshotEchoes(np); // 回合开始（摸牌前）的记录点
    if (this.round >= 2 && !np.noDrawFlag && !np.soldiers.some(s => s.noDrawOnTurnStart)) this.draw(np, 2);
    // noDrawFlag 只作用一轮
    if (np.noDrawFlag && !np.noDrawForever && !np.noDrawUntil) np.noDrawFlag=false;
    this.refill(np, this.round);
    np.heroAttackUsedThisTurn = false;
    for (const s of np.soldiers) {
      s.attackUsedThisTurn = false;
      s.extraActions = hasKw(s,'连击') ? 1 : 0;
      if (s.combo3) s.extraActions=Math.max(s.extraActions,s.combo3);
      // chargeIfLowHp：低血时冲锋
      if (s.chargeIfLowHp && np.hp<=s.chargeIfLowHp) s.canAttackTurn=this.round;
      // 每回合×2伤害（回声公司效能部长）
      if (s.doublePerTurn) { s.attack=(s.baseAttack||0)*Math.pow(2,this.round-1); }
    }
    // 新回合玩家场上单位：回合开始触发
    for (const s of this.battlefield(np)) this.trigger('turnStart', s, {});
    this.enemyTurnLifeLoss(np);
    this.checkSecrets('turnStart', { playerId: np.id });
    np.tookDamageThisTurn = false;
    this.starEggCountdown();
    this.checkDeaths();
    this.checkReshuffle();
    this.pushLog(`轮到 ${np.name}（第${this.round}轮）。`);
    return { ok:true };
  }
  // ============ 视图 ============
  viewFor(playerId, spectator = false) {
    const isSecretHidden = (inst) => !inst.secretRevealed && hasKw(inst, '奥秘') && this.ownerOf(inst)?.id !== playerId;
    const isHiddenUnit = (inst) => inst.hiddenOneTurn > 0 && this.ownerOf(inst)?.id !== playerId;
    const cv = (inst) => {
      const hid = isSecretHidden(inst) || isHiddenUnit(inst);
      const d = def(inst);
      return {
        instanceId: inst.instanceId, defId: hid ? 'secret_hidden' : inst.defId,
        name: hid ? '奥秘' : d.name, secretHidden: hid,
        hp: hid ? null : inst.hp, attack: hid ? null : inst.attack,
        maxHp: hid ? null : inst.maxHp,
        armor: hid ? null : inst.armor,
        holyShield: hid ? null : inst.holyShield, resist: hid ? null : inst.resist,
        durability: inst.durability, cost: hid ? null : d.cost,
        skill: hid || inst.silenced ? null : (d.skill ? { cost: d.skill.cost||0, name: d.skill.name||'技能',noTarget:!this.effectsTargetKind(d.skill.effects||[]) } : inst.deckTopManipulate ? {cost:0,name:'查看并排列牌库顶',noTarget:true}:null),
        useNeedsTarget: !!this.effectsTargetKind(d.triggers?.onPlay||d.effect||[]),
        rewind: hid ? null : !!(hasKw(inst,'回溯') || inst.rewind || inst.rewindInfinite || d.passive?.rewind || d.passive?.rewindInfinite),
        keywords: hid ? [] : inst.keywords,
        secretRevealed: !!inst.secretRevealed,
        canBeAttacked: d.type === 'building' ? false : (inst.stealth ? false : true),
      };
    };
    return {
      over:this.over, winner:this.winner, current:this.currentPlayer?.id,
      round:this.round, deckCount:this.deck.length, discard:this.discard.map(cv),
      pending: this.pending ? { type:'block', defenderId:this.pending.defenderId } : null,
      choice: this.choice?.playerId === playerId ? {
        kind:this.choice.kind, cardName:this.choice.cardName,
        targets:this.choice.targets||[], cards:this.choice.cards||[],
      } : null,
      pendingChoice: (() => {
        const c = this.pendingChoices.find(x => x.playerId === playerId);
        if (!c) return null;
        if (c.kind === 'bottomPick' || c.kind === 'handPick' || c.kind === 'handTarget') {
          return {
            kind: c.kind,
            cardName: c.cardName || (c.kind === 'handPick' ? '检疫官' : '探底'),
            cards: (c.cards || []).map(id => this.cardInstance(id)).filter(Boolean).map(inst => {
              const d = def(inst);
              return { instanceId: inst.instanceId, defId: inst.defId, name: d.name, cost: d.cost ?? inst.costOverride ?? 0, type: d.type, rarity: d.rarity, faction: d.faction, text: d.text || '', hp: inst.hp, armor: inst.armor, attack: inst.attack };
            }),
            options: [],
          };
        }
        if (c.kind === 'swapPick') {
          return { kind:'swapPick', cardName:c.cardName||'等价代换',
            cards:(c.cards||[]).map(id=>this.cardInstance(id)).filter(Boolean).map(inst=>{const d=def(inst);return {instanceId:inst.instanceId,defId:inst.defId,name:d.name,cost:d.cost??0,type:d.type,text:d.text||''};}),
            options:[] };
        }
        if (c.kind === 'opponentDiscardPick') {
          return { kind: c.kind, cardName: c.cardName || '', cards: [], options: [], count: c.count || 0 };
        }
        return {
          kind: c.kind,
          cardName: c.cardName || '',
          cards: [],
          options: (c.options || []).map((o, i) => ({ index: i, label: o.label || '' })),
        };
      })(),
      events: this.events.map(e => ({ ...e })),
      players: this.players.map(p => ({
        id:p.id, name:p.name, hp:p.hp, alive:p.alive,
        crystal:p.crystal, crystalBox:p.crystalBox,
        handCount:p.hand.length,
        hand: p.id === playerId && !spectator ? p.hand.map(id => cv(this.cardInstance(id))).filter(Boolean) : [],
        soldiers:p.soldiers.map(cv), buildings:p.buildings.map(cv),
        equipment:Object.fromEntries(Object.entries(p.equipment).map(([k,v]) => [k, cv(v)])),
      })),
      log:this.log.slice(-30),
    };
  }
}

export default GameV;
