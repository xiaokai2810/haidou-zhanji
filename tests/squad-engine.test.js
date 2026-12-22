import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSquad, actSquad, autoTeam, autoHero, viewSquad, getHeroPanel, LEVELS, classifyOutcome, ACHIEVEMENTS } from '../src/squad-engine.js';
const db = Object.fromEntries(['champions', 'items', 'augments'].map(key => [key, JSON.parse(fs.readFileSync(new URL(`../public/data/${key}.json`, import.meta.url)))]));
function until(game, target, catalog = db) {
  let steps = 0;
  while (game.phase !== target && steps++ < 120) {
    const team = game.teams[0].ready ? 1 : 0;
    game = autoTeam(game, team, catalog);
  }
  assert.equal(game.phase, target);
  return game;
}
function full(seed, catalog = db) { return until(createSquad({db: catalog, seed}), 'finished', catalog); }

test('seven full fights follow the requested levels; all ten units keep separate inventory and four selections with transmutation extras', () => {
  const game = full('seven-round-contract');
  assert.deepEqual(game.history.map(r => r.level), LEVELS);
  assert.equal(game.history.length, 7);
  assert.equal(game.round, 7);
  assert.ok(game.result);
  assert.equal(new Set(game.teams.flatMap(t => t.heroes.map(h => h.championId))).size, 10);
  for (const team of game.teams) for (const hero of team.heroes) {
    assert.equal(hero.augmentSelections, 4);
    assert.ok(hero.augmentIds.length >= 4 && hero.augmentIds.length <= 8);
    assert.ok(hero.itemIds.length <= 6 && hero.gold >= 0);
    assert.ok(hero.level === 18);
    assert.equal(hero.deaths, game.history.reduce((sum, report) => sum + report.heroStats[team.id][hero.index].deaths, 0));
  }
  for (const report of game.history) {
    assert.deepEqual(report.deaths, report.heroStats.map(rows => rows.reduce((sum, h) => sum + h.deaths, 0)));
    assert.equal(report.winner, report.deaths[0] === report.deaths[1] ? null : report.deaths[0] < report.deaths[1] ? 0 : 1);
    for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) {
      const income = report.income[t][i];
      assert.equal(income.total, income.base + income.victory + income.kills + income.assists + income.shutdown + income.comeback);
      assert.equal(income.total, report.gold[t][i]);
    }
  }
});

test('server seed reproduces all offers, casualties, growth and rewards', () => {
  assert.deepEqual(full('same-seed'), full('same-seed'));
  assert.notDeepEqual(createSquad({db,seed:'a'}).teams, createSquad({db,seed:'b'}).teams);
});

test('one-hero automatic configuration cannot modify another hero or lock the team', () => {
  const original = createSquad({db,seed:52});
  const before = structuredClone(original);
  const next = autoHero(original, 0, 2, db);
  assert.deepEqual(original, before);
  assert.ok(next.teams[0].heroes[2].championId);
  assert.equal(next.teams[0].ready, false);
  for (const team of [0,1]) for (let index=0;index<5;index++) if (team !== 0 || index !== 2) assert.deepEqual(next.teams[team].heroes[index],original.teams[team].heroes[index]);
  assert.throws(() => actSquad(next,{team:0,type:'ready'},db), /五名/);
  assert.throws(() => autoHero(next,0,6,db), /英雄位置/);
});

test('random choices, one reroll, and four-slot augment progression are enforced', () => {
  let game = createSquad({db,seed:33});
  const offers = [...game.teams[0].heroes[0].heroOffers];
  assert.throws(() => actSquad(game,{team:0,heroIndex:0,type:'pick-hero',championId:'not-a-hero'},db), /随机/);
  game = actSquad(game,{team:0,heroIndex:0,type:'reroll-hero'},db);
  assert.ok(game.teams[0].heroes[0].heroOffers.every(id => !offers.includes(id)));
  assert.throws(() => actSquad(game,{team:0,heroIndex:0,type:'reroll-hero'},db), /次数/);
  game = until(game,'augment');
  const hero = game.teams[0].heroes[0];
  assert.equal(hero.augmentOffers.length,3);
  assert.ok(hero.augmentOffers.every(id=>db.augments.find(a=>a.id===id).rarity===game.offerRarity));
  const first = [...hero.augmentOffers];
  game = actSquad(game,{team:0,heroIndex:0,type:'reroll-augment'},db);
  assert.ok(game.teams[0].heroes[0].augmentOffers.every(id=>!first.includes(id)));
  assert.throws(()=>actSquad(game,{team:0,heroIndex:0,type:'reroll-augment'},db),/次数/);
  game = actSquad(game,{team:0,heroIndex:0,type:'pick-augment',augmentId:game.teams[0].heroes[0].augmentOffers[0]},db);
  assert.equal(game.teams[0].heroes[0].augmentOffers.length,0);
  assert.throws(()=>actSquad(game,{team:0,heroIndex:0,type:'pick-augment',augmentId:first[0]},db),/候选/);
});

