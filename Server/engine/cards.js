// 演示卡表。正式卡表（500张）和术语词条以后由用户提供后替换。
// Demo 阶段：固定词条优先，未实现术语直接写在 text 里作为说明。

export const CARDS = [
  // ---- 士兵 ----
  { id: 's_first', name: '见习哨兵', type: 'soldier', cost: 2, attack: 2, hp: 3, armor: 0,
    text: '普通士兵。无特殊词条。' },
  { id: 's_charge', name: '突击骑兵', type: 'soldier', cost: 3, attack: 3, hp: 2, armor: 0,
    keywords: ['charge'], text: '冲锋：放置/召唤即可攻击。' },
  { id: 's_guard', name: '守盾卫士', type: 'soldier', cost: 3, attack: 1, hp: 6, armor: 1,
    keywords: ['block'], text: '格挡：可以消耗你的1点魔能挡下一次伤害（绝对真伤除外）。' },
  { id: 's_poison', name: '淬毒刺客', type: 'soldier', cost: 4, attack: 2, hp: 2, armor: 0,
    keywords: ['poison'], text: '剧毒：直接秒杀其攻击的第一个单位（不能秒杀玩家）。' },
  { id: 's_secret', name: '暗影伏兵', type: 'soldier', cost: 3, attack: 4, hp: 3, armor: 0,
    keywords: ['secret'], text: '奥秘：敌方看不见具体内容，未揭示不能攻击。被直接打死后揭示并进入弃牌堆顶。' },
  { id: 's_rush', name: '迅捷猎手', type: 'soldier', cost: 3, attack: 2, hp: 3, armor: 0,
    keywords: ['rush'], text: '突击：放置/召唤即可攻击非玩家单位。' },
  { id: 's_battlecry', name: '战吼勇士', type: 'soldier', cost: 3, attack: 3, hp: 3, armor: 0,
    keywords: ['battlecry_draw'], text: '战吼：仅被放置时触发——摸一张牌。' },

  // ---- 法术 ----
  { id: 'f_bolt', name: '魔能箭', type: 'spell', cost: 1,
    effect: { kind: 'damage', amount: 2, target: 'unit_or_hero', damageType: 'normal' },
    text: '造成2点普通伤害。' },
  { id: 'f_kill', name: '秒杀', type: 'spell', cost: 4,
    effect: { kind: 'instant_kill', target: 'unit' },
    text: '秒杀一个士兵（移出对战，不触发亡语）。' },
  { id: 'f_draw', name: '洞察', type: 'spell', cost: 1,
    effect: { kind: 'draw', amount: 2 },
    text: '摸两张牌。' },
  { id: 'f_heal', name: '治愈之光', type: 'spell', cost: 2,
    effect: { kind: 'heal', amount: 4, target: 'friendly_unit_or_self' },
    text: '为一个己方士兵或自己恢复4点血量。' },
  { id: 'f_box', name: '魔盒扩容', type: 'spell', cost: 2,
    effect: { kind: 'mana_box', amount: 3 },
    text: '你的魔盒永久+3（每回合魔能上限逐步增长）。' },
  { id: 'f_true', name: '绝对真伤', type: 'spell', cost: 5,
    effect: { kind: 'damage', amount: 3, target: 'unit_or_hero', damageType: 'absolute_true' },
    text: '造成3点绝对真伤（不可格挡，无视护甲与减伤）。' },
  { id: 'f_bottom', name: '探底', type: 'spell', cost: 1,
    effect: { kind: 'bottom_pick', count: 3 },
    text: '查看牌库底部3张，选1张加入手牌，其余放回底部（顺序不变）。' },
  { id: 'f_secret_reveal', name: '破秘', type: 'spell', cost: 2,
    effect: { kind: 'reveal_secret', target: 'enemy_secret' },
    text: '揭示一个敌方奥秘（不杀死它）。' },

  // ---- 建筑 ----
  { id: 'b_tower', name: '箭塔', type: 'building', cost: 4, durability: 3,
    trigger: 'manual',
    effect: { kind: 'damage', amount: 1, target: 'unit_or_hero', damageType: 'normal' },
    text: '主动：造成1点普通伤害。耐久3。' },
  { id: 'b_fountain', name: '魔能喷泉', type: 'building', cost: 3, durability: 2,
    trigger: 'turn_start',
    effect: { kind: 'gain_mana', amount: 1 },
    text: '回合前触发：获得1点魔能。耐久2。' },
  { id: 'b_secret', name: ' concealed 机关', type: 'building', cost: 2, durability: 2,
    keywords: ['secret'], trigger: 'manual',
    effect: { kind: 'damage', amount: 2, target: 'unit_or_hero', damageType: 'normal' },
    text: '奥秘建筑：敌方看不见内容。主动触发：揭示自身并造成2点普通伤害。耐久2。' },

  // ---- 装备 ----
  { id: 'e_sword', name: '练习剑', type: 'equipment', slot: 'weapon', cost: 2, durability: 3,
    text: '武器：玩家获得2点攻击，每次玩家攻击消耗1耐久。耐久3。',
    equipAttack: 2 },
  { id: 'e_armor', name: '皮甲', type: 'equipment', slot: 'armor', cost: 2, durability: 3,
    text: '防具：玩家获得1点护甲，被攻击命中消耗1耐久。耐久3。',
    equipArmor: 1 },
];

// 隐藏奥秘在视图中的占位卡定义
CARDS.push({ id: 'secret_hidden', name: '未知奥秘', type: 'unknown', cost: 0, text: '敌方无法查看这张奥秘的具体内容。' });

export const CARD_BY_ID = Object.fromEntries(CARDS.map(c => [c.id, c]));
