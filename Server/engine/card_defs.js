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
  'v_star_egg': {passive:{windfury:true}}, // 八轮倒计时由 game_v.starEggCountdown 处理
  'v_snowman': {},
  'v_ice_dragon': {},
  'v_dragon_six_six': {},
  'v_cursed_spider': {triggers:{deathrattle:[{kind:'destroyAdjacentFriendly'}]}},
  'v_tentacle_small': {triggers:{turnEnd:[{kind:'splitTentacle',tokenId:'v_tentacle_tiny'}]}},
  'v_tentacle_tiny': {},
  'v_zombie_token': {passive:{taunt:true,untargetableBySoldiers:true}},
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
    effect: [{ kind:'aoeDamage', amount:1, scope:'enemyAll', includeHeroes:true }],
  },
  'v_infantry': {},
  'v_shock_cart': {
    passive: { sweep:1, overload:2, holyShield:1 }, // 横扫I、过载2、圣盾
  },
  'v_ice_shape': {
    effect: [{ kind:'transformToSnowman', target:'unit' }], // X=X手牌数
  },
  'v_iaigiri': {
    // 武器技能：消耗 3 结晶，对 1 个士兵造成 5 点伤害；每回合限一次。
    slot: 'weapon',
    skill: { cost:3, freq:1, effects:[{ kind:'damage', amount:5, target:'enemy' }] },
    passive: { perTurnLimit:1 },
  },
  'v_sandworm': {
    // 杀敌再行动：一次性打死敌方单位（进弃牌堆）后可再次选择目标攻击；每次都是普通攻击、都会被反击。
    passive: { killToAttackAgain: true },
  },
  'v_southern_cross': {
    passive: { combo:true },
    triggers: { onAnyCardPlayed: [{ kind:'buff', target:'self', hp:2, attack:2 }] },
  },
  'v_faceless_arbitrator': {
    passive: { charge:true },
    triggers: { battlecry: [{ kind:'silenceTauntAll' }] },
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
    triggers: { deathrattle: [{ kind:'aoeDamage', amount:2, scope:'enemyAll', includeHeroes:true }] },
  },
  'v_death': {
    effect: [{ kind:'destroyAll', filter:'hp<3' }],
  },
  'v_vengeance': {
    passive: { secret:true },
    triggers: { secret: [{ kind:'damage', amount:335503373355033733550337, target:'attacker', true:true }] },
  },
  'v_frostmourne': {
    passive: { devourKilled:true }, // 吞噬并控制被它杀死的士兵
  },
  'v_apocalypse': {
    // 建筑，耐久 3：除战吼伊甸号外，一共还能召唤三次（每次技能消耗 1 耐久）
    triggers: { battlecry: [{ kind:'summon', tokenId:'v_eden', count:1 }] },
    skill: { cost:5, freq:1, effects:[{ kind:'resummonEden' }] },
  },
  'v_eden': {}, // 白板token
  'v_hurricane': {
    effect: [{ kind:'delayedAoeEveryTurn', amount:1, scope:'enemyAll', turns:3, includeHeroes:true }],
  },

  // ============ 第 2 批（生命火花 ~ 献身者短匕）============
  'v_life_spark': {
    effect: [{ kind:'draw', amount:1, type:'spell' }],
  },
  'v_linden_knight': {
    triggers: { deathrattle: [{ kind:'choice', options:[
      { label:'棘间秘事', effects:[{kind:'discover',type:'soldier',amount:2}] },
      { label:'漠上新花', effects:[{kind:'discover',type:'spell',amount:2}] },
    ]}] },
  },
  'v_ninja': {
    passive: { secret:true, stealth:true },
  },
  'v_deja_vu': {
    effect: [{ kind:'drawTopReduceCostIfSoldier' }],
  },
  'v_pulse': {
    effect: [{ kind:'damage', amount:3, target:'enemy', freeIfSpellsPlayed:3 }],
  },
  'v_dark_moon_jester': {
    triggers: { battlecry:[{kind:'friendlyStealthOneTurn'}], deathrattle:[{kind:'friendlyStealthOneTurn'}] },
  },
  'v_evasion_device': {
    slot:'armor', passive:{ secret:true, absorbBigDamage:5 },
  },
  'v_full_moon': {
    effect: [{ kind:'fullMoonRuling' }],
  },
  'v_titan': {
    triggers: { onPlay:[{ kind:'choice', options:[
      { label:'点燃高山的坟堆', effects:[{kind:'damage',amount:20,target:'enemy'}] },
      { label:'千军荡尽，万邦成灰', effects:[{kind:'clearOverload'}] },
      { label:'天降遣，皆吊首奠锋芒', effects:[{kind:'deckSoldiersDamage',amount:3}] },
    ]}] },
  },
  'v_lucky_coin': {
    effect: [{ kind:'gainCrystal', amount:1 }],
  },
  'v_front_commander': {
    passive: { adjacentFriendlyAttackBuff:1 },
  },
  'v_priest': {
    triggers: { battlecry:[{ kind:'heal', amount:2, target:'unit_or_self' }] },
  },
  'v_temple_guardian': {
    triggers: { onAttack:[{ kind:'buff', target:'self', hp:2, attack:2 }] },
  },
  'v_recruit_station': {
    triggers: { onPlay:[{ kind:'drawOneSoldierDiscount' }] },
  },
  'v_stand_fast': {
    effect: [{ kind:'gainArmor', amount:15 }, { kind:'overload', amount:4 }],
  },
  'v_hell_is_others': {
    effect: [{ kind:'destroy', target:'friendly' }, { kind:'destroy', target:'enemy' }],
  },
  'v_ash_apostle': {
    // 战吼：把你的手牌、你的士兵牌融为灰烬，并使对手此局内永远无法摸牌。
    triggers: { battlecry: [{ kind:'burnHandsAndSoldiers' },{ kind:'opponentNoDrawForever' }] },
  },
  'v_jungle_mark': {
    effect: [{ kind:'gainArmorEqualChosenAttack',target:'friendly_unit' }],
  },
  'v_web_guard': {
    passive: { taunt:true },
    triggers: { battlecry:[{ kind:'cloneSelf', count:2 }] },
  },
  'v_animated_monument': {
    passive: { holyShield:1, reborn:true },
  },
  'v_dragon_bow': {
    effect: [{ kind:'damage', amount:2, target:'enemy' }],
    passive: { echo:true },
  },
  'v_fireball': {
    effect: [{ kind:'damage', amount:6, target:'enemy' }],
  },
  'v_forest_druid': {
    triggers: { battlecry:[{ kind:'choice', options:[
      { label:'狼形', effects:[{kind:'buff',target:'self',attack:3},{kind:'grantRush'}] },
      { label:'熊形', effects:[{kind:'buff',target:'self',hp:5}] },
    ]}] },
  },
  'v_doom_sayer': {
    triggers: { turnStart:[{ kind:'destroyAll', scope:'all' }] },
  },
  'v_anti_organic': {
    triggers: { battlecry:[{ kind:'choice', options:[
      { label:'计数', effects:[{kind:'draw',amount:2}] },
      { label:'煽动', effects:[{kind:'damage',amount:4,target:'enemy'}] },
    ]}] },
  },
  'v_crowned_usurper': {
    passive: { combo:true, executeLowEnemyHero:10 },
  },
  'v_front_soldier': {},
  'v_royal_guard': {
    passive: { absorbForHero:true },
  },
  'v_unite': {
    effect: [{ kind:'damageEqualFriendlyCount', target:'unit' }],
  },
  'v_servant_dagger': {
    slot:'weapon', passive:{ taunt:true },
  },

  // ============ 第 3 批（曼陀罗飞镖 ~ 转！）============
  'v_mandala_dart': {
    effect: [{ kind:'damage', amount:2, target:'enemy', thenGrantPoison:true }],
  },
  'v_windstone': {
    triggers: { battlecry:[{kind:'draw',amount:1,type:'spell'},{kind:'enchantNext',amount:1}] },
  },
  'v_echo_agent': {
    passive: { rush:true, bottomPick:true },
  },
  'v_abyss_soul': {
    triggers: { onKill:[{kind:'adjacentDamage',amount:2}] },
  },
  'v_stone_ancesor': {
    triggers: { turnEnd:[{kind:'damageEqualArmor',target:'enemy'}] },
  },
  'v_equivalent_exchange': {
    effect: [{ kind:'swapHandSoldierWithEnemySoldier' },{kind:'overload',amount:1}],
  },
  'v_skeleton': {
    passive: { reborn:true },
  },
  'v_glowfungus': {
    effect: [{ kind:'damage', amount:2, target:'enemy' },{kind:'damage',amount:2,target:'enemy'},{kind:'draw',amount:2}],
  },
  'v_auto_guard': {
    passive: { taunt:true, holyShield:1 },
  },
  'v_twisted_spider': {
    triggers: { onAnyCardPlayed:[{kind:'draw',amount:1}] },
  },
  'v_fire_raider': {
    triggers: { onAttack:[{kind:'damage',amount:1,target:'enemy'}] },
  },
  'v_cry_for_letting_go': {
    effect: [{ kind:'aoeDamage', amount:3, scope:'enemyAll', extraCostIfFriendlySoldier:1 }],
  },
  'v_counter_firebomb': {
    passive: { secret:true },
    triggers: { secret:[{kind:'aoeDamage',amount:4,scope:'enemyAll'}] },
  },
  'v_atst': {
    passive: { rush:true, holyShield:1, lifesteal:true, windfury:true },
  },
  'v_krosh_son': {
    passive: { delayedSummon:{rounds:4,token:'v_rex_krosh'} },
  },
  'v_harpy': {
    passive: { windfury:true },
  },
  'v_temple_knight': {
    passive: { holyShield:1, taunt:true },
  },
  'v_flame_storm': {
    effect: [{ kind:'aoeDamage', amount:5, scope:'enemyAll' }],
  },
  'v_death_shot': {
    effect: [{ kind:'damage', amount:5, target:'enemy', selfDamageIfKill:3 }],
  },
  'v_spear_naru': {
    passive: { charge:true },
    triggers: { onAttack:[{kind:'returnAndSilenceTarget'}] },
  },
  'v_pacemaker': {
    // 士兵 5/0：亡语消耗 10 结晶回满生命，并使结晶载荷/终末结晶/消耗与获得结晶翻倍（本局有效，载荷不翻倍）；下回合开始自毁
    triggers: { deathrattle:[{kind:'pacemakerDeathrattle'}] },
  },
  'v_doom_cycle': {
    effect: [{ kind:'copyDeathrattleToHandSoldiers' }],
  },
  'v_soul skull': {
    triggers: { turnStart:[{kind:'damage',amount:1,target:'enemy'}], deathrattle:[{kind:'damage',amount:1,target:'enemy'}] },
  },
  'v_dk_valeria': {
    passive: { holyShield:1 },
    triggers: { battlecry:[{kind:'addToDeck',tokenId:'v_dk_valeria_plain',amount:3,top:true}] },
  },
  'v_dk_valeria_plain': { passive: { holyShield:1 } }, // 瓦雷利亚放进牌库的副本：只有圣盾，没有战吼（防止无限召唤）
  'v_midas': {
    triggers: { battlecry:[{ kind:'midasDouble' }] },
  },
  'v_activate': {
    effect: [{ kind:'gainCrystal', amount:1 }],
  },
  'v_tar_elemental': {
    passive: { taunt:true, enemyTurnAttackBuff:2 },
  },
  'v_knight_paragon': {
    triggers: { battlecry:[{kind:'buffAllFriendlyOther',hp:1,attack:1}] },
  },
  'v_profit_dagger': {
    slot:'weapon',
    triggers: { onAttack:[{kind:'draw',amount:1}] },
  },
  'v_twist': {
    effect: [{ kind:'discardHandDraw' }],
  },

  // ============ 第 4 批（忏悔 ~ 生机图腾）============
  'v_confession': {
    slot:'weapon', effect:[{kind:'giveEnemyWeapon',forceAttack:true}],
  },
  'v_man_in_sleeve': {
    triggers: { deathrattle:[{kind:'handLockBothPlayers'}] },
  },
  'v_mirror_flower': {
    // 法术：视为弃牌堆最顶部的牌，消耗 = 被视牌消耗 + 1
    effect: [{ kind:'copyTopOfDiscard' }],
  },
  'v_fiction_historian': {
    triggers: { battlecry:[{kind:'drawByType',type:'soldier',rarity:['legendary','rare'],amount:3}] },
  },
  'v_dragon_soul_mentor': {
    triggers: { battlecry:[{kind:'reduceCostInHand',minCost:7,newCost:5}] },
  },
  'v_walls_have_eyes': {
    passive: { secret:true },
    triggers: { secret:[{kind:'copyOtherPlayerDraw'}] },
  },
  'v_execute': {
    effect: [{ kind:'destroy', target:'unit' }],
  },
  'v_piglin_brute': {
    passive: { taunt:true, lifesteal:true, costDownPerEnemySoldier:1 },
  },
  'v_force_lightning': {
    effect: [{ kind:'damage', amount:4, target:'enemy' }],
    optional: { payHp2: { kind:'damage', amount:4, target:'enemy' } },
  },
  'v_zealot': {
    triggers: { battlecry:[{kind:'swapRandomHpAttack'}] },
  },
  'v_grave_gargoyle': {
    passive: { dormantUntilSoldiers:2 },
  },
  'v_zealot2': {
    passive: { buffDouble:true },
  },
  'v_spider_web': {
    effect: [{ kind:'summonCursedSpider' }],
  },
  'v_iron_crown_usurper': {
    passive: { enchant:6 },
  },
  'v_void_rift': {
    triggers: { onPlay:[{kind:'eliminate3ThenReturn'}] },
  },
  'v_frost_ward': {
    passive: { secret:true },
    triggers: { secret:[{kind:'gainArmor',amount:8,target:'hero'}] },
  },
  'v_rusted_seed': {
    passive: { dormantRounds:3 },
  },
  'v_rage_barbarian': {
    passive: { sweep:2, rage:true },
  },
  'v_storm_beast': {
    triggers: { deathrattle:[{kind:'damageEqualAttack',target:'enemy'}] },
  },
  'v_duel_master': {
    passive: { taunt:true },
    triggers: { battlecry:[{kind:'duelReveal'}] },
  },
  'v_power_word': {
    effect: [{ kind:'destroy', onlyWounded:true, target:'unit' }],
  },
  'v_mob_boss': {
    passive: { taunt:true },
    triggers: { battlecry:[{kind:'playEnemyCardFromHand'}] },
  },
  'v_defile': {
    effect: [{ kind:'repeatWhileDeath',amount:1,scope:'enemyAll' }],
  },
  'v_star_swarm': {
    triggers: { onKill:[{kind:'gainCrystalBox',amount:1}], onCrystalConvert:[{kind:'summonToken',tokenId:'v_star_egg',count:2}] },
    skill: { cost:0, freq:1, name:'群星之卵', effects:[{kind:'convertCrystalBox'}] },
  },
  'v_active_sanctuary': {
    triggers: { onAttack:[{kind:'selfDormant'}] },
  },
  'v_auto_charge': {
    passive: { enchant:1 },
  },
  'v_pure_spirit': {},
  'v_echo_form': {
    passive: { echoDouble:true },
  },
  'v_undermine': {
    effect: [{ kind:'aoeDamage', amount:3, scope:'enemyAll', onlyWounded:true }],
  },
  'v_life_totem': {
    triggers: { turnEnd:[{kind:'gainArmor',amount:2,target:'hero'}] },
  },

  // ============ 第 5 批（沉默 ~ 碾压墙）============
  'v_silence': {
    effect: [{ kind:'silence', target:'unit' }],
  },
  'v_hell_beast': {
    passive: { dormantRounds:5 },
    triggers: { turnEnd:[{kind:'wakeHighestDamage'}] },
  },
  'v_shadow_step': {
    effect: [{ kind:'returnToHandReduceCost', amount:2,target:'friendly_unit' }],
  },
  'v_cursed_blade': {
    slot:'weapon', passive:{ dieOnHit:true },
  },
  'v_hydra': {
    triggers: { battlecry:[{kind:'enchantNext',amount:2}] },
  },
  'v_gather': {
    effect: [{ kind:'gainCrystalBox', amount:2 }],
  },
  'v_demon_lord': {
    triggers: { turnStart:[{kind:'aoeDamage',amount:1,scope:'enemyAll'}] },
  },
  'v_shield_guard': { passive:{ taunt:true } },
  'v_doomsday_battle': {
    effect: [{ kind:'mutualAttackAll' }],
  },
  'v_rock_rager': { passive:{ taunt:true } },
  'v_magic_counter': {
    passive: { secret:true },
    triggers: { secret:[{kind:'counterNextSpell'}] },
  },
  'v_death_match': {
    effect: [{ kind:'deathMatch' }],
  },
  'v_soul_out': {
    effect: [{ kind:'mindControl', target:'unit' }],
  },
  'v_deathwing': {
    triggers: { battlecry:[{kind:'discardAll'},{kind:'destroyAll',scope:'all'}] },
  },
  'v_demon_child': {
    triggers: { battlecry:[{kind:'selfDamage',amount:3}] },
  },
  'v_hell_hound': {
    passive: { charge:true },
    triggers: { battlecry:[{kind:'discard',amount:2}] },
  },
  'v_centaur_totem': {
    triggers: { deathrattle:[{kind:'choice',options:[
      {label:'魂',effects:[{kind:'healSelf',amount:8}]},
      {label:'怒',effects:[{kind:'damage',amount:3,target:'enemy'}]},
    ]}] },
  },
  'v_frost_bloom': {
    effect: [{ kind:'gainCrystal',amount:2 },{kind:'overload',amount:2}],
  },
  'v_desert_scorpion': { passive:{ poison:true } },
  'v_gnome_magician': {
    triggers: { battlecry:[{kind:'transformRandomFriendly'}] },
  },
  'v_pure_land': {
    effect: [{ kind:'silenceAll', duration:3 }],
  },
  'v_nuke': {
    // 奥秘：英雄受到攻击后或 3 个轮次后，对所有单位造成 10 点伤害
    passive: { secret:true },
    triggers: { secret:[{kind:'aoeDamage',amount:10,scope:'all'}] },
  },
  'v_electrocannon': {
    // 出牌时休眠 2 回合；无视反击且无法反击；5 生命 / 13 攻击
    passive: { ignoreCounter:true, cannotBeCountered:true, dormantOnPlay:2 },
  },
  'v_salt_croc': {},
  'v_inventor': {
    triggers: { battlecry:[{kind:'draw',amount:1}] },
  },
  'v_recruit': { passive:{ taunt:true } },
  'v_heaven_fist': {
    effect: [{ kind:'peekDrawDamageEqualCost',target:'enemy_unit_or_hero' }],
  },
  'v_ancient_tree': {
    triggers: { battlecry:[{kind:'choice',options:[
      {label:'巨木凝视',effects:[{kind:'silence',target:'unit'}]},
      {label:'荆棘斥责',effects:[{kind:'damage',amount:3,target:'enemy'}]},
    ]}] },
  },
  'v_night_blade': {
    triggers: { battlecry:[{kind:'randomDamage',amount:3,scope:'enemy',includeHeroes:true}] },
  },
  'v_crush_wall': {
    effect: [{ kind:'destroyHighestAttack' },{kind:'destroyLast'}],
  },

  // ============ 第 6 批（刺客宗师 ~ 掠食暴龙）============
  'v_assassin_master': {
    passive: { stealth:true, destroyOnDamaged:true },
  },
  'v_echo_meme': {
    triggers: { battlecry:[{kind:'destroy',target:'enemy'}], turnEnd:[{kind:'returnToHandReduceCost',amount:1}] },
  },
  'v_protoplast': {
    passive: { randomRace:true },
  },
  'v_expand': {
    effect: [{ kind:'thisTurnDrawOnEnemyDeath' }],
  },
  'v_electro_judge': { passive:{ resist:2 } },
  'v_war_drum': {
    passive: { secret:true },
    triggers: { secret:[{kind:'buffAllFriendly',attack:2}] },
  },
  'v_particle_blade': {
    slot:'weapon',
    passive: { attackFullHpBonus:6 },
    triggers: { inHand:[{kind:'damage',amount:2,target:'enemy'}] },
  },
  'v_fusion': {
    effect: [{ kind:'drawThenDiscard',draw:2,discard:2 }],
  },
  'v_clean_troop': {
    triggers: { battlecry:[{kind:'removeDeckTop',count:3}] },
  },
  'v_energy_converter': {
    triggers: { turnStart:[{kind:'chainLightning',count:3}] },
  },
  'v_rust_watcher': {
    triggers: { battlecry:[{kind:'removeDeckTop',count:3}] },
  },
  'v_augusta': {
    passive: { battlecryDouble:true },
  },
  'v_et6': {
    passive: { taunt:true, lifesteal:true },
    triggers: { turnEnd:[{kind:'attackLowestHpEnemy'}] },
  },
  'v_field_guard': {
    passive: { factionBuff:{faction:'人类',attack:2} },
  },
  'v_zheng_battle': {
    effect: [{ kind:'forceFriendlyAttackEnemy',extraDamageOnKill:true }],
  },
  'v_mech_force': { passive:{ force:true } },
  'v_chain_worker': {
    triggers: { onAttack:[{kind:'chainLightning',count:1}] },
  },
  'v_electro_judge2': { passive:{ dispelMagic:true, resist:1, holyShield:1 } },
  'v_for_empire': {
    effect: [{ kind:'setHpAttack',hp:8,attack:8,charge:true,target:'unit' }],
  },
  'v_hammer_judge': { passive:{ resist:1, heroDamageBonus:2 } },
  'v_nova_lord': {
    passive: { charge:true, lifesteal:true, overkillCarry:true },
  },
  'v_chain_lightning': {
    effect: [{ kind:'chainLightning',count:1,amount:2 }],
  },
  'v_empire_assault': { passive:{ rush:true, windfury:true } },
  'v_4th_guard': { passive:{ lifesteal:true } },
  'v_jade_break': {
    triggers: { turnEnd:[{kind:'selfDestroy',buffBefore:{hp:4,attack:4}}] },
  },
  'v_heavy_assault': {
    triggers: { battlecry:[{kind:'enemySkillCostUp',amount:2,turns:2}] },
  },
  'v_rail_sniper': {
    triggers: { onAnyDamaged:[{kind:'destroy',filter:'justDamaged1'}] },
  },
  'v_101st': {
    triggers: { battlecry:[{kind:'attackAllEnemies',attackBuffPer:1}] },
  },
  'v_heat_death': {
    effect: [{ kind:'destroyAll',scope:'all' },{kind:'reshuffleHand'},{kind:'extraTurn'}],
  },
  'v_predator_rex': {
    triggers: { battlecry:[{kind:'devourHandSoldierGainAttack'}] },
  },

  // ============ 第 7 批（迅龙图腾 ~ 猿猴眼线）============
  'v_raptor_totem': {
    passive: { noDrawOnTurnStart:true, handLimitBonus:3 },
  },
  'v_haka_claw': {
    triggers: { battlecry:[{kind:'devourAllWounded'}] },
  },
  'v_meteor': {
    effect: [{ kind:'meteorDamage',amount:5,sideAmount:3,target:'unit' }],
  },
  'v_rex_krosh': {
    triggers: { onEnemyPlay:[{kind:'attackThatUnit'}] },
  },
  'v_hearthstone_hunter': {
    triggers: { battlecry:[{kind:'draw',amount:6}] },
  },
  'v_b21_1': { passive:{ lifesteal:true, freeIfDamagedThisTurn:true } },
  'v_b21_2': {
    effect: [{ kind:'buff',target:'unit',hp:3,attack:2,taunt:true }],
  },
  'v_b21_3': {
    passive: { secret:true },
    triggers: { secret:[{kind:'delayedAoe',amount:2,scope:'enemyAll',turns:1}] },
  },
  'v_b21_4': { passive:{ rush:true, holyShield:1 }, triggers:{ onAttack:[{kind:'buffSelf',attack:1}] } },
  'v_b21_5': { passive:{ rush:true, lifesteal:true, taunt:true } },
  'v_b21_6': {
    triggers: { battlecry:[{kind:'buffFaction',factions:['野兽','节肢','龙'],hp:3,attack:3},{kind:'overload',amount:1}] },
  },
  'v_b21_7': {
    triggers: { battlecry:[{kind:'discover',amount:1},{kind:'enchantNext',amount:2}] },
    passive: { costReduceIfFactionInHand:2 },
  },
  'v_b21_8': {
    effect: [{ kind:'repeatLowestHpDamage',amount:2,times:4 },{kind:'overload',amount:1}],
  },
  'v_b21_9': {
    passive: { taunt:true },
    triggers: { battlecry:[{kind:'setAllOtherSoldiers',hp:3,attack:3}] },
  },
  'v_b21_10': {
    triggers: { deathrattle:[{kind:'gainCrystal',amount:10}] },
  },
  'v_b22_1': {
    triggers: { deathrattle:[{kind:'repeatDamage',amount:1,times:3}] },
  },
  'v_b22_2': {
    passive: { rush:true },
    triggers: { onKill:[{kind:'draw',amount:1}] },
  },
  'v_b22_3': {
    triggers: { battlecry:[{kind:'draw',amount:1}], deathrattle:[{kind:'discardSelfFromDeck'}] },
  },
  'v_b22_4': {
    triggers: { battlecry:[{kind:'evolve'}] },
  },
  'v_b22_5': {
    // 令一个友方士兵攻击+2、获得嘲讽与亡语：召唤一条 6/6 的龙（白板）
    effect: [{ kind:'buff',target:'friendly_unit',attack:2,taunt:true },{kind:'grantTauntDeathrattle',token:'v_dragon_six_six'}],
  },
  'v_b22_6': {
    // 选择一个友方士兵，令其生命+2、攻击+1
    effect: [{ kind:'buff',target:'friendly_unit',hp:2,attack:1 }],
  },
  'v_b22_7': {
    passive: { lifesteal:true },
    triggers: { turnStart:[{kind:'buffSelf',hp:3}] },
  },
  'v_b22_8': {
    effect: [{ kind:'aoeDamage',amountEqualHandSize:true,scope:'all' }],
  },
  'v_b22_9': {
    triggers: { battlecry:[{kind:'choice',condition:'spellLastTurn',options:[
      {label:'风之新咒',effects:[{kind:'damage',amount:8,target:'enemy'}]},
      {label:'火之新咒',effects:[{kind:'aoeDamage',amount:4,scope:'enemyAll',includeHeroes:true}]},
      {label:'水之新咒',effects:[{kind:'heal',amount:10,target:'unit_or_self'}]},
      {label:'土之新咒',effects:[{kind:'draw',amount:1}]},
    ]}] },
  },
  'v_b22_10': {
    triggers: { onKill:[{kind:'grantComboToDeckAndHandSoldiers',once:true},{kind:'draw',amount:1,once:true}] },
  },
  'v_b23_1': { passive:{ lifesteal:true } },
  'v_b23_2': {
    triggers: { deathrattle:[{kind:'summonRandomCost',maxCost:4,count:1}] },
  },
  'v_b23_3': {
    effect: [{ kind:'damage',amount:4,target:'friendly' },{kind:'damage',amount:4,target:'friendly'}],
  },
  'v_b23_4': {
    triggers: { turnEnd:[{kind:'buffRandomFriendly',hp:1,attack:1}] },
  },
  'v_b23_5': {
    passive: { deckTopManipulate:3 },
  },

  // ============ 第 8 批（龙巢护工 ~ 跃迁者）============
  'v_b23_6': { passive:{ grantResistToSummoner:1 } },
  'v_b23_7': { effect:[{ kind:'discoverSummon',minCost:8,count:1 }] },
  'v_b23_8': { effect:[{ kind:'discoverInsteadOfDamage' }] },
  'v_b23_9': { triggers:{ beforeAttack:[{kind:'setAttackerHpToThis'}] } },
  'v_b23_10': { passive:{ charge:true } },
  'v_b24_1': { passive:{ noDraw:true } },
  'v_b24_2': { triggers:{ battlecry:[{kind:'doubleSelfAttack'}] } },
  'v_b24_3': { passive:{ echo:true }, triggers:{ battlecry:[{kind:'draw',amount:1}] } },
  'v_b24_4': {
    effect:[{ kind:'randomDamage',amount:3,countTarget:3 }],
    passive:{ echoIfHitFriendly:true },
  },
  'v_b24_5': { passive:{ poison:true, reborn:true } },
  'v_b24_6': { effect:[{ kind:'fillHandWithCoins' }] },
  'v_b24_7': {
    triggers:{ battlecry:[{kind:'dormantTarget',rounds:33550337}], deathrattle:[{kind:'wakeTarget'}] },
  },
  'v_b24_8': { effect:[{ kind:'addSoldierSlot' }] },
  'v_b24_9': {
    // 战吼：随机攻击一个敌方（装上即自动攻击一次，然后因耐久耗尽进弃牌堆）；此后若你死亡则你胜利
    slot:'weapon',
    triggers:{ battlecry:[{kind:'attackRandomEnemy'}] },
    passive:{ fateRewrite:true },
  },
  'v_b24_10': {
    // 回溯；亡语：所有玩家抽 4 张牌
    passive:{ rewind:true },
    triggers:{ deathrattle:[{kind:'drawAllPlayers',amount:4}] },
  },
  'v_b25_1': { triggers:{ battlecry:[{kind:'drawUntil',count:3}] } },
  'v_b25_2': { passive:{ enchant:2, holyShield:1 } },
  'v_b25_3': { triggers:{ onAttack:[{kind:'setSelfHp',value:6}] } },
  'v_b25_4': { passive:{ taunt:true, dispelMagic:true, stealth:true } },
  'v_b25_5': { effect:[{ kind:'freezeCount',count:2,target:'enemy' },{kind:'damage',amount:3,target:'enemy'}] },
  'v_b25_6': { triggers:{ deathrattle:[{kind:'draw',amountEqual:'openCount'}] } },
  'v_b25_7': {
    // 本回合结束时：将所有被打出的士兵（不含召唤/token）返回出牌人手中，并将钟表匠本体移出对战
    triggers:{ turnEnd:[{kind:'returnPlayedSoldiersToHand'}, {kind:'selfRemove'}] },
  },
  'v_b25_8': { effect:[{ kind:'summonCostSum',sum:12,count:2 },{kind:'overload',amount:2}], passive:{ echo:true } },
  'v_b25_9': { passive:{ costDownPerRound:1 } },
  'v_b25_10': { effect:[{ kind:'extraTurn' }], passive:{ extraTurnRefill:true } },
  'v_b26_1': { triggers:{ onKill:[{kind:'selfDamage',amount:2}] } },
  'v_b26_2': { triggers:{ battlecry:[{kind:'doubleHp'}] } },
  'v_b26_3': { triggers:{ battlecry:[{kind:'swapDeckTopTwo'}] } },
  'v_b26_4': {
    passive:{ secret:true },
    triggers:{ secret:[{kind:'removeTargetFromGame'}] },
  },
  'v_b26_5': { passive:{ charge:true }, triggers:{ battlecry:[{kind:'draw',amount:1}] } },

  // ============ 第 9 批（闪回 ~ 野火投射炮）============
  'v_b26_6': { effect:[{ kind:'drawLastUsed' }] },
  'v_b26_7': { effect:[{ kind:'fastForwardRound' },{kind:'overload',amount:3}] },
  'v_b26_8': { triggers:{ battlecry:[{kind:'conditionalDamageBuff',condition:'woundedFriendly',amount:2}] } },
  'v_b26_9': { triggers:{ battlecry:[{kind:'sendSoldiersToFuture',rounds:3}] } },
  'v_b26_10': { triggers:{ battlecry:[{kind:'setGlobalTurnTimer',seconds:12}] } },
  'v_b27_1': { passive:{ holyShield:1 }, triggers:{ battlecry:[{kind:'attackLowestHpEnemy'}] } },
  'v_b27_2': { triggers:{ onAttack:[{kind:'damage',amount:4,target:'enemy'}] } },
  'v_b27_3': { effect:[{ kind:'playerDispelTurns',turns:3 }] },
  'v_b27_4': { effect:[{ kind:'selfDamage',amount:5 },{kind:'draw',amount:2}] },
  'v_b27_5': { passive:{ echo:true }, triggers:{ battlecry:[{kind:'randomDamage',amount:7,scope:'enemy',includeHeroes:true}] } },
  'v_b27_6': { passive:{ rewind:true }, triggers:{ deathrattle:[{kind:'shuffleDeck'}] } },
  'v_b27_7': { passive:{ rewindInfinite:true } },
  'v_b27_8': { effect:[{ kind:'delayedDamage',amount:4,target:'unit',turns:1 }] },
  'v_b27_9': {
    // 士兵 3/3 带 2 护盾；战吼：发射 2 枚时光手里剑，每枚 4 点真伤；
    // 技能·时波压缩：消耗 2 结晶，发射 2 个手里剑（每 2 个轮次限一次）
    armor: 2,
    triggers:{ battlecry:[{kind:'shuriken',count:2,amount:4,true:true}] },
    skill:{ cost:2,freq:2,effects:[{kind:'shuriken',count:2,amount:4,true:true}] },
  },
  'v_b27_10': { triggers:{ turnStart:[{kind:'lockAttack',value:33550337}] } },
  'v_b28_1': { passive:{ rush:true, chargeIfLowHp:15 } },
  'v_b28_2': { passive:{ skipAttackForBuff:2 } },
  'v_b28_3': { passive:{holyShield:0}, triggers:{ turnStart:[{kind:'buffSelf',steadfast:1}] } },
  'v_b28_4': { passive:{ silenceAttacker:true } },
  'v_b28_5': { passive:{ taunt:true }, triggers:{ battlecry:[{kind:'gainArmor',amount:3,target:'hero'}] } },
  'v_b28_6': { effect:[{ kind:'aoeDamage',amount:2,scope:'enemyAll',includeHeroes:true },{kind:'draw',amount:2}] },
  'v_b28_7': { effect:[{ kind:'freezeAndBurst',target:'unit' }] },
  'v_b28_8': { slot:'weapon', passive:{ sweep:2 } },
  'v_b28_9': { passive:{ rush:true, attackerTakeDamage:5 } },
  'v_b28_10': { triggers:{ turnEnd:[{kind:'buffSelf',hp:3,attack:3}] } },
  'v_b29_1': { passive:{ sweep:1, windfury:true } },
  'v_b29_2': { passive:{ skipAttackForDamage:1 } },
  'v_b29_3': { effect:[{ kind:'reviveByCost',costs:[1,2,3] }] },
  'v_b29_4': { triggers:{ onPlay:[{kind:'destroyOneEnemy'},{kind:'removeDeckTop',count:3,target:'enemy'}] } },
  'v_b29_5': { triggers:{ onAttack:[{kind:'damage',amount:5,target:'enemy'}] } },

  // ============ 第 10 批（暴风雪 ~ 次声波弹幕）============
  'v_b29_6': { effect:[{ kind:'aoeDamage',amount:3,scope:'enemyAll',freezeAll:true }] },
  'v_b29_7': { passive:{ untargetableBySoldiers:true } },
  'v_b29_8': { effect:[{ kind:'choice',options:[
    {label:'饥荒',effects:[{kind:'removeDeck',count:4}]},
    {label:'侵袭',effects:[{kind:'selfDamage',amount:6}]},
  ]}] },
  'v_b29_9': { slot:'weapon', triggers:{ deathrattle:[{kind:'reshuffleWithEffects'}] } },
  'v_b29_10': { effect:[{ kind:'destroyAllDrawPerKill' }] },
  'v_b30_1': { effect:[{ kind:'buffWeapon',amount:2 }] },
  'v_b30_2': { effect:[{ kind:'freeze',target:'unit_or_hero' }] },
  'v_b30_3': {
    slot:'weapon',
    passive:{ igniteOnFirstAttack:true, ignitedHpBuff:3, ignitedDamage:6 },
  },
  'v_b30_4': { passive:{ taunt:true }, triggers:{ battlecry:[{kind:'damageSelfUnit',amount:10}] } },
  'v_b30_5': { passive:{ adjacentAttackBuff:3 } },
  'v_b30_6': { effect:[{ kind:'freezeAllEnemies' },{kind:'summon',tokenId:'v_ice_dragon',count:1}] },
  'v_b30_7': { passive:{ costDownPerFriendly:1 } },
  'v_b30_8': { passive:{ holyShield:1, echo:true } },
  'v_b30_9': { slot:'weapon', passive:{ autoShootOnPlayOrAttack:true, ignoreCounter:true } },
  'v_b30_10': { triggers:{ turnEnd:[{kind:'turnDeathToZombie'}] } },
  'v_b31_1': { passive:{ attackPerEnemy:1 } },
  'v_b31_2': { effect:[{ kind:'damage',amount:3,target:'enemy',sweep:1 }] },
  'v_b31_3': { effect:[{ kind:'freeze',target:'unit_or_hero' },{kind:'damage',amount:3,target:'enemy'}] },
  'v_b31_4': { triggers:{ battlecry:[{kind:'buff',target:'unit',taunt:true,windfuryFlag:true}] } },
  'v_b31_5': { effect:[{ kind:'choice',options:[
    {label:'混乱矩阵',effects:[{kind:'damage',amount:2,target:'enemy',true:true},{kind:'sweepDamage',amount:2,radius:1}]},
    {label:'染血之冠',effects:[{kind:'damageFriendly',amount:2,target:'friendly_unit'},{kind:'draw',amount:2}]},
  ]}] },
  'v_b31_6': {
    passive:{ secret:true },
    triggers:{ secret:[{kind:'aoeDamage',amount:8,scope:'enemyAll',includeHeroes:true}] },
  },
  'v_b31_7': { triggers:{ onPlay:[{kind:'silenceTaunt'}] } },
  'v_b31_8': { effect:[{ kind:'buff',target:'unit',steadfast:1,taunt:true,hp:4,undying:1 }] },
  'v_b31_9': { effect:[{ kind:'ignite',target:'enemy' }] },
  'v_b31_10': { triggers:{ battlecry:[{kind:'flipEnemyHandCard'}] } },
  'v_b32_1': { triggers:{ deathrattle:[{kind:'drawBoth',amount:1}] } },
  'v_b32_2': { triggers:{ deathrattle:[{kind:'grantWindfuryRandom'}] } },
  'v_b32_3': { passive:{ spellCostDown:1 } },
  'v_b32_4': {
    passive:{ secret:true },
    triggers:{ secret:[{kind:'silenceIfManySoldiers',threshold:4}] },
  },
  'v_b32_5': { effect:[{ kind:'sonicBarrage' }] },

  // ============ 第 11 批（基因编辑 ~ 疫病载体）============
  'v_b32_6': { effect:[{ kind:'drawByCosts',costs:[1,2,3] }] },
  'v_b32_7': { triggers:{ deathrattle:[{kind:'bottomPick'},{kind:'draw',amount:1},{kind:'enchantNext',amount:1}] } },
  'v_b32_8': { passive:{ superWindfury:true, rush:true } },
  'v_b32_9': { passive:{ friendlyDamageDouble:true, doublePerTurn:true } },
  'v_b32_10': {
    passive:{ secret:true },
    triggers:{ secret:[{kind:'delayedAoe',amount:12,scope:'enemyAll',turns:3}] },
  },
  'v_b33_1': { triggers:{ battlecry:[{kind:'randomDamage',amount:2}] } },
  'v_b33_2': { effect:[{ kind:'skillCostDown',amount:1,turns:2 }] },
  'v_b33_3': { effect:[{ kind:'aoeDamage',amount:3,scope:'all',includeHeroes:true }] },
  'v_b33_4': { slot:'equipment', passive:{ skillCostDown:2, skillCostDownPerUse:1 } },
  'v_b33_5': { passive:{ charge:true, windfury:true, cannotAttackHero:true } },
  'v_b33_6': {
    passive:{ secret:true },
    triggers:{ secret:[{kind:'revealEnemyHand'}] },
  },
  'v_b33_7': { passive:{ rush:true, lifesteal:true, holyShield:1 }, triggers:{ deathrattle:[{kind:'discard',amount:2}] } },
  'v_b33_8': {
    passive:{ immune:true },
    triggers:{ onNoOtherFriendly:[{kind:'selfDestroy'}], deathrattle:[{kind:'draw',amount:1}] },
  },
  'v_b33_9': { effect:[{ kind:'sumOrionAgents',count:3 }] },
  'v_b33_10': { triggers:{ battlecry:[{kind:'drawUntil',count:8}], deathrattle:[{kind:'drawUntil',count:8}] } },
  'v_b34_1': { triggers:{ battlecry:[{kind:'choice',options:[
    {label:'染血',effects:[{kind:'draw',amount:1}]},
    {label:'下潜',effects:[{kind:'bottomPick'}]},
  ]}] } },
  'v_b34_2': { passive:{ dispelMagic:true, enchant:2 } },
  'v_b34_3': { triggers:{ battlecry:[{kind:'buff',target:'unit',hp:2}] } },
  'v_b34_4': { passive:{ taunt:true }, triggers:{ deathrattle:[{kind:'drawOpponent',amount:2}] } },
  'v_b34_5': { triggers:{ battlecry:[{kind:'selfDamage',amount:4},{kind:'bottomPick'},{kind:'draw',amount:2}] } },
  'v_b34_6': { passive:{ lifesteal:true, attackBonusIfLowHp:1 } },
  'v_b34_7': { effect:[{ kind:'damage',amount:2,target:'unit',extraIfFriendly:5 }] },
  'v_b34_8': { triggers:{ turnEnd:[{kind:'splitTentacle'}], deathrattle:[{kind:'splitTentacle'}] } },
  'v_b34_9': { effect:[{ kind:'spellsPoison' }] },
  'v_b34_10': {
    triggers:{ battlecry:[{kind:'secretFormIfLowHp'}], onPlay:[{kind:'healSelf',amount:8},{kind:'gainArmor',amount:8,target:'hero'},{kind:'draw',amount:2}] },
  },
  'v_b35_1': { effect:[{ kind:'devourFriendlyHeal',amount:7 }] },
  'v_b35_2': { passive:{ windfury:true, reborn:true } },
  'v_b35_3': { triggers:{ battlecry:[{kind:'pickOpponentHandCard'}] } },
  'v_b35_4': { effect:[{ kind:'giveAllReborn' },{kind:'destroyAll',scope:'all'}] },
  'v_b35_5': { triggers:{ onRemove:[{kind:'randomDamage',amount:5}] } },

  // ============ 第 12 批（Necro-感染者 ~ 冰霜术士）============
  'v_b35_6': { triggers:{ onKill:[{kind:'assimilateKilled'}] } },
  'v_b35_7': { effect:[{ kind:'giveAllDeathrattle',damage:1 }] },
  'v_b35_8': { passive:{enemyTurnLifeLoss:1} },
  'v_b35_9': { triggers:{ deathrattle:[{kind:'buffSelfInDeck',hp:1,attack:2},{kind:'shuffleToEnemyDeck'}] } },
  'v_b35_10': { passive:{ vanishOnTurnStart:true }, triggers:{ onAttack:[{kind:'discardEnemy',amount:1}] } },
  'v_b36_1': { effect:[{ kind:'destroyRandom' }] },
  'v_b36_2': { passive:{ holyShield:2 } },
  'v_b36_3': { passive:{ undying:1 } },
  'v_b36_4': { passive:{ secret:true }, triggers:{ secret:[{kind:'removeTargetFromGame'}] } },
  'v_b36_5': { slot:'equipment', passive:{ resist:1, preventLethalOnce:true } },
  'v_b36_6': { triggers:{ battlecry:[{kind:'discover',amount:1,thenSpellDamageBuff:1}] } },
  'v_b36_7': { passive:{ absorbDamageToAttack:3 } },
  'v_b36_8': { effect:[{ kind:'heroRewind' }] },
  'v_b36_9': { passive:{ overkillSplash:true } },
  'v_b36_10': { effect:[{ kind:'reshuffleHandCostDown',amount:3 }] },
  'v_b37_1': { triggers:{ battlecry:[{kind:'addToDeck',amount:5}] } },
  'v_b37_2': { passive:{ holyShield:1 }, triggers:{ deathrattle:[{kind:'draw',amount:2}] } },
  'v_b37_3': { effect:[{ kind:'gainArmor',amount:6,target:'hero' },{kind:'discardForArmor'}] },
  'v_b37_4': { passive:{ dispelMagic:true, combo:3 } },
  'v_b37_5': {
    passive:{ secret:true },
    triggers:{ secret:[{kind:'drawIfEnemyMoreCards',amount:2,crystal:2}] },
  },
  'v_b37_6': { effect:[{ kind:'discardDrawSpell' }] },
  'v_b37_7': { effect:[{ kind:'gainArmor',amount:6,target:'hero' },{kind:'freeze',target:'unit_or_hero'}] },
  'v_b37_8': { effect:[{ kind:'grantBattlecryToHandSoldier',damage:1,draw:1,turns:1 }] },
  'v_b37_9': { passive:{ spellOnExtraDrawDiscard:true } },
  'v_b37_10': { passive:{ cannotAttackHero:true, untargetableBySoldiers:true, delayedTarget:true, ignoreCounter:true } },
  'v_g38_1': { triggers:{ deathrattle:[{kind:'healBothHeroes',amount:2}] } },
  'v_g38_2': { triggers:{ turnStart:[{kind:'gainCrystal',amount:2}] }, passive:{ cannotAttack:true } },
  'v_g38_3': { triggers:{ battlecry:[{kind:'discoverOrTakeAll',count:3}] } },
  'v_g38_4': { passive:{ rush:true }, triggers:{ deathrattle:[{kind:'friendlyAllDamage',amount:1}] } },
  'v_g38_5': { triggers:{ battlecry:[{kind:'freeze',target:'unit_or_hero'}], deathrattle:[{kind:'freeze',target:'unit_or_hero'}], onAttack:[{kind:'freeze',target:'unit_or_hero'}] } },

  // ============ 第 13 批（巫毒布偶 ~ 骨棘巨剑，含补齐卡）============
  'v_g38_6': { effect:[{ kind:'bothHeroDamage',amount:5 }] },
  'v_g38_7': { passive:{ executeLowHp:4 } },
  'v_g38_8': { passive:{ costReduceHighCost:2,minCost:6 } },
  'v_g38_9': { passive:{ handSpellsEcho:33550337 } },
  'v_g38_10': { triggers:{ battlecry:[{kind:'choice',options:[
    {label:'教皇',effects:[{kind:'noDrawTurns',turns:2}]},
    {label:'死神',effects:[{kind:'destroyFriendly',count:2}]},
  ]}] } },
  'v_add_balance': { slot:'weapon', triggers:{ turnStart:[{kind:'balanceWeapon'}] } },
  'v_add_backstab': { effect:[{ kind:'damage',amount:2,target:'woundedUnit' }] },
  'v_add_bandit': { triggers:{ battlecry:[{kind:'gainCoin',amount:1}] } },
  'v_add_bushscout': { triggers:{ battlecry:[{kind:'conditionalBuffSelf',condition:'handCost>=6',steadfast:1,reborn:true}] } },
  'v_add_borderscout': { passive:{ rush:true }, triggers:{ onAttack:[{kind:'cloneSelf',count:2}] } },
  'v_add_blackknight': { triggers:{ battlecry:[{kind:'destroy',onlyTaunt:true,target:'unit'}] } },
  'v_add_biographer': { triggers:{ deathrattle:[{kind:'drawTwoOnNextSoldier'}] } },
  'v_add_bloodflood': { passive:{ summonDouble:true } },
  'v_add_boar': { passive:{ charge:true } },
  'v_add_bedlam': { passive:{ taunt:true }, triggers:{ battlecry:[{kind:'damageSelfUnit',amount:4}] } },
  'v_add_bloodcliff': { effect:[{ kind:'aoeDamage',amountEqualFriendlyCount:true,scope:'enemyAll' }] },
  'v_add_borderguard': { triggers:{ deathrattle:[{kind:'gainArmor',amount:5,target:'hero'}] } },
  'v_add_blitz': { effect:[{ kind:'grantRushAll' },{kind:'overload',amount:2}] },
  'v_add_bonethrower': { passive:{ rush:true }, triggers:{ deathrattle:[{kind:'discover',amount:1}] } },
  'v_add_boneberserker': { triggers:{ onAnyDamaged:[{kind:'buffSelf',attack:1}] } },
  'v_add_boneraptor': { passive:{ reborn:true, taunt:true, lifesteal:true } },
  'v_add_bonegreatsword': { slot:'weapon', triggers:{ onAttack:[{kind:'discardEnemy',amount:1}] } },
};

export function getCardDefExact(id) { return CARD_DEFS[id] || null; }