test('shopping charges each hero, consumes components, rejects impossible buys and refunds at 70%', () => {
  let game = until(createSquad({db,seed:7}),'shop');
  const hero = game.teams[0].heroes[0];
  const component = db.items.find(i=>i.category==='component' && (i.shopCost??i.gold)<2000 && i.purchasable!==false);
  const cost = component.shopCost??component.gold;
  const gold = hero.gold;
  const other = structuredClone(game.teams[0].heroes[1]);
  game = actSquad(game,{team:0,heroIndex:0,type:'buy',itemId:component.id},db);
  assert.equal(game.teams[0].heroes[0].gold,gold-cost);
  assert.deepEqual(game.teams[0].heroes[1],other);
  game = actSquad(game,{team:0,heroIndex:0,type:'sell',itemId:component.id},db);
  assert.equal(game.teams[0].heroes[0].gold,gold-cost+Math.floor(cost*.7));
  assert.throws(()=>actSquad(game,{team:0,heroIndex:0,type:'buy',itemId:'fake'},db),/无法/);
  game.teams[0].heroes[0].gold=0;
  assert.throws(()=>actSquad(game,{team:0,heroIndex:0,type:'buy',itemId:component.id},db),/不足/);
  const upgrade = db.items.find(i=>i.category==='legendary' && i.purchasable!==false && i.from?.length && i.from.every(id=>db.items.some(c=>c.id===id)));
  const unit=game.teams[0].heroes[0]; unit.itemIds=[...upgrade.from];unit.gold=10000;
  const discount=upgrade.from.reduce((n,id)=>{const c=db.items.find(x=>x.id===id);return n+(c.shopCost??c.gold);},0);
  game=actSquad(game,{team:0,heroIndex:0,type:'buy',itemId:upgrade.id},db);
  assert.deepEqual(game.teams[0].heroes[0].itemIds,[upgrade.id]);
  assert.equal(game.teams[0].heroes[0].gold,10000-Math.max(0,(upgrade.shopCost??upgrade.gold)-discount));
});

test('opponent choices and RNG remain hidden until simultaneous commitment', () => {
  let game=createSquad({db,seed:71});
  const concealed = state => viewSquad(state,0).teams[1].heroes[0];
  const draft = concealed(game);
  game=actSquad(game,{type:'reroll-hero',team:1,heroIndex:0},db);
  game=autoHero(game,1,0,db);
  assert.deepEqual(concealed(game),draft);
  let view=viewSquad(game,0);
  assert.equal(view.rng,undefined); assert.equal(view.teams[1].heroes[0].championId,null); assert.deepEqual(view.teams[1].heroes[0].heroOffers,[]);
  game=until(game,'augment');
  const previous = concealed(game);
  game=actSquad(game,{type:'reroll-augment',team:1,heroIndex:0},db);
  game=autoHero(game,1,0,db);
  assert.deepEqual(concealed(game),previous);
  view=viewSquad(game,0); assert.deepEqual(view.teams[1].heroes[0].augmentIds,[]);
  game=until(game,'shop');
  const stacked = structuredClone(game), rival = stacked.teams[1].heroes[0];
  rival.itemIds = ['3084']; rival.published.itemIds = [...rival.itemIds];
  rival.growth['3084'] = rival.published.growth['3084'] = 220;
  const sold=actSquad(stacked,{type:'sell',team:1,heroIndex:0,itemId:'3084'},db);
  assert.deepEqual(concealed(sold),concealed(stacked));
  game=autoHero(game,1,0,db);
  view=viewSquad(game,0); assert.deepEqual(view.teams[1].heroes[0].itemIds,[]);
  game=until(game,'plan'); game=actSquad(game,{team:1,heroIndex:0,type:'plan',tacticId:'dive',targetId:3},db);
  view=viewSquad(game,0);assert.equal(view.teams[1].heroes[0].tacticId,null);assert.equal(view.teams[1].heroes[0].targetId,null);
  assert.throws(()=>actSquad(game,{team:0,heroIndex:0,type:'plan',tacticId:'dive',targetId:9},db),/无效优先目标/);
});

