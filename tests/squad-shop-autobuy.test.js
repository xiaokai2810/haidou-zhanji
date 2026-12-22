import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { actSquad, autoHero, autoTeam, createSquad, viewSquad } from '../src/squad-engine.js';

const db = Object.fromEntries(['champions', 'items', 'augments'].map(key => [
  key, JSON.parse(readFileSync(new URL(`../public/data/${key}.json`, import.meta.url))),
]));
const price = id => {
  const item = db.items.find(item => item.id === id);
  return item.shopCost ?? item.gold;
};
const hero = game => game.teams[0].heroes[0];
function shop() {
  let game = createSquad({db,seed:'auto-shop'});
  while (game.phase !== 'shop') game = autoTeam(game,game.teams[0].ready ? 1 : 0,db);
  game.round = 5;
  Object.assign(hero(game), {championId:'Veigar', augmentIds:[], gold:50000});
  for (const rival of game.teams[1].heroes) rival.championId = 'Jinx';
  return game;
}
const manual = (game,type,itemId) => actSquad(game,{team:0,heroIndex:0,type,itemId},db);
const buyAll = (game,...ids) => ids.reduce((g,id)=>manual(g,'buy',id),game);
const quick = game => autoHero(game,0,0,db);

test('automatic shopping and team delegation preserve manual gear, starters, growth and old saves', () => {
  const game = buyAll(shop(),'1056','3070','3084','6657','126697','3078');
  hero(game).growth = {'3084':920,steelComplete:1,'6657':8,'126697':29};
  assert.deepEqual(hero(quick(game)),hero(game));
  assert.deepEqual(hero(autoTeam(game,0,db)),hero(game));
  const old = structuredClone(game);
  delete hero(old).autoPurchases;
  assert.deepEqual(hero(quick(old)),hero(old));
  assert.deepEqual(hero(autoTeam(old,0,db)),hero(old));
});

test('even AI-bought growth and evolved equipment cannot be cashed out', () => {
  const game = shop();
  for (const itemId of ['3084','126697','6657','3070','3003','3004','3119','2526','3040','3042','3121','2530']) {
    hero(game).itemIds = [itemId,'3078','3748','3153','3031','3047'];
    hero(game).autoPurchases = [itemId];
    assert.deepEqual(hero(quick(game)),hero(game),itemId);
  }
});

test('a full bag uses duplicate components before selling anything or spending gold on boots', () => {
  const game = buyAll(shop(),'3078','3748','3153','3031','1058','1058');
  const cost = price('3089') - 2*price('1058');
  hero(game).gold = cost;
  const result = hero(quick(game));
  assert.deepEqual(result.itemIds,['3078','3748','3153','3031','3089']);
  assert.equal(result.gold,0);
  assert.ok(!result.autoPurchases.includes('3089'),'manual components protect their upgrade');
  const upgraded = buyAll(shop(),'1001','3078','3748','3153','3031','3142');
  hero(upgraded).gold = price('3020') - price('1001');
  assert.deepEqual(hero(quick(upgraded)).itemIds,['3078','3748','3153','3031','3142','3020']);
});

test('only successful purchases can reclaim AI starters, and a manual repurchase cancels eligibility', () => {
  const initial = shop();
  initial.round = 1;
  hero(initial).gold = price('1056');
  const withStarter = quick(initial);
  assert.deepEqual(hero(withStarter).itemIds,['1056']);
  withStarter.round = 6;
  assert.deepEqual(hero(quick(withStarter)),hero(withStarter),'no affordable replacement');
  hero(withStarter).gold = 50000;
  const replaced = hero(quick(withStarter));
  assert.equal(replaced.itemIds.length,6);
  assert.ok(!replaced.itemIds.includes('1056'));
  assert.equal(replaced.gold,50000+Math.floor(price('1056')*.7)-replaced.itemIds.reduce((sum,id)=>sum+price(id),0));
  const manualAgain = buyAll(manual(withStarter,'sell','1056'),'1056');
  assert.ok(hero(quick(manualAgain)).itemIds.includes('1056'));
});

test('AI can adapt its own full build, but purchase provenance never reaches either player', () => {
  const game = quick(shop());
  assert.equal(hero(game).itemIds.length,6);
  assert.ok(hero(game).itemIds.includes('3157'));
  hero(game).augmentIds = ['upgrade_sundered_sky'];
  const adapted = quick(game);
  assert.equal(hero(adapted).itemIds.length,6);
  assert.ok(hero(adapted).itemIds.includes('6610'));
  assert.ok(!hero(adapted).itemIds.includes('3157'));
  const rebought = buyAll(manual(game,'sell','3157'),'3157');
  assert.ok(hero(quick(rebought)).itemIds.includes('3157'));
  for (const side of [0,1]) assert.ok(!JSON.stringify(viewSquad(adapted,side)).includes('autoPurchases'));
});
