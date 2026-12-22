import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createSquad,actSquad,autoTeam,getHeroPanel} from '../src/squad-engine.js';
import {getItemPreview,getTeamAdvice,getPreparation,getHeroGoal} from '../src/squad-coach.js';
const db=Object.fromEntries(['champions','items','augments'].map(name=>[name,JSON.parse(fs.readFileSync(new URL(`../public/data/${name}.json`,import.meta.url)))]));
function shop(){let g=createSquad({db,seed:'coach'});while(g.phase!=='shop')g=autoTeam(g,g.teams[0].ready?1:0,db);return g;}

test('equipment preview exactly matches server component consumption, cost and panel change without mutating',()=>{
  const g=shop(),hero=g.teams[0].heroes[0];
  const item=db.items.find(i=>i.category==='legendary'&&i.purchasable!==false&&i.from?.length&&i.from.every(id=>db.items.some(c=>c.id===id)));
  hero.gold=10000;hero.itemIds=[...item.from];
  const saved=structuredClone(g),before=getHeroPanel(hero,g,db);
  const preview=getItemPreview(hero,g,db,item.id);
  assert.ok(preview.canBuy);assert.equal(preview.consumed.length,item.from.length);assert.deepEqual(g,saved);
  const bought=actSquad(g,{team:0,heroIndex:0,type:'buy',itemId:item.id},db),after=getHeroPanel(bought.teams[0].heroes[0],bought,db);
  assert.equal(hero.gold-bought.teams[0].heroes[0].gold,preview.cost);
  for(const delta of preview.deltas)assert.equal(delta.value,Math.round((after.stats[delta.key]-before.stats[delta.key])*100)/100);
});

test('preview reports unaffordable, duplicate, full-slot and consumable purchases before submission',()=>{
  const g=shop(),h=g.teams[0].heroes[0];h.gold=0;
  assert.match(getItemPreview(h,g,db,'3084').reason,/还差/);
  h.gold=10000;h.itemIds=['3084'];assert.match(getItemPreview(h,g,db,'3084').reason,/同一件/);
  h.itemIds=Array(6).fill('1055');assert.match(getItemPreview(h,g,db,'3084').reason,/已满/);
  h.itemIds=[];const consume=db.items.find(i=>i.tags?.includes('Consumable'));
  assert.equal(getItemPreview(h,g,db,consume.id).canBuy,false);
});

test('scouting cannot expose hidden enemy choices even if supplied the full server state',()=>{
  let g=shop();while(g.phase!=='plan')g=autoTeam(g,g.teams[0].ready?1:0,db);
  const initial=getTeamAdvice(g,0,db);
  for(const h of g.teams[1].heroes){h.tacticId='dive';h.targetId=3;h.augmentOffers=['eureka'];}
  g.teams[1].eventChoiceId='secret-choice';
  assert.deepEqual(getTeamAdvice(g,0,db),initial);
});

test('preparation lists only owned heroes and goals reflect each hero actual growth',()=>{
  let g=createSquad({db,seed:'prep'});let rows=getPreparation(g,0,[1,4],db);
  assert.deepEqual(rows.map(r=>r.index),[1,4]);assert.ok(rows.every(r=>!r.ready));
  g=shop();assert.ok(getPreparation(g,0,[0],db)[0].ready,'saving gold is valid');
  const h=g.teams[0].heroes[0];h.itemIds=['3084'];h.growth['3084']=325;
  const goal=getHeroGoal(h,g,db);assert.equal(goal.progress,325);assert.equal(goal.target,2200);
});

test('preview warns when spending would block a paid event and surfaces the linked gear',()=>{
  const g=shop(),h=g.teams[0].heroes[0];
  h.augmentIds=['quest_steel_your_heart'];h.gold=3000;
  const preview=getItemPreview(h,g,db,'3084');
  assert.ok(preview.canBuy&&preview.notes.some(n=>n.includes('事件费用')));
  assert.ok(preview.notes.some(n=>n.includes('激活联动')));
  assert.match(getHeroGoal(h,g,db).text,/心之钢/);
  h.itemIds=['3084'];
  assert.equal(getHeroGoal(h,g,db).target,300);
});