test('death-count outcome includes overwhelming, costly victory and actual simulated draws', () => {
  assert.deepEqual(classifyOutcome([0,5]),{winner:0,labels:['大获全胜','全军覆没']});
  assert.deepEqual(classifyOutcome([4,5]),{winner:0,labels:['惨胜','惜败']});
  assert.deepEqual(classifyOutcome([5,2]),{winner:1,labels:['战败','胜利']});
  assert.deepEqual(classifyOutcome([5,5]),{winner:null,labels:['平局','平局']});
  const tankDb=structuredClone(db);
  for(const c of tankDb.champions){c.tags=['Tank'];c.stats.hp=1000000;c.stats.hpperlevel=0;c.stats.attackdamage=1;c.stats.attackdamageperlevel=0;}
  // Huge HP does not protect against percent-max-HP effects. Isolate the timeout fixture.
  tankDb.augments = tankDb.augments.filter(a => !['firebrand', 'slime_time'].includes(a.id));
  const game=full('nobody-dies',tankDb);
  for(const report of game.history){assert.deepEqual(report.deaths,[0,0]);assert.deepEqual(report.labels,['平局','平局']);assert.equal(report.seconds,50);}
  assert.equal(game.result.winner,null);
});

test('growth and achievements stay finite; an achievement is awarded once per hero per match', () => {
  let game=until(createSquad({db,seed:19}),'plan');
  for(const team of game.teams) for(const hero of team.heroes){hero.championId='Veigar';hero.augmentIds=['stackosaurusrex','phenomenal_evil','eureka'];hero.itemIds=['3089','3084'];}
  // Force an eligible first trigger while still evaluating the engine's real PRNG.
  game.rng=1;
  game=until(game,'finished');
  const seen=new Set();
  for(const report of game.history) for(const achievement of report.achievements){
    const key=`${achievement.team}/${achievement.heroIndex}/${achievement.id}`;
    assert.ok(!seen.has(key));seen.add(key);assert.equal(achievement.first,true);
  }
  assert.ok(seen.size>0);
  for(const team of game.teams) for(const hero of team.heroes){
    assert.ok((hero.growth.champion||0)<=350);assert.ok((hero.growth.phenomenal_evil||0)<=240);assert.ok((hero.growth['3084']||0)<=2200);
    for(const value of Object.values(getHeroPanel(hero,game,db).stats))assert.ok(Number.isFinite(value));
  }
  for(const a of ACHIEVEMENTS){assert.equal(a.maxPerHero,1);assert.ok(a.source.startsWith('https://'));assert.match(a.model,/模拟/);}
});

test('victory grants more base income, comeback is capped, and progress continues after a near-destroyed base', () => {
  let game=until(createSquad({db,seed:'economic-check'}),'plan');
  game.teams[0].baseHp=5;game.teams[1].baseHp=5;
  game.teams[0].score=0;game.teams[1].score=12;
  game=until(game,'aftermath');
  assert.ok(game.roundReport.income[0].every(i=>i.comeback<=400));
  if(game.roundReport.winner!==null)assert.ok(game.roundReport.income[game.roundReport.winner].every(i=>i.victory===350));
  game=until(game,'finished');
  assert.equal(game.history.length,7);
});

test('same seed and builds can reverse a fight when the team changes its combat choices', () => {
  let game=until(createSquad({db,seed:'strategy-1'}),'plan');
  for(let t=0;t<2;t++)for(let i=0;i<5;i++)game=autoHero(game,t,i,db);
  const resolve = source => actSquad(actSquad(source,{type:'ready',team:0},db),{type:'ready',team:1},db);
  const coordinated=resolve(game);
  let split=game;
  for(let i=0;i<5;i++)split=actSquad(split,{type:'plan',team:0,heroIndex:i,tacticId:'split',targetId:'backline'},db);
  const distracted=resolve(split);
  assert.equal(coordinated.roundReport.winner,0);
  assert.equal(distracted.roundReport.winner,1);
  assert.equal(game.rng,split.rng, 'planning itself must not consume combat RNG');
  assert.deepEqual(game.teams.map(t=>t.heroes.map(h=>h.itemIds)),split.teams.map(t=>t.heroes.map(h=>h.itemIds)));
});

