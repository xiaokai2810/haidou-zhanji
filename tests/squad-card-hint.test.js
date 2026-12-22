import test from 'node:test';
import assert from 'node:assert/strict';
import {simpleCombatBonus} from '../src/squad-engine.js';

test('offer previews and combat share one bonus calculation, including upgrade and conversion conditions', () => {
  const hero = {itemIds: [], augmentIds: []};
  const card = {id: 'upgrade_sheen', name: '耀光升级', rarity: 'gold'};
  assert.deepEqual(simpleCombatBonus(hero, card), {stat:'attack',percent:3,active:false});
  hero.itemIds.push('3100');
  assert.deepEqual(simpleCombatBonus(hero, card), {stat:'attack',percent:3,active:true});
  assert.equal(simpleCombatBonus(hero, {id:'slime_time'}), null);
  hero.augmentIds.push('one_hit_wonder');
  assert.equal(simpleCombatBonus(hero, {id:'bread_and_butter'}), null);
  assert.deepEqual(simpleCombatBonus(hero, {id:'test',name:'护盾',rarity:'prismatic'}), {stat:'defense',percent:4,active:true});
  assert.deepEqual(simpleCombatBonus(hero, {id:'test',name:'回复',rarity:'silver'}), {stat:'sustain',percent:2,active:true});
});
