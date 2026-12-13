import { CARD_BY_ID, CARDS } from './cards.js';
import { createRng, shuffle } from './rng.js';

let nextInstanceId = 1;
export function makeInstance(defId) {
  const d = CARD_BY_ID[defId] || {};
  return {
    instanceId: `c${nextInstanceId++}`,
    defId,
    hp: d.type === 'soldier' ? (d.hp ?? 0) : null,
    attack: d.attack ?? null,
    armor: d.armor ?? 0,
    durability: d.durability ?? null,
    poisonUsed: false,
    secretRevealed: false,
    attackUsedThisTurn: false,
    canAttackTurn: null,
    entrySource: null,
  };
}

function def(inst) { return CARD_BY_ID[inst.defId] || {}; }

export const DEFAULT_CONFIG = {
  initialHp: 30,
  maxSoldiers: 10,
  maxBuildings: 3,
  handLimit: 20,
  reshuffleThreshold: 100,
  deckCopies: 30,
  blockWindowMs: 10_000,
  turnSeconds: 90,
};

export class Game {
  constructor({ config = {}, seed = Date.now(), players = [] } = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.initialHp = this.config.initialHp;
    this.rng = createRng(seed);
    this.players = players.map((p, i) => ({
      id: p.id, name: p.name || `玩家${i + 1}`,
      hp: this.initialHp, alive: true, connected: true,
      manaBox: 10, manaQuota: 0, mana: 0,
      seatIndex: i,          // 出牌座位顺序（用于首轮后手补偿）
      appliedBonus: 0,       // 已逐步发放的魔盒加成
      hand: [], handOrder: [],
      soldiers: [], buildings: [], equipment: {},
      noDrawFlag: false, spectator: false,
      deathChoice: null,
    }));
    // 全桌共用牌库：Demo 用演示卡表重复铺满到约 500 张，便于体验洗回阈值。
    const pool = [];
    for (let i = 0; i < this.config.deckCopies; i++) for (const c of CARDS) pool.push(makeInstance(c.id));
    this.deck = shuffle(pool, this.rng); // 末端为顶
    this.discard = [];
    this.removed = [];
    this.current = 0;
    this.round = 1;
    this.phase = 'action';
    this.turnDeadline = null;
    this.pending = null;
    this.choice = null;
    this.events = [];
    this.log = [];
    this.over = false;
    this.winner = null;
  }

  pushLog(text) { this.log.push({ t: Date.now(), text }); if (this.log.length > 300) this.log.shift(); }
  pushEvent(type, data = {}) { this.events.push({ type, ...data }); }
  beginEvents() { this.events = []; }

  get currentPlayer() { return this.players[this.current]; }

  // 首轮后手补偿：第2个出牌 +1，第3个 +2，第4个及以后 +3
  seatBonus(p) { return Math.min(p.seatIndex, 3); }

  // 魔能按“轮次”刷新：同轮所有玩家基础值相同；魔盒每轮多发放1点，逐步涨到上限
  refillMana(p, round) {
    // 魔盒加成逐步发放：向 (manaBox - 10) 靠近，每轮 1 点
    const target = p.manaBox - 10;
    if (p.appliedBonus < target) p.appliedBonus += 1;
    else if (p.appliedBonus > target) p.appliedBonus -= 1;

    const base = Math.min(3 + (round - 1), 10); // 第1轮3…第8轮10，之后固定10
    if (round === 1) {
      // 首轮：基础3 + 后手补偿（上限为当前魔盒数）
      p.manaQuota = Math.min(3 + this.seatBonus(p), p.manaBox);
    } else {
      p.manaQuota = base + p.appliedBonus;
    }
    p.mana = p.manaQuota;
  }

  draw(p, n = 1) {
    let drawn = 0;
    const cards = [];
    for (let i = 0; i < n; i++) {
      if (p.noDrawFlag || this.deck.length === 0) break;
      const c = this.deck.pop();
      p.hand.push(c.instanceId);
      p.handOrder.push(c.instanceId);
      cards.push(c.instanceId);
      drawn++;
    }
    if (cards.length) this.pushEvent('draw', { playerId: p.id, cards });
    return drawn;
  }