test('26.21 chaos transmutation resolves two unique augments in one selection', () => {
  let game=until(createSquad({db,seed:234}),'augment');
  game.teams[0].heroes[0].augmentOffers=['transmute_chaos','deft','recursion'];
  game=actSquad(game,{team:0,heroIndex:0,type:'pick-augment',augmentId:'transmute_chaos'},db);
  const hero=game.teams[0].heroes[0];
  assert.equal(hero.augmentSelections,1);
  assert.equal(hero.augmentIds.length,2);
  assert.equal(new Set(hero.augmentIds).size,2);
  assert.ok(hero.augmentIds.every(id=>!id.startsWith('transmute_')));
  assert.equal(hero.augmentOffers.length,0);
});

test('stat conversion augments consume converted item stats and cannot loop to infinity', () => {
  const game=until(createSquad({db,seed:99}),'shop');
  const hero=game.teams[0].heroes[0];hero.itemIds=['3084','3003'];hero.augmentIds=[];
  const base=getHeroPanel(hero,game,db);
  hero.augmentIds=['gift_of_the_drowned','no_mana_no_problem','lich_brain','mind_to_matter','eureka'];
  const converted=getHeroPanel(hero,game,db);
  assert.ok(converted.stats.mp<base.stats.mp);
  assert.ok(converted.stats.lethality>base.stats.lethality);
  assert.ok(converted.stats.ap>base.stats.ap);
  assert.ok(converted.stats.haste<=base.stats.haste+150);
  assert.deepEqual(getHeroPanel(hero,game,db),converted);
});

test('Soul Eater second-slot 300 HP and control-triggered permanent growth are explicit', () => {
  let game=until(createSquad({db,seed:'cc-growth'}),'plan');
  const hero=game.teams[0].heroes[0];hero.championId='Alistar';hero.itemIds=['3084','3065','4401'];hero.augmentIds=['deft'];
  const initial=getHeroPanel(hero,game,db).stats.hp;
  hero.augmentIds.push('soul_eater');
  assert.equal(getHeroPanel(hero,game,db).stats.hp,initial+300);
  hero.tacticId='control';
  game=actSquad(actSquad(game,{type:'ready',team:0},db),{type:'ready',team:1},db);
  const after=game.teams[0].heroes[0];
  assert.ok(after.growth.soul_eater>0 && after.growth.soul_eater<=360);
  assert.equal(after.growth.soul_eater,game.roundReport.heroStats[0][0].controlHits*30);
  assert.ok(game.roundReport.growthEvents.some(e=>e.key==='soul_eater'&&e.team===0&&e.heroIndex===0));
  assert.equal(getHeroPanel(after,game,db).coverage,1);
});

test('Slap Around adaptive force feeds Eureka and loses half its stacks on death', () => {
  let game=until(createSquad({db,seed:'slap-cycle'}),'plan');
  const hero=game.teams[0].heroes[0];hero.championId='Syndra';hero.augmentIds=['slap_around','eureka'];hero.itemIds=[];
  const baseline=getHeroPanel(hero,game,db);
  hero.growth.slap_around=10;
  const stacked=getHeroPanel(hero,game,db);
  assert.equal(stacked.stats.ap,baseline.stats.ap+100);
  assert.equal(stacked.stats.haste,baseline.stats.haste+30);
  const fragileDb=structuredClone(db);fragileDb.champions.find(c=>c.id==='Syndra').stats.hp=1;
  game=actSquad(actSquad(game,{type:'ready',team:0},fragileDb),{type:'ready',team:1},fragileDb);
  const stats=game.roundReport.heroStats[0][0];const after=game.teams[0].heroes[0];
  assert.equal(stats.deaths,1);
  assert.equal(after.growth.slap_around,Math.floor(Math.min(30,10+stats.controlHits)*.5));
});

test('Stackosaurus only accelerates champion skill stacks, and consumables cannot occupy slots', async () => {
  const {isPurchasableSquadItem,isModeledAugment}=await import('../src/squad-engine.js');
  let game=until(createSquad({db,seed:'stack-scope'}),'shop');
  for(const item of db.items.filter(i=>i.category==='consumable'||i.tags?.includes('Consumable'))){
    assert.equal(isPurchasableSquadItem(item),false);
    assert.throws(()=>actSquad(game,{type:'buy',team:0,heroIndex:0,itemId:item.id},db),/消耗品/);
  }
  assert.equal(isModeledAugment('soul_eater'),true);assert.equal(isModeledAugment('slap_around'),true);
  game=until(game,'plan');
  // High HP keeps both variants alive for the full 50-second observation window.
  const tankDb=structuredClone(db);for(const c of tankDb.champions)c.stats.hp=1000000;
  const hero=game.teams[0].heroes[0];hero.championId='Nasus';hero.augmentIds=['phenomenal_evil'];hero.itemIds=[];
  const resolve=source=>actSquad(actSquad(source,{type:'ready',team:0},tankDb),{type:'ready',team:1},tankDb);
  const normal=resolve(game);
  const doubled=structuredClone(game);doubled.teams[0].heroes[0].augmentIds.push('stackosaurusrex');
  const accelerated=resolve(doubled);
  assert.equal(normal.teams[0].heroes[0].growth.phenomenal_evil,accelerated.teams[0].heroes[0].growth.phenomenal_evil);
  assert.ok(accelerated.teams[0].heroes[0].growth.champion>=normal.teams[0].heroes[0].growth.champion*2);
});

