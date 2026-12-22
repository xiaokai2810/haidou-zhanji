import { actSquad } from './squad-engine.js';

// A shortcut for existing per-hero commands. No formation confers a hidden bonus.
export const FORMATIONS = [
  {id:'hunt', name:'突袭后排', hint:'突进与爆发集中火力。敌方留控制时，切入容易受阻。'},
  {id:'guard', name:'护核反打', hint:'前排留控制，辅助保护后排，输出位先清前排。'},
  {id:'siege', name:'牵制推进', hint:'安排一人留技能。存活后能强化推进，代价是正面输出下降。'},
];

export function formationOrders(game, team, indices, id, db) {
  if(game.phase!=='plan'||!FORMATIONS.some(f=>f.id===id))throw new Error('当前无法使用此阵型');
  const heroes=game.teams[team].heroes;
  const units=indices.map(index=>{
    const h=heroes[index], c=db.champions.find(c=>c.id===h.championId);
    const has=tag=>c.tags.includes(tag);
    return {index,h, ranged:c.stats.attackrange>=400&&!h.augmentIds.includes('draw_your_sword'), tank:has('Tank'), support:has('Support'),
      diver:has('Fighter')||has('Assassin'), marksman:has('Marksman')};
  });
  const splitter=units.find(u=>u.diver&&!u.support)||units.find(u=>u.tank)||units[0];
  return units.map(u=>{
    let tacticId, targetId='frontline';
    if(id==='hunt'){
      tacticId=u.diver?'dive':u.tank?'engage':u.support?'control':u.marksman?'execute':'burst';
      targetId=u.support||tacticId==='engage'?'frontline':'backline';
    }else if(id==='guard'){
      tacticId=u.support?'peel':u.tank||u.diver?'control':u.ranged?'kite':'sustain';
    }else{
      tacticId=u===splitter?'split':u.support?'peel':u.h.itemIds.includes('3084')?'steel':u.ranged?'poke':'sustain';
    }
    return {heroIndex:u.index,tacticId,targetId};
  });
}

export function applyFormation(game, team, indices, id, db) {
  return formationOrders(game,team,indices,id,db).reduce((state,order)=>
    actSquad(state,{team,type:'plan',...order},db),game);
}