  cardById(instanceId) {
    for (const p of this.players) {
      if (p.hand.includes(instanceId)) return { owner: p, inst: this.findCard(instanceId) };
      for (const zone of [p.soldiers, p.buildings, Object.values(p.equipment).filter(Boolean)]) {
        const f = zone.find(c => c.instanceId === instanceId);
        if (f) return { owner: p, inst: f };
      }
    }
    const f = this.discard.find(c => c.instanceId === instanceId) || this.deck.find(c => c.instanceId === instanceId);
    return f ? { owner: null, inst: f } : null;
  }

  findCard(instanceId) {
    return [...this.deck, ...this.discard, ...this.removed].find(c => c.instanceId === instanceId)
      || this._allCards().find(c => c.instanceId === instanceId);
  }

  _allCards() {
    const out = [];
    for (const p of this.players) {
      for (const id of p.hand) { const c = this._findInstance(id); if (c) out.push(c); }
      out.push(...p.soldiers, ...p.buildings, ...Object.values(p.equipment).filter(Boolean));
    }
    return out;
  }

  _findInstance(id) {
    // 手牌里的实例对象仍存在于 deck/discard 数组之外；用一个全局索引兜底。
    return this._index?.get(id) || null;
  }

  buildIndex() {
    this._index = new Map();
    for (const c of [...this.deck, ...this.discard, ...this.removed]) this._index.set(c.instanceId, c);
    for (const p of this.players) {
      for (const id of p.hand) { const c = this._index.get(id); if (c) continue; }
      // 实例从牌库移入手牌后对象引用仍在 _index 中，因此这里不需要额外处理。
    }
  }

  // 用实例对象引用而非重新查找，避免索引同步问题
  cardInstance(instanceId) { return this._index?.get(instanceId) || null; }

  start() {
    this.buildIndex();
    for (const p of this.players) { this.draw(p, 5); this.refillMana(p, 1); }
    this.pushLog('对局开始：每人起手5张，首轮不额外摸牌，魔能按座位3~6点（后手补偿）。');
  }

  discardCard(inst) {
    this.discard.push(inst);
  }

  removeCard(inst) {
    this.removed.push(inst);
    inst.zone = 'removed';
  }

  enterBattle(p, inst, source) {
    inst.entrySource = source;
    inst.attackUsedThisTurn = false;
    inst.canAttackTurn = (source === 'placed' || source === 'summoned')
      ? (this.round + 1) : this.round;
    if (def(inst).keywords?.includes('charge')) inst.canAttackTurn = this.round;
    if (def(inst).keywords?.includes('rush')) inst.canAttackTurn = this.round;
    const d = def(inst);
    if (d.type === 'soldier') {
      p.soldiers.push(inst);
      if (source === 'placed' && d.keywords?.includes('battlecry_draw')) this.draw(p, 1);
    } else if (d.type === 'building') {
      p.buildings.push(inst);
    } else if (d.type === 'equipment') {
      const old = p.equipment[d.slot];
      if (old) this.discardCard(old);
      p.equipment[d.slot] = inst;
    }
  }

  checkDeckReshuffle() {
    if (this.deck.length <= this.config.reshuffleThreshold && this.discard.length > 0) {
      this.deck = [...this.deck, ...shuffle(this.discard, this.rng)];
      this.discard = [];
      this.pushLog('牌库不足100张，弃牌堆全部洗回牌库底部。');
    }
  }

