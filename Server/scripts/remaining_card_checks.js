// 尚未修复的规则缺口也要实测并显式报告，不能混入“全卡通过”。
import assert from 'node:assert/strict';
import { scenario, put, play, hand, unit } from '../tests/helpers/card_scenario.js';

export const remainingChecks = [
  {id:'v_b34_9',description:'渊环：本回合的法术应拥有剧毒',check(){
    const g=scenario(),s=g.players[1].soldiers[0];play(g,'v_b34_9');play(g,'v_fireball',unit(s));
    assert.ok(g.removed.includes(s),'法术仅扣6血，没有执行剧毒秒杀');
  }},
  {id:'v_add_bloodflood',description:'铁血洪流：在场时我方召唤量翻倍',check(){
    const g=scenario(),p=g.players[0];play(g,'v_add_bloodflood');const n=p.soldiers.length;
    play(g,'v_b33_9');assert.equal(p.soldiers.length-n,6,'幽谷孤星仍然只召唤3个特勤');
  }},
  {id:'v_b27_7',description:'时间机器：主动回溯所需的上回合快照',check(){
    const g=scenario(),s=play(g,'v_b27_7');for(let i=0;i<4;i++)g.endTurn(g.currentPlayer.id);
    assert.ok(s.echoes.length,'未记录单体回溯快照，也没有对应的主动操作');
  }},
  {id:'v_b23_5',description:'猿猴眼线：每回合可查看并排列牌库顶3张',check(){
    const g=scenario(),s=play(g,'v_b23_5');assert.equal(g.useSkill('p1',s.instanceId).ok,true,'卡只有被动标记，没有可用的排序操作');
  }},
  {id:'v_b37_8',description:'聚能压缩：指定一张手牌士兵，并实际触发获得的战吼',check(){
    const g=scenario(),p=g.players[0],c=hand(g,'v_b37_8'),chosen=hand(g,'v_infantry'),other=hand(g,'v_infantry');g.preparePlay('p1',c.instanceId);
    const pending=g.pendingChoices[0];assert.equal(pending?.kind,'handTarget','应选择手牌士兵，不能要求选择场上单位');
    g.resolveChoice('p1',pending.cards.indexOf(chosen.instanceId));assert.ok(chosen.grantedBattlecry);assert.ok(!other.grantedBattlecry);
    const n=p.hand.length;g.preparePlay('p1',chosen.instanceId);g.confirmPlay('p1',{type:'hero',playerId:'p2'});
    assert.equal(p.hand.length,n,'获得的战吼应实际摸1张牌');assert.equal(g.players[1].hp,24);
  }},
  {id:'v_b37_3',description:'抽调援护：可选择不弃牌，而不是强制弃尽武器/法术',check(){
    const g=scenario(),c=hand(g,'v_b37_3'),kept=hand(g,'v_fireball');g.preparePlay('p1',c.instanceId);
    assert.ok(g.players[0].hand.includes(kept.instanceId),'未询问便自动弃掉了可选的法术牌');
  }},
];

export function auditRemainingChecks(){
  return remainingChecks.map(({id,description,check})=>{
    try{check();return {id,description,status:'passed'};}
    catch(e){return {id,description,status:'unresolved',actual:e.message};}
  });
}