test('encounter choices are editable without rewards, settle exactly once, and cannot overdraw', async () => {
  const {ENCOUNTERS,resolveEncounter}=await import('../src/squad-events.js');
  let game=until(createSquad({db,seed:'event-payments'}),'plan');
  game.encounter={...structuredClone(ENCOUNTERS.find(e=>e.id==='supply_cart')),round:game.round,defaultChoiceId:'steady'};
  const before=game.teams.map(t=>t.heroes.map(h=>h.gold));const rng=game.rng;
  for(const choiceId of ['salvage_cart','buy_bandages','salvage_cart'])game=actSquad(game,{type:'event-choice',team:0,choiceId},db);
  assert.deepEqual(game.teams.map(t=>t.heroes.map(h=>h.gold)),before);
  assert.equal(game.rng,rng);
  const settled=resolveEncounter(game);const after=game.teams.map(t=>t.heroes.map(h=>h.gold));
  assert.equal(game.rng,rng);
  assert.deepEqual(resolveEncounter(game),settled);
  assert.deepEqual(game.teams.map(t=>t.heroes.map(h=>h.gold)),after);
  for(let i=0;i<5;i++)assert.equal(after[0][i],before[0][i]-40+settled[0].effects.goldPerHero);
  game=until(createSquad({db,seed:'event-no-money'}),'plan');
  game.encounter={...structuredClone(ENCOUNTERS.find(e=>e.id==='supply_cart')),round:game.round,defaultChoiceId:'steady'};
  game.teams[0].heroes[3].gold=0;
  assert.throws(()=>actSquad(game,{type:'event-choice',team:0,choiceId:'buy_bandages'},db),/余额不足/);
  game.teams[0].eventChoiceId='buy_bandages';
  assert.equal(resolveEncounter(game)[0].choiceId,'steady');
  assert.ok(game.teams[0].heroes.every(h=>h.gold>=0));
});

test('event RNG has independent equivalent team lanes and choice clicks cannot reroll', async () => {
  const {ENCOUNTERS,resolveEncounter}=await import('../src/squad-events.js');
  const encounter={...structuredClone(ENCOUNTERS.find(e=>e.id==='flickering_portal')),round:1};
  let totals=[0,0],different=0;
  for(let seed=0;seed<1200;seed++){
    const game={round:1,eventSeed:seed,rng:123,encounter,teams:[0,1].map(id=>({id,eventChoiceId:'blind_jump',heroes:[{gold:1000,totalGold:1000}]}))};
    const results=resolveEncounter(game);
    totals[0]+=Number(results[0].success);totals[1]+=Number(results[1].success);
    different+=Number(results[0].success!==results[1].success);
    assert.equal(game.rng,123);
  }
  assert.ok(Math.abs(totals[0]-totals[1])<100);
  assert.ok(totals.every(n=>n>660&&n<900));assert.ok(different>300);
});