  // ---------- 伤害结算管线 ----------
  // tags: normal / true / absoluteTrue / instantKill
  dealDamage({ amount, source, target, tags = {}, fromSpell = false }) {
    const result = { blocked: false, revealed: false, killed: false, removed: false, amount };
    const targetPlayer = target.type === 'hero' ? this.players.find(p => p.id === target.playerId) : null;
    const targetInst = target.type === 'unit' ? this.cardInstance(target.instanceId) : null;
    const srcInst = source.type === 'unit' ? this.cardInstance(source.instanceId) : null;

    // 秒杀
    if (tags.instantKill) {
      if (!targetInst) return result;
      this.instantKill(targetInst);
      return result;
    }
    // 绝对真伤：绕过护甲、圣盾、格挡、折映等
    if (tags.absoluteTrueDamage) {
      if (targetInst) this.damageDirect(targetInst, amount, true);
      else if (targetPlayer) targetPlayer.hp -= amount;
      this.checkDeaths();
      return result;
    }
    // 圣盾：免疫首次伤害
    if (targetInst?.holyShield) {
      targetInst.holyShield = false;
      this.pushLog('圣盾抵消了一次伤害。');
      return result;
    }
    // 格挡响应窗口（只有单位自身有格挡词条，玩家本体不能格挡）
    if (targetInst && def(targetInst).keywords?.includes('block') && !tags.noBlock) {
      this.pending = {
        type: 'block', defenderId: this.ownerOf(targetInst)?.id,
        targetInstanceId: target.instanceId, damage: { amount, source, target, tags },
        srcInstId: source.instanceId || null, fromSpell,
      };
      this.pushLog('格挡响应窗口：10秒内可消耗1魔能格挡。');
      return result; // 等响应
    }
    this.applyDamageFinal({ amount, target, targetInst, targetPlayer, source, srcInst, fromSpell, tags, result });
    return result;
  }

  resolveBlock(accepted) {
    const p = this.pending;
    if (!p || p.type !== 'block') return;
    const defender = this.players.find(x => x.id === p.defenderId);
    this.pending = null;
    const targetInst = this.cardInstance(p.targetInstanceId);
    const dmg = p.damage;
    if (accepted && defender && defender.mana >= 1 && targetInst) {
      defender.mana -= 1;
      this.pushLog(`${defender.name} 消耗1魔能格挡了伤害。`);
      return;
    }
    const targetPlayer = dmg.target.type === 'hero' ? this.players.find(x => x.id === dmg.target.playerId) : null;
    const srcInst = dmg.source.instanceId ? this.cardInstance(dmg.source.instanceId) : null;
    this.applyDamageFinal({
      amount: dmg.amount, target: dmg.target, targetInst, targetPlayer,
      source: dmg.source, srcInst, fromSpell: p.fromSpell, tags: dmg.tags, result: {}
    });
  }

  applyDamageFinal({ amount, targetInst, targetPlayer, source, srcInst, fromSpell, tags, result }) {
    // 折映
    if (!tags.trueDamage && !tags.absoluteTrueDamage && targetInst) {
      const fold = this.foldValue(targetInst);
      if (fold > 0) { amount = Math.max(0, amount - fold); this.pushLog(`折映减少${fold}点伤害。`); }
    }
    // 护甲
    if (!tags.trueDamage && !tags.absoluteTrueDamage && targetInst) {
      if (targetInst.armor > 0) {
        const absorbed = Math.min(targetInst.armor, amount);
        targetInst.armor -= absorbed; amount -= absorbed;
      }
    } else if (!tags.trueDamage && !tags.absoluteTrueDamage && targetPlayer) {
      const armor = targetPlayer.equipment.armor ? (def(targetPlayer.equipment.armor).equipArmor || 0) : 0;
      if (armor > 0) {
        const absorbed = Math.min(armor, amount);
        amount -= absorbed;
        targetPlayer.equipment.armor.durability -= 1;
        if (targetPlayer.equipment.armor.durability <= 0) {
          const broken = targetPlayer.equipment.armor;
          delete targetPlayer.equipment.armor;
          this.discardCard(broken);
        }
      }
    }
    // 玩家护甲简化：每点护甲挡1点，消耗耐久
    if (targetPlayer) targetPlayer.hp -= amount;
    if (targetInst) this.damageDirect(targetInst, amount, false);
    // 反击：来自单位/英雄的攻击，且不是法术；被反击者不再反击
    if (!fromSpell && targetInst && !tags.counter) {
      const atk = def(targetInst).attack || 0;
      if (atk > 0) {
        const counterTarget = source.type === 'hero'
          ? { type: 'hero', playerId: source.playerId }
          : { type: 'unit', instanceId: source.instanceId };
        const srcName = source.type === 'hero' ? '英雄' : (def(srcInst)?.name || '单位');
        this.pushLog(`${def(targetInst).name} 反击 ${srcName}，造成${atk}点普通伤害。`);
        this.dealDamage({
          amount: atk, source: { type: 'unit', instanceId: targetInst.instanceId },
          target: counterTarget,
          tags: { normal: true, counter: true, noBlock: true }
        });
      }
    }
    this.checkDeaths();
  }

