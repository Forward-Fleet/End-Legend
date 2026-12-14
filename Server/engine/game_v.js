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
  return [c.id, exact ? { ...c, ...exact } : c];
}));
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
    keywords: d.keywords || [],
  };
}

function def(inst) { return CARD_BY_ID[inst.defId] || {}; }
function hasKw(inst, kw) { return (inst?.keywords || []).includes(kw); }

export const DEFAULT_CONFIG = {
  initialHp: 30,
  maxSoldiers: 10,
  maxBuildings: 3,
  handLimit: 20,
  reshuffleThreshold: 100,
  deckCopies: 3,           // 202卡 ×3 ≈ 606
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
    this.events = [];
    this.log = [];
    this.over = false;
    this.winner = null;
  }

  pushLog(t) { this.log.push({ t: Date.now(), text: t }); if (this.log.length > 300) this.log.shift(); }
  pushEvent(type, data = {}) { this.events.push({ type, ...data }); }
  beginEvents() { this.events = []; }
  get currentPlayer() { return this.players[this.current]; }
  cardInstance(id) { return this._index.get(id) || null; }
  // 供 effects.js 使用
  makeInstance(id) { return makeInstance(id); }
  getDef(i) { return def(i); }
  shuffle(a) { return shuffle(a, this.rng); }

  // 通用触发：按卡定义的 triggers 表执行
  trigger(triggerName, inst, opts = {}) {
    const d = def(inst);
    const list = d.triggers?.[triggerName];
    if (!list || !list.length) return;
    const p = this.ownerOf(inst) || opts.player;
    if (!p) return;
    // 回响：第N次触发执行N次
    const times = hasKw(inst,'回响') ? (inst.resonanceUses + 1) : 1;
    if (hasKw(inst,'回响')) inst.resonanceUses += 1;
    let n = times;
    if (p.battlecryDouble && triggerName === 'battlecry') { n *= 2; p.battlecryDouble = false; }
    for (let k = 0; k < n; k++) applyEffects(this, p, list, { ...opts, source: inst });
    // 触发效果可能再次造成伤害，触发结束后统一处理死亡（重入时由标志跳过）
    this.checkDeaths();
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
    p.crystalQuota = Math.min(q, p.crystalBox);
    p.crystal = p.crystalQuota;
  }
  // 载荷变化后立即检查结晶
  changeCrystalBox(p, delta) {
    p.crystalBox = Math.max(1, p.crystalBox + delta);
    if (p.crystal > p.crystalBox) p.crystal = p.crystalBox;
  }

  draw(p, n = 1) {
    const cards = [];
    for (let i = 0; i < n; i++) {
      if (p.noDrawFlag || !this.deck.length) break;
      const c = this.deck.pop();
      p.hand.push(c.instanceId); p.handOrder.push(c.instanceId);
      cards.push(c.instanceId);
    }
    if (cards.length) this.pushEvent('draw', { playerId: p.id, cards });
    return cards.length;
  }

  start() {
    for (const p of this.players) { this.draw(p, 5); this.refill(p, 1); }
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
  discardCard(inst) { this.discard.push(inst); }
  removeCard(inst) { inst.removed = true; this.removed.push(inst); }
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
    const tHero = target.type === 'hero' ? this.players.find(p => p.id === target.playerId) : null;
    const srcPlayer = this.players.find(p => p.id === (source.playerId || this.ownerOf(this.cardInstance(source.instanceId))?.id));
    const isTrue = !!tags.trueDamage || !!tags.absoluteTrue;
    const isAbsolute = !!tags.absoluteTrue;

    // 秒杀 / 移出：最高优先级
    if (tags.instantKill) {
      if (tInst) { this.instantKill(tInst); this.pushEvent('remove', { instanceId: tInst.instanceId }); }
      return { blocked:false, killed:true };
    }
    if (tags.removeFromGame) {
      if (tInst) { this.removeCard(tInst); this.stripFromZones(tInst); this.pushEvent('remove', { instanceId: tInst.instanceId }); }
      return { removed:true };
    }

    // 扰魔：法术全部效果无效（含非伤害）
    if (fromSpell && tInst && tInst.dispelMagic) {
      this.pushLog(`${def(tInst).name} 扰魔，免疫法术效果。`);
      return { dispelled:true };
    }
    // 绝对免疫（除移出外全挡）
    if (tInst?.absoluteImmune) { this.pushLog('绝对免疫：伤害无效。'); return { immune:true }; }
    // 免疫（挡真伤；秒杀/绝对真伤/移出穿透——秒杀已在上面处理）
    if (tInst?.immune && !isAbsolute) { this.pushLog('免疫：伤害无效。'); return { immune:true }; }
    // 圣盾（按次，可挡真伤；绝对真伤穿透）
    if (!isAbsolute && tInst && tInst.holyShield > 0) {
      tInst.holyShield -= 1;
      this.pushEvent('shieldBreak', { instanceId: tInst.instanceId });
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
    // 抗性（折映）：对真伤无效
    if (!isTrue && tInst && tInst.resist > 0) {
      dmg = Math.max(0, dmg - tInst.resist);
    }
    // 护盾（按量）：真伤绕过
    if (!isTrue && tInst && tInst.armor > 0) {
      const a = Math.min(tInst.armor, dmg);
      tInst.armor -= a; dmg -= a;
    }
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
    // 扣血
    if (tInst) tInst.hp -= dmg;
    if (tHero) tHero.hp -= dmg;

    // 反击（来自单位/英雄的攻击，非法术；被反击者不再反击）
    if (!fromSpell && !tags.counter && tInst) {
      const atk = tInst.attack || 0;
      if (atk > 0) {
        const counterTarget = source.type === 'hero' ? { type:'hero', playerId: source.playerId }
                                                     : { type:'unit', instanceId: source.instanceId };
        this.pushEvent('counter', { from: tInst.instanceId, to: counterTarget });
        this.dealDamage({ amount: atk, source:{ type:'unit', instanceId: tInst.instanceId },
          target: counterTarget, tags:{ counter:true, noBlock:true } });
      }
    }
    // 吸血（受击时按反击伤害回血）
    if (tInst && hasKw(tInst, '吸血')) {
      const owner = this.ownerOf(tInst);
      if (owner) owner.hp = Math.min(this.initialHp, owner.hp + (tInst.attack || 0));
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

  // ============ 死亡分支 ============
  checkDeaths() {
    if (this._checkingDeaths) return; // 防止死亡递归（亡语内再次造成伤害）
    this._checkingDeaths = true;
    try {
    for (const p of this.players) {
      for (const inst of [...p.soldiers]) {
        if (typeof inst.hp === 'number' && inst.hp <= 0 && inst.undyingTurns <= 0) {
          // 复生：满血复活，词条作废（含复生自身，除非保留）
          if (inst.reborn) {
            inst.reborn = false;
            inst.hp = inst.maxHp;
            inst.keywords = [];
            this.pushEvent('reborn', { instanceId: inst.instanceId });
            continue;
          }
          // 亡语（仅被击杀致死：hp归零且进弃牌堆）
          if (!inst.instantKilled && def(inst).triggers?.deathrattle) {
            this.trigger('deathrattle', inst, {});
          }
          p.soldiers = p.soldiers.filter(c => c !== inst);
          this.discardCard(inst);
          this.pushEvent('death', { instanceId: inst.instanceId });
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
        this.applyDeathChoice(p, 'surrender');
      }
    }
    this.checkWin();
    } finally { this._checkingDeaths = false; }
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
  validTargets(p, kind) {
    const out = [];
    for (const pl of this.players) {
      if (!pl.alive) continue;
      // 嘲讽限制：单体攻击必须在嘲讽目标中选
      const taunters = pl.soldiers.filter(s => s.taunt);
      if (kind === 'unit_or_hero' || kind === 'unit') {
        if (kind === 'unit_or_hero' && pl.id !== p.id) out.push({ type:'hero', playerId:pl.id, name:`${pl.name}（英雄）` });
        for (const s of (taunters.length ? taunters : pl.soldiers)) {
          if (s.stealth) continue; // 潜行不可被单体选中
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

  preparePlay(playerId, instanceId) {
    if (this.over || this.choice || this.pending) return { ok:false, error:'当前无法出牌' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.hand.includes(instanceId)) return { ok:false, error:'手牌中没有这张卡' };
    const d = def(inst);
    // 镜中故我：消耗动态取上次法术的消耗
    let cost = d.cost;
    if (hasKw(inst,'可变消耗')) cost = inst.mirrorCost ?? 0;
    if (p.crystal < cost) return { ok:false, error:'结晶不足' };
    // 需选目标
    const effect = d.effect || this.inferEffect(inst);
    if (effect?.target) {
      const targets = this.validTargets(p, effect.target);
      if (!targets.length) return { ok:false, error:'没有合法目标' };
      this.choice = { playerId, instanceId, kind:'target', cardName:d.name, effectTarget:effect.target, targets };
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
    this.choice = null;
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
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.hand.includes(instanceId)) return { ok:false, error:'手牌中没有这张卡' };
    const d = def(inst);
    let cost = hasKw(inst,'可变消耗') ? (inst.mirrorCost ?? 0) : (d.cost ?? 0);
    if (p.crystal < cost) return { ok:false, error:'结晶不足' };
    p.crystal -= cost;
    p.hand = p.hand.filter(id => id !== instanceId);
    p.handOrder = p.handOrder.filter(id => id !== instanceId);
    const isSecret = hasKw(inst,'奥秘');
    this.pushEvent('play', { playerId, instanceId, defId: inst.defId, cardType:d.type,
      isSecret, name:d.name, target });
    this.pushLog(`${p.name} 打出 ${d.name}。`);

    if (d.type === 'soldier' || d.type === 'building' || d.type === 'equipment') {
      if (d.type === 'soldier' && p.soldiers.length >= this.config.maxSoldiers) return { ok:false, error:'士兵区已满' };
      if (d.type === 'building' && p.buildings.length >= this.config.maxBuildings) return { ok:false, error:'建筑区已满' };
      this.enterBattle(p, inst, 'placed');
      this.pushEvent('deploy', { playerId, instanceId });
      // 战吼（含回响计数）
      if (hasKw(inst,'战吼')) this.triggerBattlecry(p, inst);
    } else if (d.type === 'spell') {
      const effect = d.effect || this.inferEffect(inst);
      // 注能：作用于下一张法术的所有数值
      const bonus = p.enchantment;
      p.enchantment = 0; // 触发即清空
      this.applyEffectList(p, effect, target, index, bonus, true);
      // 记录上一张法术效果（供镜中故我复制）
      if (effect && !Array.isArray(effect) && effect.kind !== 'mirrorSpell') p.lastSpellEffect = { ...effect };
      this.pushEvent('spellEffect', { playerId, instanceId, target });
      this.discardCard(inst);
      this.pushEvent('toDiscard', { instanceId });
    }
    // 镜中故我：记录本次法术的消耗（供后续镜中故我使用）
    if (d.type === 'spell') {
      for (const c of p.hand.map(id => this.cardInstance(id)).filter(Boolean))
        if (hasKw(c,'可变消耗')) c.mirrorCost = d.cost;
    }
    this.checkDeaths();
    return { ok:true };
  }

  enterBattle(p, inst, source) {
    inst.entrySource = source;
    inst.canAttackTurn = this.round + 1;
    const passive = def(inst).passive || {};
    if (hasKw(inst,'冲锋') || passive.charge || hasKw(inst,'突袭') || passive.rush) inst.canAttackTurn = this.round;
    inst.attackUsedThisTurn = false;
    inst.extraActions = (hasKw(inst,'连击') || passive.combo) ? 1 : 0;
    if (def(inst).type === 'soldier' || def(inst).type === 'token') {
      p.soldiers.push(inst);
      if (hasKw(inst,'嘲讽') || passive.taunt) inst.taunt = true;
      if (hasKw(inst,'圣盾') || passive.holyShield) inst.holyShield = passive.holyShield || 1;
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
      if (passive.cannotAttack || passive.noDraw) inst.cannotAttack = true;
      if (passive.secret) inst.secretRevealed = false;
      if (passive.escalatingDamage) inst.escalateN = 1;
      if (passive.holyShield > 1) inst.holyShield = passive.holyShield;
    } else if (def(inst).type === 'building') p.buildings.push(inst);
    else if (def(inst).type === 'equipment') {
      const old = p.equipment[inst.slot];
      if (old) this.discardCard(old);
      p.equipment[inst.slot] = inst;
    }
  }

  triggerBattlecry(p, inst) {
    const d = def(inst);
    // 优先用新的 triggers 系统
    if (d.triggers?.battlecry) {
      const ts = this.validTargets(p, 'unit_or_hero');
      this.trigger('battlecry', inst, { target: ts[0] || null });
    } else {
      // 兼容旧 effect 字段
      const effect = d.effect || this.inferEffect(inst);
      let target = null;
      if (effect?.target) { const ts = this.validTargets(p, effect.target); target = ts[0] || null; }
      const times = hasKw(inst,'回响') ? (inst.resonanceUses + 1) : 1;
      if (hasKw(inst,'回响')) inst.resonanceUses += 1;
      let n = times;
      if (p.battlecryDouble) { n *= 2; p.battlecryDouble = false; }
      for (let i = 0; i < n; i++) this.resolveEffect(p, effect, target, null, 0, false);
    }
    if (hasKw(inst,'命运改写')) inst.immortalPending = true;
  }

  applyEffectList(p, effect, target, index, bonus = 0, isSpell = false) {
    if (!effect) return;
    if (Array.isArray(effect)) { for (const e of effect) this.resolveEffect(p, e, target, index, bonus, isSpell); }
    else this.resolveEffect(p, effect, target, index, bonus, isSpell);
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
    if (NEW_KINDS.includes(effect.kind)) {
      applyEffects(this, p, [effect], { target, source: p.__source || null, isSpell, bonus });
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
      case 'freeze': { const i=this.cardInstance(target?.instanceId); if(i) i.frozen = effect.turns||1; break; }
      case 'silence': {
        const i=this.cardInstance(target?.instanceId);
        if(i){ i.keywords=[]; i.holyShield=0; i.resist=0; i.reborn=false; if(i.secretRevealed===false) i.secretRevealed=true; }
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
      case 'bottomPick': this.draw(p, 1); break; // 简化：探底≈摸1张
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
          this.instantKill(i); this.pushEvent('remove',{instanceId:i.instanceId});
        }
        break;
      }
      case 'setMaxHp1': { const i=this.cardInstance(target?.instanceId); if(i){i.maxHp=1;i.hp=Math.min(i.hp,1);} break; }
      case 'mirrorSpell': { // 简化：视为上一张法术的伤害效果（记忆在 p.lastSpellEffect）
        const eff=p.lastSpellEffect; if(eff) this.resolveEffect(p,eff,target,index,bonus,isSpell);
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
        for(const pl of this.players) for(const s of [...pl.soldiers]){this.instantKill(s);this.pushEvent('remove',{instanceId:s.instanceId});}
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
        // 简化：对所有其他单位造成1点伤害
        for(const pl of this.players) for(const s of [...pl.soldiers]) this.dealDamage({amount:1,source:{type:'spell',playerId:p.id},target:{type:'unit',instanceId:s.instanceId},tags:{},fromSpell:true});
        break;
      }
    }
  }

  // ---------- 攻击 ----------
  attack(playerId, attackerId, target) {
    if (this.over || this.pending) return { ok:false, error:'当前无法攻击' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    if (!target) return { ok:false, error:'没有目标' };
    if (target.type === 'hero' && target.playerId === playerId) return { ok:false, error:'不能攻击自己' };
    const a = this.cardInstance(attackerId);
    if (!a || this.ownerOf(a)?.id !== playerId) return { ok:false, error:'不是你的单位' };
    if (!p.soldiers.includes(a)) return { ok:false, error:'士兵不在战场上' };
    if (a.frozen > 0 || a.dormant > 0) return { ok:false, error:'该士兵无法行动' };
    if (a.stealth) { a.stealth = false; this.pushEvent('reveal', { instanceId:a.instanceId }); }
    // 嘲讽校验
    const foe = this.players.find(x => x.id === target.playerId) || this.ownerOf(this.cardInstance(target.instanceId));
    if (foe) {
      const taunters = foe.soldiers.filter(s => s.taunt);
      if (taunters.length) {
        if (target.type === 'hero' || !taunters.some(s => s.instanceId === target.instanceId))
          return { ok:false, error:'必须先攻击带嘲讽的单位' };
      }
    }
    if (this.round < (a.canAttackTurn || 0)) return { ok:false, error:'该士兵还不能攻击' };
    if (a.attackUsedThisTurn && a.extraActions <= 0) return { ok:false, error:'该士兵本回合已行动' };
    if (hasKw(a,'剧毒') && !a.poisonUsed && target.type === 'unit') {
      a.poisonUsed = true;
      this.instantKill(this.cardInstance(target.instanceId));
      this.pushEvent('poison', { attackerId, targetId:target.instanceId });
    } else {
      // 风怒：一次行动打多下，每下独立反击；连击：两次独立行动
      const hits = hasKw(a,'超级风怒') ? 3 : hasKw(a,'风怒') ? 2 : 1;
      for (let h = 0; h < hits; h++) {
        this.pushEvent('attackHit', { attackerId, target, hit:h, total:hits });
        this.dealDamage({ amount:a.attack||0,
          source:{ type:'unit', instanceId:a.instanceId }, target, tags:{} });
      }
      // 横扫：左右 N 张受相同伤害，只有中间反击（在 dealDamage 中反击已由主目标触发）
      for (const kw of ['横扫I','横扫II']) if (hasKw(a,kw)) {
        const n = kw === '横扫I' ? 1 : 2;
        this.splash(a, target, n);
      }
    }
    if (a.attackUsedThisTurn) {
      // 额外行动（连击）：消耗一次 extraActions
      a.extraActions -= 1;
    } else {
      // 第一次正常行动：不消耗 extraActions（它代表额外次数）
      a.attackUsedThisTurn = true;
    }
    this.checkDeaths();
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
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.buildings.includes(inst)) return { ok:false, error:'建筑不在场上' };
    inst.durability -= 1;
    if (inst.durability <= 0) { p.buildings = p.buildings.filter(c => c !== inst); this.discardCard(inst); }
    const d = def(inst);
    const effect = d.effect || this.inferEffect(inst);
    this.resolveEffect(p, effect, target, null, 0, false);
    return { ok:true };
  }

  // ---------- 技能（主动能力） ----------
  useSkill(playerId, instanceId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.id !== this.currentPlayer.id) return { ok:false, error:'现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || this.ownerOf(inst)?.id !== playerId) return { ok:false, error:'不是你的单位' };
    const d = def(inst);
    if (!d.skill) return { ok:false, error:'该单位没有技能' };
    // 频率：如"每两个你的回合限一次"=> freq=2
    if (inst.skillUsedRound >= 0 && this.turnCount - inst.skillUsedRound < (d.skill.freq||1))
      return { ok:false, error:'技能尚未就绪' };
    if (p.crystal < (d.skill.cost||0)) return { ok:false, error:'结晶不足' };
    p.crystal -= d.skill.cost||0;
    inst.skillUsedRound = this.turnCount;
    this.pushEvent('skill', { instanceId, effect:d.skill.effect });
    this.pushLog(`${p.name} 使用 ${d.name} 的技能。`);
    return { ok:true };
  }

  // ---------- 结束回合 ----------
  endTurn(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.id !== this.currentPlayer.id || this.over) return { ok:false, error:'现在不是你的回合' };
    // 当前玩家场上单位：回合结束触发
    for (const s of [...p.soldiers]) this.trigger('turnEnd', s, {});
    // 全局状态递减（冻结/休眠/不屈/焚烧）
    for (const pl of this.players) {
      for (const s of [...pl.soldiers]) {
        if (s.frozen > 0) s.frozen -= 1;
        if (s.dormant > 0) s.dormant -= 1;
        if (s.undyingTurns > 0) { s.undyingTurns -= 1; if (s.undyingTurns === 0 && s.hp <= 0) { /* 不屈结束进弃牌 */ } }
        if (s.infection > 0) { s.hp -= 4 * s.infection; this.pushEvent('burn', { instanceId:s.instanceId }); }
      }
    }
    while (p.hand.length > this.config.handLimit) {
      const oldest = p.handOrder.find(id => p.hand.includes(id)) || p.hand[0];
      const inst = this.cardInstance(oldest);
      p.hand = p.hand.filter(id => id !== oldest);
      p.handOrder = p.handOrder.filter(id => id !== oldest);
      if (inst) this.discardCard(inst);
    }
    const prev = this.current;
    this.advanceTurn();
    this.turnCount += 1;
    if (this.current <= prev) this.round += 1;
    const np = this.currentPlayer;
    if (this.round >= 2) this.draw(np, 2);
    this.refill(np, this.round);
    for (const s of np.soldiers) { s.attackUsedThisTurn = false; s.extraActions = hasKw(s,'连击') ? 1 : 0; }
    // 新回合玩家场上单位：回合开始触发
    for (const s of [...np.soldiers]) this.trigger('turnStart', s, {});
    this.checkDeaths();
    this.checkReshuffle();
    this.pushLog(`轮到 ${np.name}（第${this.round}轮）。`);
    return { ok:true };
  }
  // ============ 视图 ============
  viewFor(playerId, spectator = false) {
    const isSecretHidden = (inst) => !inst.secretRevealed && hasKw(inst, '奥秘') && this.ownerOf(inst)?.id !== playerId;
    const cv = (inst) => {
      const hid = isSecretHidden(inst);
      const d = def(inst);
      return {
        instanceId: inst.instanceId, defId: hid ? 'secret_hidden' : inst.defId,
        name: hid ? '奥秘' : d.name, secretHidden: hid,
        hp: hid ? null : inst.hp, armor: hid ? null : inst.armor,
        holyShield: hid ? null : inst.holyShield, resist: hid ? null : inst.resist,
        durability: inst.durability, cost: hid ? null : d.cost,
        keywords: hid ? [] : inst.keywords,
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