test('events affect combat and siege through disclosed effects', async () => {
  const {ENCOUNTERS}=await import('../src/squad-events.js');
  let base=until(createSquad({db,seed:'event-combat'}),'plan');
  base.encounter={...structuredClone(ENCOUNTERS.find(e=>e.id==='cold_forge')),round:base.round,defaultChoiceId:'steady'};
  for(const team of base.teams)for(const hero of team.heroes){hero.gold=1000;hero.augmentIds=[];hero.itemIds=[];hero.tacticId='balanced';}
  const tankDb=structuredClone(db);for(const c of tankDb.champions)c.stats.hp=1000000;
  const resolve=g=>actSquad(actSquad(g,{type:'ready',team:0},tankDb),{type:'ready',team:1},tankDb);
  const ordinary=resolve(base);
  const boosted=resolve(actSquad(base,{type:'event-choice',team:0,choiceId:'temper'},db));
  assert.ok(boosted.roundReport.snapshots[1].damage[0]>ordinary.roundReport.snapshots[1].damage[0]);
  assert.equal(boosted.roundReport.encounterResults[0].effects.attackPct,.03);
  assert.equal(boosted.roundReport.encounterResults[0].costPerHero,70);
  const push=g=>{
    g.roundReport.winner=0;g.roundReport.survivors[0]=[0,1,2,3,4];
    g=actSquad(g,{team:0,type:'objective',objectiveId:'push_tower'},db);
    g=actSquad(g,{team:1,type:'objective',objectiveId:'farm_wave'},db);
    return actSquad(actSquad(g,{type:'ready',team:0},db),{type:'ready',team:1},db);
  };
  const noSiege=push(structuredClone(ordinary));
  const siege=structuredClone(ordinary);siege.roundReport.encounterResults[0].effects.siegePct=.18;
  const withSiege=push(siege);
  assert.ok(withSiege.roundReport.objectives[0].damage>noSiege.roundReport.objectives[0].damage);
});

test('legacy saves lazily acquire the same visible event; enemy choices and seeds stay private', () => {
  const legacy=until(createSquad({db,seed:'legacy-event'}),'plan');
  delete legacy.eventSeed;delete legacy.encounter;delete legacy.encounterSettlement;
  for(const team of legacy.teams)delete team.eventChoiceId;
  const before=structuredClone(legacy);const seen=viewSquad(legacy,0);
  assert.deepEqual(legacy,before);
  assert.equal(seen.eventSeed,undefined);assert.equal(seen.rng,undefined);assert.equal(seen.encounterSettlement,undefined);
  assert.equal(seen.teams[1].eventChoiceId,null);
  const migrated=actSquad(legacy,{type:'event-choice',team:0,choiceId:'steady'},db);
  assert.deepEqual(migrated.encounter,seen.encounter);
  assert.equal(migrated.rng,legacy.rng);
  const resumed=until(migrated,'finished');assert.equal(resumed.history.length,7);
  assert.ok(resumed.history.every(r=>r.encounterResults.length===2));
});

test('reports narrate real casualties and keep bounded second-based snapshots', () => {
  const game=full('chronicle-contract');
  assert.equal(new Set(game.history.map(r=>r.encounter.id)).size,7);
  for(const report of game.history){
    assert.ok(report.narrative.opening.includes(String(report.round)));
    assert.match(report.narrative.closing,/阵亡/);
    assert.equal(report.encounterResults.length,2);
    assert.ok(report.highlights.length>0 && report.highlights.length<=14);
    assert.ok(report.snapshots.length>=2 && report.snapshots.length<=12);
    assert.equal(report.snapshots[0].time,0);assert.equal(report.snapshots.at(-1).time,report.seconds);
    assert.deepEqual(report.snapshots.at(-1).alive,report.deaths.map(n=>5-n));
    for(let i=1;i<report.snapshots.length;i++)assert.ok(report.snapshots[i].time>report.snapshots[i-1].time);
    for(const point of report.snapshots)assert.ok(point.hp.flat().every(n=>Number.isFinite(n)&&n>=0&&n<=1));
    for(const highlight of report.highlights.filter(h=>h.type==='kill'))assert.ok(report.events.some(e=>e.time===highlight.time&&e.heroIndex===highlight.heroIndex));
  }
});

test('stage restrictions apply to all ten offers, rerolls and gold/chaos transformations', () => {
  const stage = card => card.offerStages;
  let game = createSquad({db, seed: 'stages'});
  for (let i = 1; i <= 4; i++) {
    game = until(game, 'augment');
    assert.equal(game.round, [1,2,4,6][i-1]);
    const allowed = id => stage(db.augments.find(a => a.id === id)).includes(i);
    for (const side of game.teams) for (const hero of side.heroes) {
      assert.ok(hero.augmentOffers.every(allowed));
      game = actSquad(game, {team: side.id, heroIndex: hero.index, type:'reroll-augment'}, db);
      assert.ok(game.teams[side.id].heroes[hero.index].augmentOffers.every(allowed));
    }
    game = until(game, 'shop');
  }
  const custom = {...db, augments: [
    {id:'transmute_gold', rarity:'gold'}, {id:'legacy_only', rarity:'gold', offerStages:[]},
    {id:'hand_of_baron', rarity:'gold', offerStages:[2]}, {id:'fortified', rarity:'gold', offerStages:[1]},
    {id:'soul_eater', rarity:'silver'},
  ]};
  game = until(createSquad({db,seed: 'stages-chaos'}), 'augment');
  game.teams[0].heroes[0].augmentOffers = ['transmute_gold', 'transmute_chaos'];
  const pick = augmentId => actSquad(game, {team:0,heroIndex:0,type:'pick-augment',augmentId}, custom).teams[0].heroes[0];
  assert.deepEqual(pick('transmute_gold').augmentIds, ['fortified']);
  const chaos = pick('transmute_chaos');
  assert.deepEqual([...chaos.augmentIds].sort(), ['fortified','soul_eater']);
  assert.deepEqual(chaos.augmentStages, [1,1]);
  const initial = getHeroPanel(chaos,game,db).stats;
  chaos.augmentStages = [2,2];
  assert.equal(getHeroPanel(chaos,game,db).stats.hp, initial.hp+300);
});