  damageDirect(inst, amount) {
    inst.hp -= amount;
    // 攻击奥秘单位扣血但不揭示（除非打死，checkDeaths 处理）
  }

  foldValue(inst) {
    const k = (def(inst).keywords || []).find(x => x.startsWith('fold_'));
    return k ? Number(k.split('_')[1]) : 0;
  }

  instantKill(inst) {
    this.pushEvent('remove', { instanceId: inst.instanceId, reason: 'instantKill' });
    this.removeCard(inst);
    this.removeFromZones(inst);
    this.pushLog(`${def(inst).name} 被秒杀，移出对战。`);
  }

  removeFromZones(inst) {
    for (const p of this.players) {
      p.soldiers = p.soldiers.filter(c => c !== inst);
      p.buildings = p.buildings.filter(c => c !== inst);
      for (const slot of Object.keys(p.equipment)) if (p.equipment[slot] === inst) delete p.equipment[slot];
      p.hand = p.hand.filter(id => id !== inst.instanceId);
    }
    this.discard = this.discard.filter(c => c !== inst);
  }

  checkDeaths() {
    for (const p of this.players) {
      if (!p.alive) continue;
      for (const inst of [...p.soldiers]) {
        if (inst.hp <= 0) {
          if (inst.secretRevealed === false && def(inst).keywords?.includes('secret')) inst.secretRevealed = true;
          p.soldiers = p.soldiers.filter(c => c !== inst);
          this.discardCard(inst);
          this.pushEvent('death', { instanceId: inst.instanceId, playerId: p.id });
          this.pushEvent('toDiscard', { instanceId: inst.instanceId });
          // 亡语等效果以后加
          this.pushLog(`${def(inst).name} 阵亡，进入弃牌堆。`);
        }
      }
      for (const inst of [...p.buildings]) {
        if (typeof inst.hp === 'number' && inst.hp <= 0) {
          p.buildings = p.buildings.filter(c => c !== inst);
          this.discardCard(inst);
          this.pushEvent('toDiscard', { instanceId: inst.instanceId });
        }
      }
      if (p.hp <= 0 && p.alive) {
        p.alive = false;
        p.hp = 0;
        this.pushLog(`${p.name} 死亡，等待选择归顺/不屈。`);
        // Demo 自动归顺，避免卡住
        this.applyDeathChoice(p, 'surrender');
      }
    }
    this.checkWin();
  }

  applyDeathChoice(p, choice) {
    p.deathChoice = choice;
    const cards = [...p.hand.map(id => this.cardInstance(id)).filter(Boolean), ...p.soldiers, ...p.buildings, ...Object.values(p.equipment).filter(Boolean)];
    for (const inst of cards) {
      if (choice === 'surrender') this.discardCard(inst);
      else this.removeCard(inst);
    }
    p.hand = []; p.soldiers = []; p.buildings = []; p.equipment = {};
  }

