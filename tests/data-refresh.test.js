import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeBuild } from '../src/model.js';
const read = n => JSON.parse(readFileSync(new URL(`../public/data/${n}.json`, import.meta.url)));
const augments = read('augments'), items = read('items'), champions = read('champions'), meta = read('meta');
const hero = champions.find(c => c.id === 'Veigar');
const panel = (level, augmentIds = [], itemIds = [], growth = {}) => computeBuild({champion: hero, level, augments: augmentIds.map(id => augments.find(a => a.id === id)), items: itemIds.map(id => items.find(i => i.id === id)), growth});

const card = id => augments.find(a => a.id === id);
const item = id => items.find(a => a.id === id);

test('26.24 snapshot keeps stable IDs, valid details and six recent official additions', () => {
  assert.equal(meta.patch, '26.24');
  assert.equal(meta.ddragonVersion, '16.24.1');
  assert.deepEqual(meta.compatibleSavePatches, ['26.21', '26.24']);
  assert.equal(champions.length, 173);
  assert.equal(items.length, 198);
  assert.equal(augments.length, meta.counts.augments);
  assert.deepEqual(augments.filter(a => a.isNew).map(a => a.id).sort(),
    ['fortified', 'mystic_guard', 'one_hit_wonder', 'rise', 'slime_time', 'steadfaster_presence']);
  assert.equal(augments.filter(a => a.sourcePatch === '26.24').length, 35);
  for (const a of augments) {
    assert.ok(a.effect && a.name && a.sourceUrl && a.icon, a.id);
    assert.equal(meta.dataCoverage.retainedOldDescriptions.includes(a.id), a.sourcePatch === '26.21', a.id);
    assert.equal(a.pickRate, null);
  }
  for (const list of [champions, items, augments]) assert.equal(new Set(list.map(a => a.id)).size, list.length);
  for (const id of ['126697','123430','124011','3008','1086','1120']) assert.ok(item(id).purchasable, id);
  assert.equal(item('6662').extras.haste, 20);
  assert.equal(item('2501').stats.FlatHPPoolMod, 550);
  assert.equal(item('1086').stats.FlatPhysicalDamageMod, 7);
  assert.match(card('soul_eater').effect, /30最大生命/);
  assert.match(card('big_shot').effect, /40攻击力和10%额外攻击力/);
  assert.match(card('titans_resolve').effect, /每8层/);
});

test('235 selectable augments have valid stages, with legacy IDs reserved for old saves', () => {
  const available = augments.filter(a => a.offerStages.length);
  assert.equal(available.length, 235);
  assert.equal(available.length, meta.counts.offerableAugments);
  assert.deepEqual(augments.filter(a => !a.offerStages.length).map(a => a.id).sort(), ['shark_tempest', 'snowblast']);
  assert.deepEqual(card('pandorasbox').offerStages, [1, 2, 3, 4]);
  assert.deepEqual(card('phenomenal_evil').offerStages, [1, 2, 3]);
  assert.deepEqual(card('hand_of_baron').offerStages, [2, 3, 4]);
  for (const a of available) {
    assert.ok(['silver', 'gold', 'prismatic'].includes(a.rarity));
    assert.deepEqual(a.offerStages, [1, 2, 3, 4].filter(stage => a.offerStages.includes(stage)));
  }
  for (const stage of [1, 2, 3, 4]) for (const rarity of ['silver', 'gold', 'prismatic']) {
    assert.ok(available.filter(a => a.rarity === rarity && a.offerStages.includes(stage)).length >= 6);
  }
});

test('early battle Witchful Thinking does not receive the level 18 maximum', () => {
  const early = panel(3, ['witchful_thinking']).stats.ap - panel(3).stats.ap;
  const late = panel(18, ['witchful_thinking']).stats.ap - panel(18).stats.ap;
  assert.ok(early > 20 && early < 40);
  assert.equal(late, 80);
});

test('26.24 item growth uses current mana, AP and health-to-attack conversions', () => {
  const base = panel(18, [], ['6657']);
  const grown = panel(18, [], ['6657'], {'6657': 10});
  assert.equal(grown.stats.hp - base.stats.hp, 100);
  assert.equal(grown.stats.mp - base.stats.mp, 300);
  assert.equal(grown.stats.ap - base.stats.ap, 30);
  const steel = panel(18, [], ['3084','2501'], {'3084':1000});
  const unstacked = panel(18, [], ['3084','2501']);
  assert.equal(steel.stats.ad - unstacked.stats.ad, 25);
});

test('tooltips remove client-only counters without losing formulas or later rules', () => {
  for (const {id, effect} of augments) {
    assert.doesNotMatch(effect, /N|goldCoins|KiwiAugment|当前任务进度|所选技能|生命值额外生命值|([\u4e00-\u9fff]{2,8})\1/, id);
  }
  assert.match(card('blunt_force').effect, /攻击力提高20%/);
  assert.match(card('upgrade_deaths_dance').effect, /250金币.*40%.*15%.*125%/);
  assert.match(card('upgrade_stormsurge').effect, /500金币/);
  assert.match(card('gift_of_the_drowned').effect, /100额外生命值.*5穿甲.*10–25穿甲/);
  assert.match(card('tooth_fairy').effect, /3穿甲和3法术穿透.*4秒/);
  assert.match(card('chain_reaction').effect, /150–800.*终极技能.*250%/);
  assert.match(card('quest_steel_your_heart').effect, /300层.*乘以3/);
  assert.match(card('infinite_recursion').effect, /60技能急速.*参与击杀.*3技能急速/);
  assert.match(card('rejuvenation').effect, /30–100.*5%额外生命值.*15%法术强度.*25%额外攻击力.*50%/);
});