test('tank cards multiply bonus defenses only, with stronger guard below 40% health', () => {
  const game = until(createSquad({db,seed:'guard'}),'plan');
  const hero = game.teams[0].heroes[0];
  hero.itemIds = ['3075','4401'];
  hero.augmentIds = [];
  const {base,stats} = getHeroPanel(hero,game,db);
  hero.augmentIds = ['fortified','mystic_guard','steadfaster_presence'];
  for (const lowHealth of [false,true]) {
    const guarded = getHeroPanel(hero,game,db,{lowHealth}).stats;
    for (const key of ['armor','mr']) {
      const expected = base[key] + (stats[key]-base[key]+20)*1.25*(lowHealth ? 1.32 : 1.16);
      assert.ok(Math.abs(guarded[key]-expected) < 1e-6);
    }
    assert.equal(guarded.tenacity,lowHealth ? 40 : 20);
  }
});

test('26.24 Big Shot, One Hit Wonder and item upgrades use the actual inventory', () => {
  let game = until(createSquad({db,seed:'build-check'}),'augment');
  for (const [heroIndex,augmentId] of ['upgrade_ravenous_hydra','upgrade_sundered_sky'].entries()) {
    const hero = game.teams[0].heroes[heroIndex];
    hero.augmentOffers = [augmentId];
    game = actSquad(game,{type:'pick-augment',team:0,heroIndex,augmentId},db);
    assert.equal(game.teams[0].heroes[heroIndex].gold,hero.gold+500);
    const hidden = viewSquad(game,1).teams[0].heroes[heroIndex];
    assert.deepEqual(hidden.augmentIds,[]);
    assert.deepEqual(hidden.augmentStages,[]);
    assert.equal(hidden.totalGold,hero.totalGold);
  }
  const hero = game.teams[0].heroes[0];
  assert.equal(getHeroPanel(hero,game,db).stats.lifesteal,0);
  hero.itemIds = ['3074','3031','3006'];
  const {base,stats} = getHeroPanel(hero,game,db);
  assert.equal(stats.lifesteal,20);
  hero.augmentIds.push('big_shot','one_hit_wonder','bread_and_butter');
  const build = getHeroPanel(hero,game,db).stats;
  assert.equal(build.ad,stats.ad+40+.1*(stats.ad-base.ad));
  assert.ok(build.as<stats.as && build.bonusCritDamage>35);
  assert.equal(build.singleSpellBonus,(stats.haste+100)*.75);
});

function fightFixture() {
  const game = until(createSquad({db,seed:'fight-fixture'}),'plan');
  for (const side of game.teams) for (const hero of side.heroes) {
    hero.championId = 'Sion'; hero.augmentIds = []; hero.itemIds = [];
    hero.targetId = hero.index; hero.tacticId = 'sustain';
  }
  return game;
}
function resolveFight(game, db) {
  return actSquad(actSquad(game,{type:'ready',team:0},db),{type:'ready',team:1},db);
}

