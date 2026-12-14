// 终末传说 V — 卡牌精确效果定义（生产级，逐批人工精修）
// 每张卡用 triggers / passive / effect 精确描述；引擎按此执行，不依赖文本推断。
//
// 结构：
//   { id, triggers?:{ battlecry:[fx], deathrattle:[fx], turnStart:[fx], turnEnd:[fx],
//                     onAttack:[fx], onDamaged:[fx], onPlay:[fx], onKill:[fx], secret:[fx] },
//     passive?: { taunt, holyShield, resist, reborn, dispelMagic, stealth, windfury, combo, charge, rush, ... },
//     effect?: [fx]  // 法术立即效果
//   }
// fx = { kind, ...params }，执行器见 effects.js

export const CARD_DEFS = {
  // ============ 第 1 批（冰元素 ~ 飓风）============
  'v_ice_elemental': {
    triggers: { battlecry: [{ kind:'freeze', target:'enemy', count:1 }] },
  },
  'v_fire_elemental': {
    triggers: { battlecry: [{ kind:'damage', amount:6, target:'enemy' }] },
  },
  'v_healing_potion': {
    effect: [
      { kind:'healSelf', amount:10 },
      { kind:'draw', amount:2 },
    ],
  },
  'v_lock': {
    effect: [{ kind:'setMaxHp1', target:'enemy' }],
  },
  'v_ascetic': {
    triggers: { onDamaged: [{ kind:'drawForOwner', amount:1 }] },
  },
  'v_skull_balloon': {
    triggers: { deathrattle: [{ kind:'summon', tokenId:'v_skeleton', count:2 }] },
  },
  'v_chaos_mediator': {
    triggers: { deathrattle: [
      { kind:'discardOpponent', amount:1 },
      { kind:'drawBoth', amount:1 },
    ] },
  },
  'v_qi_master': {}, // 纯名言，无效果
  'v_hell_lava_hound': {
    passive: { escalatingDamage: true }, // n=造成伤害次数，换目标重置为1，伤害2^n
  },
  'v_mirror_self': {
    effect: [{ kind:'mirrorSpell' }],
    passive: { variableCost:true },
  },
  'v_common_spoils': {
    effect: [{ kind:'draw', amount:2 }],
  },
  'v_arcane_nova': {
    effect: [{ kind:'aoeDamage', amount:1, scope:'enemyAll' }],
  },
  'v_infantry': {},
  'v_shock_cart': {
    passive: { sweep:1, overload:2, holyShield:1 }, // 横扫I、过载2、圣盾
  },
  'v_ice_shape': {
    effect: [{ kind:'transformToSnowman' }], // X=X手牌数
  },
  'v_iaigiri': {
    effect: [{ kind:'damage', amount:5, target:'enemy' }],
    passive: { perTurnLimit:1, extraCost:3 },
  },
  'v_sandworm': {
    // 扫描件"每敌方行动？"——细节待确认，暂空
  },
  'v_southern_cross': {
    passive: { combo:true },
    triggers: { onAnyCardPlayed: [{ kind:'buff', target:'self', hp:2, attack:2 }] },
  },
  'v_faceless_arbitrator': {
    passive: { charge:true },
    triggers: { battlecry: [{ kind:'silenceAll' }] },
  },
  'v_arcane_activation': {
    effect: [{ kind:'draw', amount:2, type:'spell' }],
  },
  'v_wolf_rider': {
    passive: { charge:true },
  },
  'v_frenzy': {
    effect: [{ kind:'battlecryDouble' }],
  },
  'v_mind_control_tech': {
    triggers: { battlecry: [{ kind:'mindControl', condition:'enemySoldiers>4', count:1 }] },
  },
  'v_acid_collector': {
    passive: { taunt:true },
    triggers: { deathrattle: [{ kind:'aoeDamage', amount:2, scope:'enemyAll' }] },
  },
  'v_death': {
    effect: [{ kind:'destroyAll', filter:'hp<3' }],
  },
  'v_vengeance': {
    passive: { secret:true },
    triggers: { secret: [{ kind:'damage', amount:3, target:'attacker', true:true }] },
  },
  'v_frostmourne': {
    passive: { devourKilled:true }, // 吞噬并控制被它杀死的士兵
  },
  'v_apocalypse': {
    triggers: { battlecry: [{ kind:'summon', tokenId:'v_eden', count:1 }] },
    skill: { cost:5, freq:1, effects:[{ kind:'resummonEden' }] },
  },
  'v_eden': {}, // 白板token
  'v_hurricane': {
    effect: [{ kind:'aoeDamage', amount:1, scope:'enemyAll' }],
    passive: { duration:3 },
  },
};

export function getCardDefExact(id) { return CARD_DEFS[id] || null; }