  // 玩家中途离开对局：按“不屈”处理（其卡移出对战），并判定胜负
  playerLeave(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || this.over) return { ok: false };
    p.alive = false;
    p.hp = 0;
    this.applyDeathChoice(p, 'defiant'); // 不屈：卡移出对战
    this.pushEvent('leave', { playerId: p.id, name: p.name });
    this.pushLog(`${p.name} 离开了对局，其卡牌移出对战。`);
    // 若离开的是当前回合玩家，推进到下一个存活玩家
    if (this.currentPlayer?.id === playerId) this.advanceTurn();
    this.checkWin();
    return { ok: true };
  }

  // 仅判定胜利（不处理单位死亡）
  checkWin() {
    if (this.over) return;
    const alive = this.players.filter(p => p.alive);
    if (alive.length <= 1) {
      this.over = true;
      this.winner = alive[0]?.id || null;
      this.pushLog('对局结束！');
      this.pushEvent('gameOver', { winnerId: this.winner });
    }
  }

  // 推进到下一个存活玩家（不含摸牌/刷魔能等回合开始逻辑，仅供离场切回合用）
  advanceTurn() {
    let next = (this.current + 1) % this.players.length;
    let guard = 0;
    while (!this.players[next].alive && guard++ < this.players.length) next = (next + 1) % this.players.length;
    this.current = next;
  }

  // ---------- 玩家动作 ----------
  // 准备出牌：若卡牌需要选目标/选底牌，进入选择阶段（不扣魔能、不移出手牌）
  preparePlay(playerId, instanceId) {
    if (this.over || this.choice || this.pending) return { ok: false, error: '当前无法出牌' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok: false, error: '现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.hand.includes(instanceId)) return { ok: false, error: '手牌中没有这张卡' };
    const d = def(inst);
    if (p.mana < d.cost) return { ok: false, error: '魔能不足' };
    if (d.type === 'spell' && d.effect?.kind === 'bottom_pick') {
      if (this.deck.length === 0) return { ok: false, error: '牌库为空，探底无法使用' };
      const count = Math.min(d.effect.count, this.deck.length);
      this.choice = { playerId, instanceId, kind: 'bottom_pick', cardName: d.name,
        cards: this.deck.slice(0, count).map(c => this.cardViewRaw(c)) };
      return { ok: true, needsChoice: true };
    }
    if (d.type === 'spell' && d.effect?.target) {
      const targets = this.validTargets(p, d.effect.target);
      if (targets.length === 0) return { ok: false, error: '没有合法目标，无法打出' };
      this.choice = { playerId, instanceId, kind: 'target', cardName: d.name,
        effectTarget: d.effect.target, targets };
      return { ok: true, needsChoice: true };
    }
    return this.playCard(playerId, instanceId, null, null);
  }

  cardViewRaw(inst) {
    const d = def(inst);
    return { instanceId: inst.instanceId, defId: d.id, name: d.name, text: d.text,
      attack: d.attack, hp: inst.hp, armor: inst.armor, cost: d.cost, type: d.type };
  }

  validTargets(p, kind) {
    const out = [];
    for (const pl of this.players) {
      if (!pl.alive) continue;
      if ((kind === 'unit_or_hero') && pl.id !== p.id) {
        out.push({ type: 'hero', playerId: pl.id, name: `${pl.name}（英雄）` });
      }
      if (kind === 'friendly_unit_or_self' && pl.id === p.id) {
        out.push({ type: 'hero', playerId: pl.id, name: `${pl.name}（自己）` });
      }
      for (const inst of [...pl.soldiers, ...pl.buildings]) {
        if (kind === 'enemy_secret') {
          if (pl.id === p.id) continue;
          if (!inst.secretRevealed && def(inst).keywords?.includes('secret')) out.push({ type:'unit', instanceId:inst.instanceId, name: def(inst).name });
          continue;
        }
        if (kind === 'friendly_unit_or_self' && pl.id !== p.id) continue;
        out.push({ type: 'unit', instanceId: inst.instanceId, name: `${def(inst).name}${pl.id === p.id ? '（己方）' : ''}` });
      }
    }
    return out;
  }

  cancelPlay(playerId) {
    if (this.choice?.playerId !== playerId) return { ok: false, error: '没有待确认的选择' };
    this.choice = null;
    return { ok: true };
  }

  confirmPlay(playerId, target, choice) {
    const c = this.choice;
    if (!c || c.playerId !== playerId) return { ok: false, error: '没有待确认的选择' };
    this.choice = null;
    return this.playCard(playerId, c.instanceId, target, choice);
  }

  playCard(playerId, instanceId, target = null, choice = null) {
    if (this.over) return { ok: false, error: '对局已结束' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok: false, error: '现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.hand.includes(instanceId)) return { ok: false, error: '手牌中没有这张卡' };
    const d = def(inst);
    if (p.mana < d.cost) return { ok: false, error: '魔能不足' };

    p.mana -= d.cost;
    p.hand = p.hand.filter(id => id !== instanceId);
    p.handOrder = p.handOrder.filter(id => id !== instanceId);
    this.pushLog(`${p.name} 打出 ${d.name}。`);
    // 出牌动画事件：所有玩家看到牌从出牌者方向飞到牌桌中央
    this.pushEvent('play', { playerId: p.id, instanceId, defId: inst.defId,
      cardType: d.type, isSecret: !!d.keywords?.includes('secret'), name: d.name, target });

    if (d.type === 'soldier' || d.type === 'building' || d.type === 'equipment') {
      if (d.type === 'soldier' && p.soldiers.length >= this.config.maxSoldiers) return { ok: false, error: `士兵区已满（上限${this.config.maxSoldiers}）` };
      if (d.type === 'building' && p.buildings.length >= this.config.maxBuildings) return { ok: false, error: `建筑区已满（上限${this.config.maxBuildings}）` };
      this.enterBattle(p, inst, 'placed');
      this.pushEvent('deploy', { playerId: p.id, instanceId, zone: d.type === 'soldier' ? 'soldier' : d.type === 'building' ? 'building' : 'equipment', slot: d.slot });
    } else if (d.type === 'spell') {
      this.resolveSpell(p, inst, d.effect, target, choice);
      this.pushEvent('spellEffect', { playerId: p.id, instanceId, target });
      this.discardCard(inst);
      this.pushEvent('toDiscard', { instanceId });
    }
    this.checkDeaths();
    return { ok: true };
  }

  resolveSpell(p, inst, effect, target, choice) {
    switch (effect.kind) {
      case 'damage': {
        const t = this.resolveTarget(p, target, effect.target);
        if (!t) return;
        this.dealDamage({
          amount: effect.amount, source: { type: 'spell', playerId: p.id },
          target: t, tags: effect.damageType === 'absolute_true' ? { absoluteTrueDamage: true } : { trueDamage: false }
        });
        break;
      }
      case 'instant_kill': {
        const t = this.resolveTarget(p, target, 'unit');
        if (t?.type === 'unit') this.instantKill(this.cardInstance(t.instanceId));
        break;
      }
      case 'draw': this.draw(p, effect.amount); break;
      case 'heal': {
        const t = this.resolveTarget(p, target, effect.target);
        if (!t) return;
        if (t.type === 'hero') { const hp = this.players.find(x => x.id === t.playerId); hp.hp = Math.min(this.initialHp, hp.hp + effect.amount); }
        else { const inst = this.cardInstance(t.instanceId); if (inst) inst.hp = Math.min(def(inst).hp || 0, inst.hp + effect.amount); }
        break;
      }
      case 'mana_box': p.manaBox += effect.amount; break;
      case 'bottom_pick': {
        const bottom = this.deck.slice(0, effect.count);
        if (bottom.length === 0) return;
        const idx = typeof choice === 'number' ? Math.max(0, Math.min(bottom.length - 1, choice)) : 0;
        const chosen = bottom[idx];
        this.deck = this.deck.filter(c => c !== chosen);
        p.hand.push(chosen.instanceId); p.handOrder.push(chosen.instanceId);
        break;
      }
      case 'reveal_secret': {
        const t = this.resolveTarget(p, target, 'enemy_secret');
        if (t?.type === 'unit') { const inst = this.cardInstance(t.instanceId); if (inst) inst.secretRevealed = true; }
        break;
      }
      case 'gain_mana': p.mana += effect.amount; break;
    }
  }

  resolveTarget(p, target, kind) {
    if (!target) return null;
    if (target.type === 'hero') {
      const hp = this.players.find(x => x.id === target.playerId);
      if (hp && hp.id !== p.id && hp.alive) return { type: 'hero', playerId: hp.id };
      if (kind.includes('friendly') && hp?.id === p.id) return { type: 'hero', playerId: hp.id };
      return null;
    }
    if (target.type === 'unit') {
      const inst = this.cardInstance(target.instanceId);
      if (!inst) return null;
      const owner = this.ownerOf(inst);
      if (!owner) return null;
      if (kind === 'enemy_secret' && owner.id === p.id) return null;
      if (kind === 'friendly_unit_or_self' && owner.id !== p.id) return null;
      return { type: 'unit', instanceId: inst.instanceId };
    }
    return null;
  }

  ownerOf(inst) {
    for (const p of this.players) {
      if (p.hand.includes(inst.instanceId) || p.soldiers.includes(inst) || p.buildings.includes(inst) || Object.values(p.equipment).includes(inst)) return p;
    }
    return null;
  }

  attack(playerId, attackerId, target) {
    if (this.over || this.pending) return { ok: false, error: '当前无法攻击' };
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok: false, error: '现在不是你的回合' };
    // 目标必须是敌方：不能攻击自己或己方单位
    if (!target) return { ok: false, error: '没有目标' };
    if (target.type === 'hero' && target.playerId === playerId) return { ok: false, error: '不能攻击自己' };
    if (target.type === 'unit') {
      const tu = this.cardInstance(target.instanceId);
      if (!tu || this.ownerOf(tu)?.id === playerId) return { ok: false, error: '不能攻击己方单位' };
    }
    const attacker = this.cardInstance(attackerId);
    if (!attacker || this.ownerOf(attacker)?.id !== p.id) return { ok: false, error: '不是你的单位' };

    if (attackerId === 'hero') {
      const weapon = p.equipment.weapon;
      if (!weapon) return { ok: false, error: '玩家没有武器' };
      const atk = def(weapon).equipAttack || 0;
      weapon.durability -= 1;
      if (weapon.durability <= 0) { delete p.equipment.weapon; this.discardCard(weapon); }
      return this.doAttack(p, { type: 'hero', playerId: p.id }, target, atk, false);
    }
    if (!p.soldiers.includes(attacker)) return { ok: false, error: '士兵不在战场上' };
    if (attacker.attackUsedThisTurn) return { ok: false, error: '该士兵本回合已攻击' };
    if (this.round < (attacker.canAttackTurn || 0)) return { ok: false, error: '该士兵还不能攻击' };
    if (def(attacker).keywords?.includes('secret') && !attacker.secretRevealed) return { ok: false, error: '奥秘未揭示，不能攻击' };
    const d = def(attacker);
    if (target.type === 'hero' && d.keywords?.includes('rush')) return { ok: false, error: '突击士兵不能攻击玩家' };
    attacker.attackUsedThisTurn = true;
    this.pushEvent('attack', { attackerId: attackerId === 'hero' ? null : attacker.instanceId,
      attackerPlayerId: p.id, target, isHero: attackerId === 'hero' });
    if (d.keywords?.includes('poison') && !attacker.poisonUsed && target.type === 'unit') {
      attacker.poisonUsed = true;
      this.instantKill(this.cardInstance(target.instanceId));
      return { ok: true };
    }
    return this.doAttack(p, { type: 'unit', instanceId: attacker.instanceId }, target, d.attack || 0, false);
  }

  doAttack(p, source, target, amount, fromSpell) {
    const t = this.resolveTarget(p, target, 'unit_or_hero');
    if (!t) return { ok: false, error: '非法目标' };
    this.dealDamage({ amount, source, target: t, tags: { normal: true } });
    return { ok: true };
  }

  useBuilding(playerId, instanceId, target) {
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.alive || p.id !== this.currentPlayer.id) return { ok: false, error: '现在不是你的回合' };
    const inst = this.cardInstance(instanceId);
    if (!inst || !p.buildings.includes(inst)) return { ok: false, error: '建筑不在场上' };
    const d = def(inst);
    if (d.trigger !== 'manual') return { ok: false, error: '这不是主动建筑' };
    if (inst.secretRevealed === false && d.keywords?.includes('secret')) inst.secretRevealed = true;
    inst.durability -= 1;
    if (inst.durability <= 0) { p.buildings = p.buildings.filter(c => c !== inst); this.discardCard(inst); }
    this.resolveSpell(p, inst, d.effect, target, null);
    return { ok: true };
  }

  endTurn(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.id !== this.currentPlayer.id || this.over) return { ok: false, error: '现在不是你的回合' };
    // 回合结束建筑触发
    for (const b of [...p.buildings]) {
      const d = def(b);
      if (d.trigger === 'turn_end') {
        b.durability -= 1;
        this.resolveSpell(p, b, d.effect, null, null);
        if (b.durability <= 0) { p.buildings = p.buildings.filter(c => c !== b); this.discardCard(b); }
      }
    }
    // 手牌超限处理：Demo 自动从最早摸到的弃起
    while (p.hand.length > this.config.handLimit) {
      const oldest = p.handOrder.find(id => p.hand.includes(id)) || p.hand[0];
      const inst = this.cardInstance(oldest);
      p.hand = p.hand.filter(id => id !== oldest);
      p.handOrder = p.handOrder.filter(id => id !== oldest);
      if (inst) this.discardCard(inst);
    }
    // 下一个存活玩家
    let next = (this.current + 1) % this.players.length;
    let guard = 0;
    while (!this.players[next].alive && guard++ < this.players.length) next = (next + 1) % this.players.length;
    if (next <= this.current) this.round += 1;
    this.current = next;
    const np = this.currentPlayer;
    // 摸牌发生在回合开始前；首轮所有人都不额外摸牌（起手5张已发），第2轮起每回合摸2张
    if (this.round >= 2) this.draw(np, 2);
    this.refillMana(np, this.round);
    // 回合开始建筑触发
    for (const b of [...np.buildings]) {
      const d = def(b);
      if (d.trigger === 'turn_start') {
        b.durability -= 1;
        this.resolveSpell(np, b, d.effect, null, null);
        if (b.durability <= 0) { np.buildings = np.buildings.filter(c => c !== b); this.discardCard(b); }
      }
    }
    // 重置当前回合玩家的士兵主动攻击次数
    for (const s of np.soldiers) s.attackUsedThisTurn = false;
    this.checkDeckReshuffle();
    this.pushLog(`轮到 ${np.name} 的回合（第${this.round}轮）。`);
    return { ok: true };
  }

  viewFor(playerId, spectator = false) {
    const me = this.players.find(p => p.id === playerId);
    const revealSelf = (inst) => {
      const owner = this.ownerOf(inst);
      return !inst.secretRevealed && def(inst).keywords?.includes('secret') && owner?.id !== playerId;
    };
    const cardView = (inst) => {
      const hidden = revealSelf(inst);
      return {
        instanceId: inst.instanceId, defId: inst.defId,
        name: hidden ? '奥秘' : def(inst).name,
        secretHidden: hidden,
        canBeAttacked: def(inst).type === 'building' ? false : true,
        hp: hidden ? null : inst.hp, armor: hidden ? null : inst.armor, durability: hidden ? null : inst.durability,
        cost: hidden ? null : def(inst).cost,
        secretRevealed: !!inst.secretRevealed,
      };
    };
    return {
      over: this.over, winner: this.winner,
      current: this.currentPlayer?.id, round: this.round, phase: this.phase,
      deckCount: this.deck.length, discard: this.discard.map(cardView),
      pending: this.pending ? { type: this.pending.type, defenderId: this.pending.defenderId, deadline: this.pending.deadline } : null,
      choice: this.choice && this.choice.playerId === playerId ? {
        kind: this.choice.kind, cardName: this.choice.cardName,
        targets: this.choice.targets || [], cards: this.choice.cards || [],
      } : null,
      players: this.players.map(p => ({
        id: p.id, name: p.name, hp: p.hp, alive: p.alive,
        mana: p.id === playerId || spectator ? p.mana : p.mana,
        manaBox: p.manaBox, manaQuota: p.manaQuota,
        handCount: p.hand.length,
        hand: p.id === playerId && !spectator ? p.hand.map(id => {
          const inst = this.cardInstance(id); return inst ? cardView(inst) : null;
        }).filter(Boolean) : [],
        soldiers: p.soldiers.map(cardView),
        buildings: p.buildings.map(cardView),
        equipment: Object.fromEntries(Object.entries(p.equipment).map(([k, v]) => [k, cardView(v)])),
      })),
      log: this.log.slice(-30),
      events: this.events.map(e => ({ ...e })),
    };
  }
}