test('the combat report preserves pre-evolution gear, order, damage taken and timed procs', () => {
  const game = fightFixture();
  const hero = game.teams[0].heroes[0];
  hero.itemIds = ['3004','6610'];
  hero.growth['evolve:3004'] = 1;
  hero.augmentIds = ['upgrade_sundered_sky','slime_time','one_hit_wonder','recursion'];
  const catalog = structuredClone(db);
  Object.assign(catalog.champions.find(c=>c.id==='Sion').stats,{hp:20000,armor:1000,spellblock:1000});
  const result = resolveFight(game,catalog);
  const stat = result.roundReport.heroStats[0][0];
  assert.equal(result.roundReport.seconds,50);
  assert.deepEqual(stat.itemIds,hero.itemIds);
  assert.deepEqual(stat.augmentIds,hero.augmentIds);
  assert.equal(stat.tacticId,hero.tacticId);
  assert.equal(stat.targetId,hero.targetId);
  assert.ok(stat.taken>0);
  assert.ok(result.teams[0].heroes[0].itemIds.includes('3042'));
  assert.equal(stat.skyHits,10);
  assert.equal(stat.slimeHits,8);
  assert.equal(stat.blobs,8);
  assert.equal(stat.oneHitCasts,15);
});

test('Rise only resets after an ultimate kill, with at most three resets', () => {
  const game = fightFixture();
  for (const hero of game.teams[1].heroes) hero.championId = 'Garen';
  for (const hero of game.teams[0].heroes) hero.targetId = 0;
  const hero = game.teams[0].heroes[0];
  hero.augmentIds = ['rise'];
  const catalog = structuredClone(db);
  Object.assign(catalog.champions.find(c=>c.id==='Garen').stats,{hp:90,hpperlevel:0,armor:1000,spellblock:0});
  const stats = () => resolveFight(game,catalog).roundReport.heroStats[0][0];
  assert.equal(stats().recasts,0);
  game.level = 7;
  assert.equal(stats().recasts,3);
  hero.augmentIds.push('back_to_basics');
  assert.equal(stats().recasts,0);
});

test('steel quest converts the initial 300 once, triples later growth, and resets on sale',()=>{
  const game=fightFixture(), h=game.teams[0].heroes[0];
  h.itemIds=['3084'];h.augmentIds=['quest_steel_your_heart'];h.growth={'3084':299};
  const first=resolveFight(game,db);
  const hits=first.roundReport.heroStats[0][0].steelHits;
  assert.ok(hits>0);
  const earned=hits*(22+game.level*2);
  const after=first.teams[0].heroes[0];
  assert.equal(after.growth.steelComplete,1);
  assert.equal(after.growth['3084'],(299+earned)*3);
  assert.equal(first.roundReport.growthEvents.filter(e=>e.key==='steelComplete').length,1);
  h.growth={...after.growth};
  const second=resolveFight(game,db);
  assert.equal(second.teams[0].heroes[0].growth['3084'],after.growth['3084']+second.roundReport.heroStats[0][0].steelHits*(22+game.level*2)*3);
  assert.equal(second.roundReport.growthEvents.filter(e=>e.key==='steelComplete').length,0);
  game.phase='shop';
  const sold=actSquad(game,{team:0,type:'sell',heroIndex:0,itemId:'3084'},db);
  assert.equal(sold.teams[0].heroes[0].growth.steelComplete,undefined);
});

test('a late Heartsteel quest activates on selection and linked purchases take priority',()=>{
  let g=until(createSquad({db,seed:811}),'augment');
  const h=g.teams[0].heroes[0];
  h.itemIds=['3084'];h.augmentOffers=['quest_steel_your_heart'];h.growth={'3084':310};
  g=actSquad(g,{type:'pick-augment',team:0,heroIndex:0,augmentId:h.augmentOffers[0]},db);
  assert.equal(g.teams[0].heroes[0].growth['3084'],930);
  g=until(g,'shop');
  Object.assign(g.teams[0].heroes[1],{gold:3500,augmentIds:['upgrade_sundered_sky']});
  assert.ok(autoHero(g,0,1,db).teams[0].heroes[1].itemIds.includes('6610'));
});

test('crown growth counts assists before the death penalty and raises bonus stats',()=>{
  const game=fightFixture();
  for(const side of game.teams)for(const h of side.heroes){
    h.augmentIds=['heavy_is_the_crown'];h.growth={heavy_is_the_crown:3};h.targetId=0;
  }
  const {stats,base}=getHeroPanel(game.teams[0].heroes[0],game,db);
  assert.equal(stats.ad,base.ad+12.5);
  assert.equal(stats.ap,31.25);
  const finish=resolveFight(game,db);
  const rows=finish.roundReport.heroStats.flat();
  assert.ok(rows.some(r=>r.assists>0));
  assert.ok(rows.some(r=>r.deaths));
  for(const side of finish.teams)for(const h of side.heroes){
    const n=3+h.kills+h.assists;
    assert.equal(h.growth.heavy_is_the_crown,h.deaths?Math.floor(n/2):n);
  }
});
