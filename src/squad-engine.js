import { clamp, computeBuild } from './model.js';
import { damageProfile } from './battle-engine.js';
import { getSynergies } from './standalone-engine.js';
import { ensureEncounter, chooseEncounter, resolveEncounter, encounterHash, getEncounter, DEFAULT_EVENT_CHOICE, ENCOUNTERS } from './squad-events.js';
export { getEncounter, DEFAULT_EVENT_CHOICE, ENCOUNTERS } from './squad-events.js';

// A deterministic, server-authoritative abstraction of seven large ARAM fights.
// Skill timings and positioning are modeled rather than a reproduction of Riot's engine.
export const LEVELS = [3, 5, 7, 11, 15, 18, 18];
export const TACTICS = [
  { id: 'balanced', name: '稳扎稳打', description: '保持阵型，跟随标记目标输出。' },
  { id: 'engage', name: '先手开团', description: '坦克/战士压制敌方第一轮输出，自己更容易被集火。' },
  { id: 'dive', name: '绕后切核心', description: '优先突入后排，刺客更擅长；承受更多反击。' },
  { id: 'poke', name: '远程消耗', description: '远程英雄开局消耗增强，近战强行消耗会损失输出。' },
  { id: 'kite', name: '拉扯走砍', description: '射手减少承伤并保持普攻；近战输出效率下降。' },
  { id: 'peel', name: '保护后排', description: '分担己方脆皮压力，降低个人输出；辅助和坦克更有效。' },
  { id: 'steel', name: '贴身叠钢', description: '牺牲部分伤害换取更多心之钢/成长触发，承担贴身风险。' },
  { id: 'burst', name: '交技能爆发', description: '前期集中技能爆发，后续进入输出空窗。' },
  { id: 'control', name: '留控制反打', description: '保留控制限制突进与爆发英雄，直接输出略低。' },
  { id: 'sustain', name: '拖长团战', description: '持续回复，适合坦克、吸血与成长体系；爆发较低。' },
  { id: 'execute', name: '收割残血', description: '目标降到低血量后追加伤害，更依赖队友压低血线。' },
  { id: 'split', name: '牵制留技能', description: '团战伤害下降，存活后推塔与最终偷塔更强。' },
];
export const OBJECTIVES = [
  { id: 'push_tower', name: '抱团推塔', description: '存活人数与团战胜势决定推进伤害，并获得塔钱。' },
  { id: 'farm_wave', name: '清线补经济', description: '全队得到额外金币，复活后也能收线。' },
  { id: 'take_camps', name: '控回血包与兵线', description: '存活队员占据桥面，争取下轮阵地优势与少量金币。' },
  { id: 'defend_tower', name: '回防守塔', description: '减少本轮敌方推塔伤害，并消除部分阵地劣势。' },
  { id: 'backdoor', name: '绕后偷塔', description: '第 6、7 轮开放；有存活者才能尝试，敌方回防会降低成功率。' },
];
const AUGMENT_ROUNDS = [1, 2, 4, 6];
const ROLES = ['Tank', 'Fighter', 'Mage', 'Marksman', 'Support'];
const PLANS = {
  Tank: ['3084', '3047', '3068', '3065', '3075', '2501'],
  Fighter: ['3078', '3111', '3053', '6333', '3074', '2501'],
  Mage: ['6653', '3020', '3089', '3135', '3157', '4628'],
  Marksman: ['6672', '3006', '3031', '3153', '3036', '3085'],
  Assassin: ['3142', '3158', '6692', '6676', '6696', '3036'],
  Support: ['6617', '3158', '3504', '3107', '2065', '3222'],
};
const ROLE_AUGMENTS = {
  Tank: ['goliath', 'celestial_body', 'quest_steel_your_heart', 'courage_of_the_colossus', 'recursion'],
  Fighter: ['blunt_force', 'goliath', 'draw_your_sword', 'deft', 'master_of_duality'],
  Mage: ['phenomenal_evil', 'witchful_thinking', 'jeweled_gauntlet', 'recursion', 'eureka'],
  Marksman: ['deft', 'double_tap', 'firebrand', 'blunt_force', 'critical_rhythm'],
  Assassin: ['blunt_force', 'thread_the_needle', 'jeweled_gauntlet', 'recursion'],
  Support: ['recursion', 'critical_healing', 'first_aid_kit', 'windspeakers_blessing', 'goliath'],
};
const EXPLICIT = new Set(['draw_your_sword', 'blunt_force', 'witchful_thinking', 'goliath', 'celestial_body', 'deft', 'recursion', 'infinite_recursion', 'phenomenal_evil', 'jeweled_gauntlet', 'double_tap', 'firebrand', 'critical_rhythm', 'quest_steel_your_heart', 'stackosaurusrex', 'eureka', 'mind_to_matter', 'master_of_duality', 'donation', 'transmute_prismatic', 'transmute_chaos', 'critical_healing', 'first_aid_kit', 'lich_brain', 'gift_of_the_drowned', 'no_mana_no_problem', 'double_time', 'heavy_is_the_crown', 'weapon_of_destiny', 'armored_impact', 'jeweled_bracelet', 'group_hug', 'soul_eater', 'slap_around',
  'transmute_gold', 'fortified', 'mystic_guard', 'steadfaster_presence', 'big_shot', 'slime_time',
  'one_hit_wonder', 'rise', 'upgrade_sundered_sky', 'upgrade_ravenous_hydra']);
export const isModeledAugment = id => EXPLICIT.has(id);
export const isPurchasableSquadItem = item => Boolean(item && item.purchasable !== false && !item.tags?.includes('Consumable') && ['starter', 'component', 'legendary', 'boots'].includes(item.category) && (item.shopCost ?? item.gold) > 0);
const clone = value => JSON.parse(JSON.stringify(value));
const byId = (rows, id) => rows.find(row => row.id === id);
const roleOf = champion => champion?.tags?.find(tag => PLANS[tag]) || 'Fighter';
const frontline = champion => champion.tags.some(tag => ['Tank', 'Fighter'].includes(tag));
const backline = champion => champion.tags.some(tag => ['Mage', 'Marksman', 'Support'].includes(tag));
function seedNumber(seed) {
  let n = 2166136261;
  for (const c of String(seed ?? 'squad')) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  n ^= n >>> 16; n = Math.imul(n, 0x7feb352d); n ^= n >>> 15;
  return (n >>> 0) || 0x6d2b79f5;
}
function random(game) {
  let x = game.rng >>> 0; x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  game.rng = x >>> 0; return game.rng / 0x100000000;
}
function draw(game, pool) {
  if (!pool.length) throw new Error('候选池不足');
  return pool.splice(Math.floor(random(game) * pool.length), 1)[0];
}
function newHero(index) {
  return { index, championId: null, level: LEVELS[0], heroOffers: [], heroRerollsRemaining: 1,
    augmentOffers: [], augmentRerollsRemaining: 0, augmentPicked: false, augmentIds: [], itemIds: [],
    gold: 2200, totalGold: 2200, growth: {}, tacticId: 'balanced', targetId: 'frontline',
    kills: 0, deaths: 0, assists: 0, damage: 0, achievements: [], seenAugmentIds: [], published: null };
}
function heroOffers(game, team, index, db) {
  const assigned = new Set(game.teams.flatMap(t => t.heroes.flatMap(h => [h.championId, ...h.heroOffers])));
  const pool = db.champions.filter(c => !assigned.has(c.id));
  if (pool.length < 2) throw new Error('英雄目录至少需要 22 名英雄');
  game.teams[team].heroes[index].heroOffers = [draw(game, pool).id, draw(game, pool).id];
}
export function createSquad({ db, seed }) {
  if (!db?.champions?.length || !db?.items?.length || !db?.augments?.length) throw new Error('缺少游戏数据');
  const game = { version: 2, mode: 'squad', rng: seedNumber(seed), eventSeed: encounterHash(`encounter:${seed ?? 'squad'}`), phase: 'draft', round: 1,
    maxRounds: 7, level: LEVELS[0], revision: 1, offerRarity: null, roundReport: null,
    history: [], result: null, teams: [0, 1].map(id => ({ id, heroes: Array.from({length: 5}, (_, i) => newHero(i)),
      ready: false, score: 0, baseHp: 100, momentum: 0, objectiveId: null, winStreak: 0, deaths: 0 })) };
  ensureEncounter(game);
  for (let team = 0; team < 2; team++) for (let i = 0; i < 5; i++) heroOffers(game, team, i, db);
  return game;
}
function publish(game) {
  for (const team of game.teams) for (const hero of team.heroes) hero.published = {
    championId: hero.championId, itemIds: [...hero.itemIds], augmentIds: [...hero.augmentIds], gold: hero.gold,
    totalGold: hero.totalGold, growth: {...hero.growth},
  };
}
function phase(game, next) { game.phase = next; for (const team of game.teams) team.ready = false; }
function prepareAugments(game, db) {
  const roll = random(game);
  game.offerRarity = roll < .35 ? 'silver' : roll < .8 ? 'gold' : 'prismatic';
  phase(game, 'augment');
  for (const team of game.teams) for (const hero of team.heroes) {
    hero.augmentPicked = false; hero.augmentRerollsRemaining = 1; hero.seenAugmentIds = [];
    augmentOffers(game, hero, db);
  }
}
// Stages are awarded at waves 1/2/4/6. A chaos roll can add two cards in a single stage.
function availableAugments(game, hero, db) {
  const stage = AUGMENT_ROUNDS.indexOf(game.round) + 1;
  return db.augments.filter(a => (!a.offerStages || a.offerStages.includes(stage)) && !hero.augmentIds.includes(a.id));
}
function augmentOffers(game, hero, db) {
  const allowed = availableAugments(game, hero, db).filter(a => a.rarity === game.offerRarity);
  let pool = allowed.filter(a => !hero.seenAugmentIds.includes(a.id));
  if (pool.length < 3) pool = allowed;
  if (pool.length < 3) throw new Error('本阶海克斯少于三种');
  hero.augmentOffers = Array.from({length: 3}, () => draw(game, pool).id);
  hero.seenAugmentIds.push(...hero.augmentOffers);
}
// Store the effective bonus once. Later hits triple only the newly earned amount.
function completeSteelQuest(hero) {
  const current=hero.growth['3084']||0;
  if(!hero.itemIds.includes('3084')||!hero.augmentIds.includes('quest_steel_your_heart')||hero.growth.steelComplete||current<300)return 0;
  hero.growth.steelComplete=1;
  hero.growth['3084']=Math.min(2200,current*3);
  return hero.growth['3084']-current;
}

function selectAugment(game, hero, id, db) {
  if (hero.augmentPicked || !hero.augmentOffers.includes(id)) throw new Error('只能选择当前三选一候选中的海克斯');
  let selected = [id];
  if (['transmute_gold', 'transmute_prismatic', 'transmute_chaos'].includes(id)) {
    const rarity = id === 'transmute_gold' ? 'gold' : 'prismatic';
    const pool = availableAugments(game, hero, db).filter(a => !a.id.startsWith('transmute_') && (id === 'transmute_chaos' || a.rarity === rarity));
    selected = Array.from({length: id === 'transmute_chaos' ? 2 : 1}, () => draw(game, pool).id);
    hero.lastTransmute = { from: id, to: selected };
  } else hero.lastTransmute = null;
  // An older save has no explicit stage data. Keep its historical slot interpretation.
  if (!Array.isArray(hero.augmentStages)) hero.augmentStages = hero.augmentIds.map((_, index) => index + 1);
  hero.augmentStages.push(...selected.map(() => AUGMENT_ROUNDS.indexOf(game.round) + 1));
  hero.augmentIds.push(...selected); hero.augmentPicked = true;
  if(selected.includes('quest_steel_your_heart'))completeSteelQuest(hero);
  hero.augmentSelections = (hero.augmentSelections || 0) + 1;
  hero.augmentOffers = [];
  const bonus = selected.reduce((sum, value) => sum + ({ donation: 1750, upgrade_deaths_dance: 250, upgrade_sundered_sky: 500, upgrade_ravenous_hydra: 500, upgrade_infinity_edge: 500, upgrade_collector: 250, upgrade_immolate: 250, upgrade_sheen: 250 }[value] || 0), 0);
  hero.gold += bonus; hero.totalGold += bonus;
}

function buy(hero, id, db, automatic = false) {
  const item = byId(db.items, id);
  if (!isPurchasableSquadItem(item)) throw new Error('该装备无法购买；药水、合剂等消耗品暂不计入七波模拟');
  if (['legendary', 'boots'].includes(item.category) && hero.itemIds.includes(id)) throw new Error('同一种成装只能购买一件');
  const inventory = [...hero.itemIds];
  const replaceable = new Set(Array.isArray(hero.autoPurchases) ? hero.autoPurchases : []);
  let discount = 0;
  for (const componentId of item.from || []) {
    const index = inventory.indexOf(componentId);
    if (index < 0) continue;
    inventory.splice(index, 1);
    // A direct upgrade bought with a player's components inherits their protection.
    if (!replaceable.delete(componentId)) automatic = false;
    const component = byId(db.items, componentId);
    discount += component?.shopCost ?? component?.gold ?? 0;
  }
  if (inventory.length >= 6) throw new Error('装备栏已满（6 件）');
  if (item.category === 'boots' && inventory.some(owned => byId(db.items, owned)?.category === 'boots')) throw new Error('只能穿一双鞋子');
  const cost = Math.max(0, (item.shopCost ?? item.gold) - discount);
  if (hero.gold < cost) throw new Error('金币不足');
  hero.gold -= cost; hero.itemIds = [...inventory, id];
  if (automatic) replaceable.add(id);
  else replaceable.delete(id);
  hero.autoPurchases = [...replaceable];
}
function sell(hero, id, db) {
  const index = hero.itemIds.indexOf(id); const item = byId(db.items, id);
  if (index < 0 || !item) throw new Error('未持有这件装备');
  hero.itemIds.splice(index, 1); hero.gold += Math.floor((item.shopCost ?? item.gold) * .7);
  if (Array.isArray(hero.autoPurchases)) hero.autoPurchases = hero.autoPurchases.filter(owned => owned !== id);
  delete hero.growth[id]; delete hero.growth[`evolve:${id}`];
  if(id==='3084')delete hero.growth.steelComplete;
}
export function getHeroPanel(hero, game, db, {lowHealth = false} = {}) {
  const champion = byId(db.champions, hero.championId);
  if (!champion) return null;
  const panel = computeBuild({ champion, level: game.level, augments: hero.augmentIds.map(id => byId(db.augments, id)).filter(Boolean),
    items: hero.itemIds.map(id => byId(db.items, id)).filter(Boolean), growth: hero.growth, augmentStages: hero.augmentStages, targetArmor: 0, targetMr: 0 });
  // Explicit champion growth stays bounded; these are match-simulation stacks.
  const stacks = hero.growth.champion || 0;
  if (['Veigar', 'AurelionSol'].includes(champion.id)) panel.stats.ap += stacks;
  if (['Nasus', 'Senna', 'Smolder', 'Kindred'].includes(champion.id)) panel.stats.ad += stacks * (champion.id === 'Nasus' ? .25 : .45);
  if (['Sion', 'Chogath'].includes(champion.id)) panel.stats.hp += stacks * 6;
  if (champion.id === 'Thresh') { panel.stats.armor += stacks * .7; panel.stats.ap += stacks * .5; }
  if (['Yasuo', 'Yone'].includes(champion.id)) panel.stats.crit = Math.min(100, panel.stats.crit * 2);
  if (hero.augmentIds.includes('jeweled_gauntlet')) panel.stats.crit = Math.min(100, panel.stats.crit + 25);
  if (hero.augmentIds.includes('double_time')) panel.stats.mp += hero.growth.double_time || 0;
  const soulIndex = hero.augmentIds.indexOf('soul_eater');
  if (soulIndex >= 0) {
    const second = (hero.augmentStages?.[soulIndex] ?? soulIndex + 1) === 2;
    panel.stats.hp += Math.min(1200, hero.growth.soul_eater || 0) + (second ? 300 : 0);
  }
  if (hero.augmentIds.includes('slap_around')) {
    const force = Math.min(30, hero.growth.slap_around || 0) * 10;
    const bonusAd = Math.max(0, panel.stats.ad - panel.base.ad);
    const useAp = panel.stats.ap > bonusAd * 1.67 || (panel.stats.ap === bonusAd && champion.tags.some(tag => ['Mage', 'Support'].includes(tag)));
    if (useAp) panel.stats.ap += force; else panel.stats.ad += force * .6;
  }
  // Apply each conversion once; a stat-conversion loop cannot recursively recalculate itself.
  const ownedItems = hero.itemIds.map(id => byId(db.items, id)).filter(Boolean);
  const itemHp = ownedItems.reduce((sum, item) => sum + (item.stats.FlatHPPoolMod || 0), 0);
  const itemMp = ownedItems.reduce((sum, item) => sum + (item.stats.FlatMPPoolMod || 0), 0);
  if (hero.augmentIds.includes('gift_of_the_drowned')) {
    panel.stats.hp = Math.max(panel.base.hp, panel.stats.hp - itemHp);
    panel.stats.lethality += 10 + (game.level - 1) * 15 / 17 + Math.min(75, itemHp * .05);
  }
  if (hero.augmentIds.includes('lich_brain')) panel.stats.ap += 30 + Math.min(160, Math.max(0, panel.stats.hp - panel.base.hp) * .04);
  if (hero.augmentIds.includes('no_mana_no_problem')) {
    panel.stats.mp = Math.max(panel.base.mp, panel.stats.mp - itemMp);
    panel.stats.ap = (panel.stats.ap + Math.min(200, itemMp * .08)) * 1.15;
  }
  if (hero.augmentIds.includes('heavy_is_the_crown')) {
    const crowns = Math.min(20, hero.growth.heavy_is_the_crown || 0);
    const multiplier = 1.1 + crowns * .05;
    panel.stats.ad = panel.base.ad + (panel.stats.ad - panel.base.ad + 10) * multiplier;
    panel.stats.ap = (panel.stats.ap + 25) * multiplier;
    panel.stats.as = Math.min(2.5, panel.stats.as * multiplier);
    panel.stats.move *= Math.max(.5, .95 - crowns * .025);
    panel.notes.push(`王冠之重已积累 ${crowns} 层。每波按击杀与助攻结算，上限 20 层，阵亡后保留一半并向下取整。`);
  }
  if (hero.augmentIds.includes('quest_steel_your_heart')) panel.notes.push('心之钢累计 300 点额外生命后，当前和后续叠层变为三倍。本站每波结算，最多 2,200 点。');
  if (hero.augmentIds.includes('eureka')) panel.stats.haste += Math.min(150, panel.stats.ap * .30);
  if (hero.augmentIds.includes('mind_to_matter')) panel.stats.hp += Math.min(1000, panel.stats.mp * .5);
  applyAugmentStats(hero, panel, lowHealth);
  const synergy = getSynergies({ player: hero }, db);
  panel.synergies = synergy;
  panel.notes.push('七波模拟采用有限触发：生命转法强最多额外 160，装备生命转穿甲最多 75，装备法力转法强最多 200，法强转急速最多 150；所有转换只计算一次。');
  if (hero.augmentIds.some(id => ['soul_eater', 'slap_around'].includes(id))) panel.notes.push('定身窗口按英雄控制能力、策略与急速估算，每波最多 12 次；吞噬灵魂每次定身 +30 生命，最多 1200，第二个强化另加 300；扇巴掌最多 30 层，阵亡损失一半。叠角龙只加速英雄自身技能成长。');
  panel.modeledAugments = hero.augmentIds.filter(id => EXPLICIT.has(id)).length;
  panel.coverage = hero.augmentIds.length ? panel.modeledAugments / hero.augmentIds.length : 1;
  return panel;
}

function applyAugmentStats(hero, panel, lowHealth) {
  const has = id => hero.augmentIds.includes(id);
  const {stats, base, notes} = panel;
  for (const [stat, id] of [['armor', 'fortified'], ['mr', 'mystic_guard']]) {
    let bonus = stats[stat] - base[stat];
    if (has(id)) bonus = (bonus + 20) * 1.25;
    if (has('steadfaster_presence')) bonus *= lowHealth ? 1.32 : 1.16;
    stats[stat] = base[stat] + bonus;
  }
  if (has('steadfaster_presence')) {
    stats.tenacity = lowHealth ? 40 : 20;
    notes.push('超坚定风采按每半秒开始时的血线判定。韧性会减少反打和开团造成的输出压制。');
  }
  if (has('big_shot')) {
    const converted = Math.max(0, stats.as / base.as - 1) * .75;
    stats.ad += 40 + Math.max(0, stats.ad - base.ad) * .10;
    stats.as = Math.max(base.as, stats.as - base.as * converted);
    stats.bonusCritDamage = 35 + converted * 70;
    notes.push(`大腕将额外攻速的 75% 转为暴击伤害，本次共提升 ${Math.round(stats.bonusCritDamage)}% 暴击伤害。`);
  }
  if (has('one_hit_wonder')) {
    const slotHaste = hero.augmentIds.some(id => id.startsWith('bread_and_')) ? 100 : 0;
    stats.singleSpellBonus = (stats.haste + slotHaste) * .75;
    notes.push(`单曲红人把四成技能输出集中为每 3.5 秒一次的爆发，伤害提高 ${Math.round(stats.singleSpellBonus)}%。面包系列只计同槽位的 100 急速。`);
  }
  if (has('rise')) notes.push('登峰造极境从 7 级团战起自动尝试用终极技收割。击杀后 5 秒内可再施放，每波最多重置三次。');
  if (has('slime_time')) notes.push('史莱姆时间每 6 秒命中至多两名近身敌人。贴身或拖长团战时优先回收液团，远程拉扯时可能错过。');
  if (has('upgrade_sundered_sky')) notes.push('购买焚天后，每个目标独立计算 5 秒冷却，可再次触发暴击和已损生命回复。');
  if (has('upgrade_ravenous_hydra')) {
    if (hero.itemIds.includes('3074')) stats.lifesteal += 8;
    notes.push('贪欲九头蛇升级后，装备生命偷取从 12% 变为 20%，技能顺劈最多波及两名敌人。');
  }
}

// Achievement chances are game design. They are never advertised as original-game proc rates.
export const ACHIEVEMENTS = [
  { id: 'stack_dragon', name: '叠上加叠', heroes: ['Nasus', 'Veigar', 'Smolder', 'Senna', 'Sion', 'Chogath', 'AurelionSol', 'Thresh'], augments: ['stackosaurusrex'], detail: '成长英雄遇到叠角龙，额外收获一次有上限的成长。', probability: .35 },
  { id: 'steel_colossus', name: '钢铁巨像', heroes: ['Sion', 'Chogath', 'TahmKench', 'Mundo', 'DrMundo'], augments: ['quest_steel_your_heart'], items: ['3084'], detail: '成长坦克完成一次心之钢共鸣。', probability: .35 },
  { id: 'crit_sword', name: '疾风连斩', heroes: ['Yasuo', 'Yone'], augments: ['critical_rhythm'], items: ['3031'], detail: '暴击英雄、暴击律动与无尽之刃形成连续输出。', probability: .3 },
  { id: 'dual_cycle', name: '左脚踩右脚', heroes: ['Alistar', 'Syndra'], augments: ['slap_around', 'eureka'], detail: '控制叠加适应之力、法强转急速形成反馈；本站最多一次额外增幅 8%，不会无限增长。', probability: .3 },
  { id: 'evil_eureka', name: '知识就是力量', heroes: ['Veigar'], augments: ['phenomenal_evil', 'eureka'], detail: '成长法强转成技能急速，在有上限的模型中触发一次连招共鸣。', probability: .3 },
  { id: 'lich_colossus', name: '巫妖巨像', heroes: ['Sion', 'Chogath'], augments: ['lich_brain'], items: ['3084'], detail: '26.21 新增的额外生命转法强与心之钢成长形成共鸣。', probability: .3 },
  { id: 'burn_chain', name: '整座桥都在燃烧', heroes: ['Brand', 'Lillia', 'Singed'], augments: ['infernal_conduit'], items: ['6653'], detail: '持续伤害与灼烧装备触发连锁。', probability: .3 },
  { id: 'healing_crit', name: '生命的回声', heroes: ['Sona', 'Soraka', 'Seraphine', 'Nami'], augments: ['critical_healing'], items: ['6617'], detail: '治疗英雄、会心治疗与月石形成一次团队治疗共鸣。', probability: .3 },
].map(rule => ({...rule, maxPerHero: 1, model: '概率与收益为本站模拟规则；机制组合为资料推演', source: rule.id === 'lich_colossus' ? 'https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-21-notes/' : `https://arammayhem.com/zh-cn/augments/${({stack_dragon:'stackosaurusrex',steel_colossus:'quest-steel-your-heart',crit_sword:'critical-rhythm',dual_cycle:'slap-around',evil_eureka:'eureka',burn_chain:'infernal-conduit',healing_crit:'critical-healing'})[rule.id]}/`}));
function procAchievements(game, db) {
  const events = [];
  for (const team of game.teams) for (const hero of team.heroes) {
    hero.roundProcs = [];
    for (const rule of ACHIEVEMENTS) {
      if (hero.achievements.includes(rule.id)) continue;
      if (!rule.heroes.includes(hero.championId) || !rule.augments.every(id => hero.augmentIds.includes(id)) || !(rule.items || []).every(id => hero.itemIds.includes(id))) continue;
      if (random(game) >= rule.probability) continue;
      hero.roundProcs.push(rule.id);
      const first = !hero.achievements.includes(rule.id);
      if (first) hero.achievements.push(rule.id);
      events.push({ id: rule.id, name: rule.name, detail: rule.detail, team: team.id, heroIndex: hero.index, first, probability: rule.probability, model: rule.model, source: rule.source });
    }
  }
  return events;
}
// This shared value also drives the offer preview. It represents the
// combat modifier only, separate from flat stats and combination rewards.
export function simpleCombatBonus(hero, card) {
  const id = card?.id;
  if (!id || EXPLICIT.has(id)) return null;
  if (id.startsWith('bread_and_') && hero.augmentIds.includes('one_hit_wonder')) return null;
  const text = card.name + (card.effect || '');
  const stat = /治疗|护盾|护甲|魔抗|生命值/.test(text) ? 'defense' : /吸血|回复/.test(text) ? 'sustain' : 'attack';
  const percent = card.rarity === 'prismatic' ? 4 : card.rarity === 'gold' ? 3 : 2;
  return {stat, percent, active: !UPGRADE_ITEMS[id] || upgradeActive(hero, id)};
}

function combatant(hero, team, game, db, eventEffects = {}) {
  const champion = byId(db.champions, hero.championId);
  const panel = getHeroPanel(hero, game, db);
  let attack = 1, defense = 1, sustain = 0;
  for (const id of hero.augmentIds) {
    const bonus = simpleCombatBonus(hero, byId(db.augments, id));
    if (!bonus?.active) continue;
    const value = bonus.percent / 100;
    if (bonus.stat === 'defense') defense += value;
    else if (bonus.stat === 'sustain') sustain += value;
    else attack += value;
  }
  attack += clamp(panel.synergies.reduce((sum, s) => sum + s.attack, 0), 0, .2);
  defense += clamp(panel.synergies.reduce((sum, s) => sum + s.defense, 0), 0, .15);
  attack += Math.min(.08, (hero.roundProcs || []).length * .08);
  attack *= 1 + clamp(team.momentum, -2, 2) * .012;
  defense *= 1 + clamp(team.momentum, -2, 2) * .008;
  defense *= 1 + (eventEffects.defensePct || 0);
  return { hero, champion, panel, team: team.id, index: hero.index, hp: panel.stats.hp, maxHp: panel.stats.hp,
    alive: true, damage: 0, taken: 0, kills: 0, assists: 0, secondsAlive: 0, steelHits: 0,
    controlHits: 0, nextControlAt: 1, initialSoul: hero.growth.soul_eater || 0, initialSlap: hero.growth.slap_around || 0,
    steelTargets: new Set(), contributions: new Set(), attack, defense, sustain, shieldUsed: false,
    eventEffects, executeHits: 0, protectedHits: 0, interruptHits: 0,
    itemIds: [...hero.itemIds], augmentIds: [...hero.augmentIds],
    ultimateReady: true, recasts: 0, recastUntil: 0, slimeHits: 0, blobs: 0,
    skyCooldown: new Map(), skyHits: 0, oneHitCasts: 0, lowGuard: false };
}
const CONTROL_CHAMPIONS = new Set(['Alistar','Syndra','Malphite','Amumu','Leona','Nautilus','Sejuani','Rell','Braum','Ornn','Sion','Chogath','Thresh','Blitzcrank','Maokai','Zac','Poppy','Rammus','Shen','Galio','Gragas','Nunu','TahmKench','Volibear','Udyr','Jax','Riven','Renekton','Irelia','Sett','JarvanIV','Vi','Warwick','Wukong','Darius','Aatrox','Camille','XinZhao','Pantheon','Yasuo','Yone','Qiyana','Ekko','Ahri','Annie','Anivia','AurelionSol','Azir','Brand','Cassiopeia','Hwei','Heimerdinger','Kennen','Lissandra','Lux','Malzahar','Morgana','Neeko','Orianna','Ryze','Seraphine','Swain','Taliyah','TwistedFate','Veigar','Velkoz','Vex','Viktor','Xerath','Ziggs','Zyra','Ashe','Aphelios','Caitlyn','Jhin','Jinx','Kalista','Senna','Varus','Vayne','Xayah','Bard','Ivern','Janna','Karma','Lulu','Milio','Nami','Rakan','Renata','Sona','Soraka','Taric','Yuumi','Zilean']);
function controlGrowth(unit, time, game, db) {
  if (!CONTROL_CHAMPIONS.has(unit.champion.id) || time < unit.nextControlAt || unit.controlHits >= 12 || !unit.hero.augmentIds.some(id => ['soul_eater','slap_around'].includes(id))) return;
  unit.controlHits++;
  const hero = unit.hero;
  if (hero.augmentIds.includes('soul_eater')) hero.growth.soul_eater = Math.min(1200, (hero.growth.soul_eater || 0) + 30);
  if (hero.augmentIds.includes('slap_around')) hero.growth.slap_around = Math.min(30, (hero.growth.slap_around || 0) + 1);
  const next = getHeroPanel(hero, game, db, {lowHealth: unit.lowGuard});
  const hpGain = Math.max(0, next.stats.hp - unit.maxHp);
  unit.maxHp = next.stats.hp; unit.hp = Math.min(unit.maxHp, unit.hp + hpGain); unit.panel = next;
  const roleWindow = unit.champion.tags.includes('Tank') || ['Alistar','Syndra','Veigar','Leona','Nautilus','Amumu'].includes(unit.champion.id) ? 7 : 10;
  const strategy = ['control','engage'].includes(hero.tacticId) ? 1.2 : 1;
  unit.nextControlAt = time + Math.max(1.5, roleWindow / (1 + Math.min(220, next.stats.haste) / 100) / strategy);
}
function chooseTarget(unit, enemies, game) {
  const alive = enemies.filter(e => e.alive);
  if (!alive.length) return null;
  const target = unit.hero.targetId;
  let chosen = typeof target === 'number' ? alive.find(e => e.index === target) : null;
  if (!chosen && target === 'weakest') chosen = alive.reduce((a, b) => a.hp / a.maxHp < b.hp / b.maxHp ? a : b);
  if (!chosen && target === 'backline') chosen = alive.find(e => backline(e.champion));
  if (!chosen && target === 'frontline') chosen = alive.find(e => frontline(e.champion));
  chosen ||= alive[0];
  const front = alive.find(e => frontline(e.champion));
  // A marked carry cannot be reached for free while a frontline still holds.
  if (front && backline(chosen.champion) && unit.hero.tacticId !== 'dive' && !unit.champion.tags.includes('Assassin') && random(game) < .58) chosen = front;
  return chosen;
}
function offense(unit, target, allies, enemies, tick, game) {
  const profile = damageProfile(unit, target);
  const s = unit.panel.stats; const id = unit.hero.tacticId;
  const ranged = unit.champion.stats.attackrange >= 400 && !unit.augmentIds.includes('draw_your_sword');
  let factor = unit.attack * (1 + (unit.eventEffects.attackPct || 0));
  if (tick < (unit.eventEffects.openingSeconds || 0)) factor *= 1 + (unit.eventEffects.openingPct || 0);
  factor *= 1 + (unit.eventEffects.tacticBonuses?.[id] || 0);
  if (id === 'engage') factor *= tick < 6 ? 1.1 : .96;
  if (id === 'dive') factor *= (backline(target.champion) ? 1.15 : .96) * (unit.champion.tags.includes('Assassin') ? 1.06 : 1);
  if (id === 'poke') factor *= tick < 8 ? (ranged ? 1.3 : .75) : .96;
  if (id === 'kite') factor *= ranged ? 1.04 : .85;
  if (id === 'peel') factor *= .86;
  if (id === 'steel') factor *= .92;
  if (id === 'burst') factor *= tick < 9 ? 1.3 : .87;
  if (id === 'control') factor *= .92;
  if (id === 'sustain') factor *= .93;
  if (id === 'execute') { const low = target.hp / target.maxHp < .35; factor *= low ? 1.3 : .95; if (low) unit.executeHits++; }
  if (id === 'split') factor *= .88;
  const guardians = enemies.filter(e => e.alive && e.hero.tacticId === 'peel');
  if (backline(target.champion)) { factor *= Math.max(.76, 1 - guardians.length * .075); for (const guardian of guardians) guardian.protectedHits++; }
  const controllers = enemies.filter(e => e.alive && (e.hero.tacticId === 'control' || (tick < 5 && e.hero.tacticId === 'engage')));
  if (['dive', 'burst', 'engage'].includes(id)) { factor *= 1 - Math.min(.2, controllers.length * .07) * (1 - (s.tenacity || 0) / 100); for (const controller of controllers) controller.interruptHits++; }
  if (unit.hero.augmentIds.includes('double_tap')) factor *= 1.12;
  if (unit.hero.augmentIds.includes('critical_rhythm')) factor *= 1 + Math.min(.18, tick * .003 * (s.crit / 100 + .3));
  if (unit.hero.augmentIds.includes('master_of_duality')) factor *= 1 + Math.min(.2, tick * .006);
  let dps = profile.total;
  if (s.bonusCritDamage) dps += profile.physical * s.crit * s.bonusCritDamage / 10000 / (1 + .75 * s.crit / 100);
  if (s.singleSpellBonus != null) {
    // The selected spell has a fixed cooldown. Remove its haste-adjusted sustained share first.
    dps -= profile.magic * .4;
    if (tick % 3.5 === 0) {
      dps += profile.magic * .4 / (1 + s.haste / 130) * (1 + s.singleSpellBonus / 100) * 7;
      unit.oneHitCasts++;
    }
  }
  if (unit.hero.augmentIds.includes('weapon_of_destiny') && unit.hero.itemIds.some(id => PLANS[roleOf(unit.champion)].includes(id))) factor *= 1 + Math.min(.15, (unit.hero.growth.weapon_of_destiny || 0) * .006);
  if (unit.hero.augmentIds.includes('armored_impact') && tick % 5 === 0) {
    const impact = 25 + (game.level - 1) * 100 / 17 + (s.armor - unit.panel.base.armor) * 2.2;
    dps += impact * 2 * 100 / (100 + target.panel.stats.armor);
  }
  if (unit.hero.augmentIds.includes('jeweled_bracelet')) dps += profile.magic * Math.min(.2, .05 + s.crit / 100 * .15);
  if (unit.hero.augmentIds.includes('jeweled_gauntlet')) dps += profile.magic * s.crit / 100 * .75;
  if (unit.hero.itemIds.includes('3031')) dps += profile.physical * s.crit / 100 * .15;
  if (unit.hero.itemIds.includes('3153')) dps += target.hp * .018 * Math.min(s.as, 2.5) * 100 / (100 + target.panel.stats.armor);
  if (unit.hero.itemIds.includes('3115')) dps += (15 + s.ap * .15) * s.as * 100 / (100 + target.panel.stats.mr);
  if (unit.hero.itemIds.includes('6653')) dps += target.maxHp * .008 * 100 / (100 + target.panel.stats.mr);
  if (unit.hero.itemIds.includes('3068') && frontline(target.champion)) dps += (15 + unit.maxHp * .005) * 100 / (100 + target.panel.stats.mr);
  if (unit.hero.augmentIds.includes('firebrand')) dps += target.maxHp * Math.min(.012, tick * .0004);
  if (unit.hero.itemIds.includes('3084') && (frontline(target.champion) || ['steel','dive'].includes(unit.hero.tacticId)) && tick >= 3 && !unit.steelTargets.has(target.index)) {
    unit.steelTargets.add(target.index); unit.steelHits++;
    dps += (80 + unit.maxHp * .035) * 100 / (100 + target.panel.stats.armor) * 2;
  }
  const incoming = target.hero.tacticId === 'kite' ? .89 : target.hero.tacticId === 'dive' ? 1.13 : target.hero.tacticId === 'engage' ? 1.08 : target.hero.tacticId === 'steel' ? 1.06 : 1;
  return Math.max(1, dps * factor * incoming / target.defense * (.94 + random(game) * .12));
}
export function classifyOutcome(deaths) {
  const [a, b] = deaths;
  if (a === b) return { winner: null, labels: ['平局', '平局'] };
  const winner = a < b ? 0 : 1; const won = deaths[winner]; const lost = deaths[1 - winner];
  const winLabel = won <= 1 && lost - won >= 3 ? '大获全胜' : won >= 3 || lost - won === 1 ? '惨胜' : '胜利';
  const lossLabel = lost === 5 && won <= 1 ? '全军覆没' : lost - won === 1 ? '惜败' : '战败';
  const labels = []; labels[winner] = winLabel; labels[1 - winner] = lossLabel;
  return { winner, labels };
}
// Temporary combat effects are recalculated at tick boundaries. Every attacker sees
// the same guard state, even when several units focus a target in the same tick.
function updateGuard(unit, game, db) {
  if (!unit.alive || !unit.augmentIds.includes('steadfaster_presence')) return;
  const low = unit.hp < unit.maxHp * .4;
  if (low === unit.lowGuard) return;
  unit.lowGuard = low;
  unit.panel = getHeroPanel(unit.hero, game, db, {lowHealth: low});
}

function applyCombatProcs(unit, target, enemies, time, game, incoming, healing) {
  const has = id => unit.augmentIds.includes(id);
  const {stats, base} = unit.panel;
  const lv = (game.level - 1) / 17;
  const bonusAd = Math.max(0, stats.ad - base.ad);
  const nearby = enemies.filter(e => e.alive && e !== target && frontline(e.champion));
  const damage = (enemy, raw, stat, ultimate = false) => {
    const amount = raw * 100 / (100 + enemy.panel.stats[stat]) * unit.attack / enemy.defense;
    incoming[enemy.index].push({from: unit, damage: amount, ultimate});
  };
  const heal = amount => { healing[unit.index] += amount * (1 + (unit.eventEffects.healPct || 0)); };
  if (has('upgrade_sundered_sky') && unit.itemIds.includes('6610') && time >= (unit.skyCooldown.get(target.index) || 0)) {
    unit.skyCooldown.set(target.index, time + 5);
    unit.skyHits++;
    damage(target, stats.ad * .75, 'armor');
    heal((unit.maxHp - unit.hp) * .15);
  }
  if (has('upgrade_ravenous_hydra') && unit.itemIds.includes('3074') && time % 3.5 === 0) {
    for (const enemy of nearby.slice(0, 2)) damage(enemy, stats.ad * .5, 'armor');
  }
  if (has('slime_time') && time > 0 && time % 6 === 0) {
    // The game models contact through positioning orders instead of map coordinates.
    const close = has('draw_your_sword') || unit.champion.stats.attackrange < 400 || ['dive', 'engage', 'steel'].includes(unit.hero.tacticId);
    const victims = close ? [target, ...nearby] : [target, ...nearby].filter(e => ['dive', 'engage', 'steel'].includes(e.hero.tacticId));
    if (victims.length) {
      const raw = 40 + 40 * lv + unit.maxHp * (.03 + .05 * lv + .00015 * (stats.ap + bonusAd));
      for (const enemy of victims.slice(0, 2)) damage(enemy, raw, 'mr');
      unit.slimeHits++;
      if (['steel', 'sustain'].includes(unit.hero.tacticId) || (close && unit.slimeHits % 2 === 1)) {
        unit.blobs++;
        heal(unit.maxHp * (.06 + .09 * lv));
      }
    }
  }
  if (game.level >= 6 && has('rise') && !has('back_to_basics') && (unit.ultimateReady || unit.recastUntil > 0 && time <= unit.recastUntil)) {
    const raw = (95 + game.level * 12 + stats.ap * .55 + bonusAd * .7) * (1 + .25 * unit.recasts);
    // Save the first cast for a kill window. Recast immediately while the window is open.
    if (!unit.ultimateReady || target.hp <= raw * 100 / (100 + target.panel.stats.mr) + stats.ad * .5) {
      damage(target, raw, 'mr', true);
      unit.ultimateReady = false;
      unit.recastUntil = 0;
    }
  }
}

function fight(game, db) {
  const encounterResults = resolveEncounter(game);
  const achievements = procAchievements(game, db);
  const squads = game.teams.map(team => team.heroes.map(hero => combatant(hero, team, game, db, encounterResults[team.id].effects)));
  let elapsed = 0;
  const events = [];
  const snapshots = [];
  const snapshot = time => ({time,alive:squads.map(team=>team.filter(h=>h.alive).length),hp:squads.map(team=>team.map(h=>Math.round(h.hp/h.maxHp*1000)/1000)),damage:squads.map(team=>Math.round(team.reduce((sum,h)=>sum+h.damage,0)))});
  snapshots.push(snapshot(0));
  for (let tick = 0; tick < 100; tick++) {
    if (squads.some(team => team.every(unit => !unit.alive))) break;
    const time = tick * .5; elapsed = (tick + 1) * .5;
    for (const squad of squads) for (const unit of squad) updateGuard(unit, game, db);
    const incoming = squads.map(team => team.map(() => []));
    const healing = squads.map(team => team.map(() => 0));
    for (let team = 0; team < 2; team++) for (const unit of squads[team]) {
      if (!unit.alive) continue;
      unit.secondsAlive += .5;
      const enemy = chooseTarget(unit, squads[1 - team], game);
      if (!enemy) continue;
      controlGrowth(unit, time, game, db);
      const hit = offense(unit, enemy, squads[team], squads[1 - team], time, game) * .5;
      incoming[1 - team][enemy.index].push({ from: unit, damage: hit });
      applyCombatProcs(unit, enemy, squads[1 - team], time, game, incoming[1 - team], healing[team]);
      // Area damage makes mage compositions useful without granting fivefold full damage.
      if (unit.champion.tags.includes('Mage') || unit.hero.itemIds.includes('3085')) {
        const secondary = squads[1 - team].filter(e => e.alive && e.index !== enemy.index).slice(0, 2);
        for (const target of secondary) incoming[1 - team][target.index].push({from: unit, damage: hit * .14});
      }
      const sustainRate = clamp(unit.panel.stats.lifesteal / 100 * .3 + unit.sustain + (unit.hero.tacticId === 'sustain' ? .1 : 0), 0, .38);
      healing[team][unit.index] += hit * sustainRate * (1 + (unit.eventEffects.healPct || 0));
      if (unit.champion.tags.includes('Support')) {
        const friend = squads[team].filter(h => h.alive).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
        let heal = (6 + unit.panel.stats.ap * .022 + game.level * .8) * .5 * (1 + (unit.eventEffects.healPct || 0));
        if (unit.hero.itemIds.includes('6617')) heal *= 1.3;
        if (unit.hero.augmentIds.includes('critical_healing')) heal *= 1.25;
        if (unit.hero.augmentIds.includes('first_aid_kit')) heal *= 1.2;
        if ((unit.hero.roundProcs || []).includes('healing_crit')) heal *= 1.3;
        healing[team][friend.index] += heal;
        if (unit.hero.augmentIds.includes('group_hug')) {
          const secondary = squads[team].filter(h => h.alive && h.index !== friend.index).sort((a,b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
          if (secondary) healing[team][secondary.index] += heal * .35;
        }
      }
    }
    const grievousByTeam = squads.map(squad => squad.some(e => e.alive && e.hero.itemIds.some(id => ['3075', '3165', '3033'].includes(id))));
    // Resolve all attacks from the same living snapshot, permitting mutual kills and draws.
    for (let team = 0; team < 2; team++) for (const unit of squads[team]) {
      if (!unit.alive) continue;
      const hits = incoming[team][unit.index];
      const hitTotal = hits.reduce((sum, hit) => sum + hit.damage, 0);
      let taken = hitTotal;
      let heal = healing[team][unit.index];
      if (grievousByTeam[1 - team]) heal *= .6;
      if (!unit.shieldUsed && unit.hp - taken < unit.maxHp * .3 && unit.hero.itemIds.includes('3053')) {
        taken = Math.max(0, taken - unit.maxHp * .18); unit.shieldUsed = true;
      }
      const actual = Math.min(taken, unit.hp + heal);
      unit.taken += actual;
      for (const hit of hits) {
        hit.from.damage += hitTotal > 0 ? actual * hit.damage / hitTotal : 0;
        unit.contributions.add(hit.from.index);
      }
      unit.hp = Math.min(unit.maxHp, Math.max(0, unit.hp - taken + heal));
      if (unit.hp <= 0) {
        unit.alive = false;
        const killingHit = [...hits].sort((a, b) => b.damage - a.damage)[0];
        const killer = killingHit?.from;
        if (killingHit?.ultimate && killer.recasts < 3) {
          killer.recasts++;
          killer.recastUntil = elapsed + 5;
        }
        if (killer) { killer.kills++; for (const index of unit.contributions) if (index !== killer.index) squads[1 - team][index].assists++; }
        events.push({ time: elapsed, type: 'kill', team: 1 - team, heroIndex: killer?.index ?? null, targetTeam: team, targetIndex: unit.index, text: `${elapsed.toFixed(1)} 秒，${killer ? byId(db.champions,killer.hero.championId).name+' 击倒 ' : ''}${byId(db.champions, unit.hero.championId).name}` });
      }
    }
    if ((tick + 1) % 10 === 0) snapshots.push(snapshot(elapsed));
  }
  if (snapshots.at(-1).time !== elapsed) snapshots.push(snapshot(elapsed));
  const deaths = squads.map(team => team.filter(h => !h.alive).length);
  const outcome = classifyOutcome(deaths);
  const loser = outcome.winner === null ? null : 1 - outcome.winner;
  const shutdown = loser !== null ? Math.min(500, game.teams[loser].winStreak * 180) : 0;
  const gold = [[], []]; const income = [[], []]; const growthEvents = [];
  const previousScores = game.teams.map(t => t.score);
  for (let team = 0; team < 2; team++) {
    const side = game.teams[team]; const won = outcome.winner === team;
    const previousGap = Math.max(0, previousScores[1 - team] - previousScores[team]);
    side.score += outcome.winner === null ? 1 : won ? (outcome.labels[team] === '大获全胜' ? 4 : outcome.labels[team] === '惨胜' ? 2 : 3) : 0;
    side.winStreak = won ? side.winStreak + 1 : 0;
    side.deaths += deaths[team];
    // Victory momentum is capped; comeback income prevents seven-round snowballs.
    side.momentum = clamp(side.momentum * .45 + (won ? 1 : outcome.winner === null ? 0 : -.5), -2, 2);
    for (const unit of squads[team]) {
      const hero = unit.hero;
      const breakdown = {base: 1600 + game.round * 180, victory: won ? 350 : 0, kills: unit.kills * 140, assists: Math.min(300, unit.assists * 50), shutdown: won ? shutdown : 0, comeback: won ? 0 : Math.min(400, previousGap * 70)};
      const reward = Object.values(breakdown).reduce((sum, n) => sum + n, 0);
      income[team].push({...breakdown,total:reward});
      hero.gold += reward; hero.totalGold += reward; gold[team].push(reward);
      hero.kills += unit.kills; hero.deaths += unit.alive ? 0 : 1; hero.assists += unit.assists; hero.damage += Math.round(unit.damage);
      growHero(hero, unit, game, db, growthEvents, team);
    }
  }
  game.roundReport = { round: game.round, level: game.level, winner: outcome.winner, labels: outcome.labels,
    deaths, tactics: squads.map(team => team.map(unit => unit.hero.tacticId)), seconds: elapsed, survivors: squads.map(team => team.filter(h => h.alive).map(h => h.index)),
    heroStats: squads.map(team => team.map(h => ({ championId: h.hero.championId, kills: h.kills, deaths: h.alive ? 0 : 1,
      targetId: h.hero.targetId, tacticId: h.hero.tacticId, itemIds: h.itemIds, augmentIds: h.augmentIds, taken: Math.round(h.taken),
      recasts: h.recasts, slimeHits: h.slimeHits, blobs: h.blobs, skyHits: h.skyHits, oneHitCasts: h.oneHitCasts,
      assists: h.assists, controlHits: h.controlHits, damage: Math.round(h.damage), remainingHp: Math.round(h.hp), maxHp: Math.round(h.maxHp), steelHits: h.steelHits }))),
    encounter: clone(game.encounter), encounterResults: clone(encounterResults), snapshots,
    gold, income, shutdown, events, achievements, growthEvents, objectives: [], model: '死亡人数判胜 · 50 秒上限 · 技能/走位为抽象模拟' };
  Object.assign(game.roundReport, battleNarrative(game, squads, db));
  phase(game, 'aftermath');
}
function battleNarrative(game, squads, db) {
  const report = game.roundReport;
  const side = team => team === 0 ? '蓝方' : '红方';
  const highlights = report.encounterResults.map(result => ({time:0,team:result.team,type:'encounter',text:`${side(result.team)}选择「${result.choiceName}」：${result.text}`}));
  const kills = report.events.filter(e=>e.type==='kill');
  if (kills[0]) highlights.push({...kills[0],text:`首次减员：${kills[0].text}`});
  const remaining=[5,5]; let previousLead=null; let reversal=null;
  for (const time of [...new Set(kills.map(e=>e.time))]) {
    for (const event of kills.filter(e=>e.time===time)) remaining[event.targetTeam]--;
    const leader=remaining[0]===remaining[1]?null:remaining[0]>remaining[1]?0:1;
    if (leader!==null && previousLead!==null && leader!==previousLead && !reversal) reversal={time,team:leader,type:'swing',text:`${time.toFixed(1)} 秒，${side(leader)}以 ${remaining[leader]} 对 ${remaining[1-leader]} 名存活英雄反超人数。`};
    if (leader!==null) previousLead=leader;
  }
  if (reversal) highlights.push(reversal);
  for (const squad of squads) for (const unit of squad) {
    const name=byId(db.champions,unit.hero.championId).name;
    if (unit.recasts) highlights.push({time:report.seconds,team:unit.team,heroIndex:unit.index,type:'augment',text:`${name}以终极技收割，登峰造极境刷新了 ${unit.recasts} 次终极技。`});
    if (unit.slimeHits) highlights.push({time:report.seconds,team:unit.team,heroIndex:unit.index,type:'augment',text:`${name}的黏液命中 ${unit.slimeHits} 轮，回收了 ${unit.blobs} 个液团。`});
    if (unit.kills>=2) highlights.push({time:report.seconds,team:unit.team,heroIndex:unit.index,type:'multikill',text:`${name}本波完成 ${unit.kills} 次击倒，实际输出 ${Math.round(unit.damage)}。`});
    if (unit.protectedHits>0) highlights.push({time:report.seconds,team:unit.team,heroIndex:unit.index,type:'tactic',text:`${name}的保护后排策略覆盖了 ${unit.protectedHits} 次指向己方后排的攻击。`});
    if (unit.interruptHits>0) highlights.push({time:report.seconds,team:unit.team,heroIndex:unit.index,type:'tactic',text:`${name}的反打/开团策略限制了 ${unit.interruptHits} 次突进或爆发攻击。`});
    if (unit.executeHits>0) highlights.push({time:report.seconds,team:unit.team,heroIndex:unit.index,type:'tactic',text:`${name}对低于 35% 生命目标触发了 ${unit.executeHits} 次收割增伤。`});
    if (unit.steelHits>0) highlights.push({time:report.seconds,team:unit.team,heroIndex:unit.index,type:'growth',text:`${name}本波有效触发心之钢 ${unit.steelHits} 次。`});
  }
  const last= kills.at(-1); if(last && last!==kills[0])highlights.push({...last,text:`最后一次减员：${last.text}`});
  const closing=`${report.seconds.toFixed(1)} 秒后，蓝方阵亡 ${report.deaths[0]} 人、红方阵亡 ${report.deaths[1]} 人；${report.winner===null?'双方以平局收场':side(report.winner)+'取得'+report.labels[report.winner]}。`;
  return {narrative:{opening:`第 ${game.round} 波，双方以 ${game.level} 级进入「${game.encounter.title}」。${game.encounter.description}`,turningPoint:reversal?.text || (kills[0] ? `首次减员，${kills[0].text}。` : '交战达到时间上限，双方没有英雄阵亡。'),closing},highlights:highlights.slice(0,14)};
}
function growHero(hero, unit, game, db, events, team) {
  const add = (key, amount, cap, name) => {
    if (!amount) return;
    const old = hero.growth[key] || 0; const value = Math.min(cap, old + Math.round(amount));
    hero.growth[key] = value;
    if (value > old) events.push({ team, heroIndex: hero.index, key, amount: value - old, total: value, text: `${name} +${value - old}（累计 ${value}）` });
  };
  if (hero.augmentIds.includes('soul_eater')) {
    const gained = (hero.growth.soul_eater || 0) - unit.initialSoul;
    if (gained > 0) events.push({team,heroIndex:hero.index,key:'soul_eater',amount:gained,total:hero.growth.soul_eater,text:`吞噬灵魂 ${unit.controlHits} 次定身，永久生命 +${gained}（累计 ${hero.growth.soul_eater}）`});
  }
  if (hero.augmentIds.includes('slap_around')) {
    const beforeDeath = hero.growth.slap_around || 0;
    if (!unit.alive) hero.growth.slap_around = Math.floor(beforeDeath * .5);
    const total = hero.growth.slap_around || 0;
    events.push({team,heroIndex:hero.index,key:'slap_around',amount:total-unit.initialSlap,total,text:`扇巴掌 ${unit.controlHits} 次定身${unit.alive ? '' : `，阵亡损失 ${beforeDeath-total} 层`}；剩余 ${total} 层适应之力`});
  }
  const stackFactor = hero.augmentIds.includes('stackosaurusrex') ? 2 : 1;
  const steelFactor = (hero.tacticId === 'steel' ? 1.4 : 1) * (hero.growth.steelComplete ? 3 : 1);
  if (hero.itemIds.includes('3084')) {
    add('3084', unit.steelHits * (22 + game.level * 2) * steelFactor, 2200, '心之钢生命');
    const awarded=completeSteelQuest(hero);
    if(awarded)events.push({team,heroIndex:hero.index,key:'steelComplete',amount:awarded,total:hero.growth['3084'],
      text:`钢化你心达成，当前及后续叠层变为三倍。额外增加 ${awarded} 生命，累计 ${hero.growth['3084']}。`});
  }
  if (hero.augmentIds.includes('phenomenal_evil')) add('phenomenal_evil', Math.min(35, unit.secondsAlive / 2.5), 240, '超凡邪恶法强');
  if (hero.augmentIds.includes('infinite_recursion')) add('infinite_recursion', unit.kills + unit.assists, 35, '无限循环往复参与击杀');
  if (hero.itemIds.includes('126697')) add('126697', (unit.kills + Math.min(2, unit.assists)) * 3, 100, '狂妄攻击力');
  if (hero.itemIds.includes('6657')) add('6657', 2, 10, '时光之杖层数');
  if (hero.augmentIds.includes('double_time')) add('double_time', Math.min(180, unit.secondsAlive * 4), 900, '双重奏法力');
  if (hero.augmentIds.includes('weapon_of_destiny')) add('weapon_of_destiny', unit.kills + unit.assists, 25, '命定之器参团成长');
  if (hero.augmentIds.includes('heavy_is_the_crown')) {
    const previous=hero.growth.heavy_is_the_crown||0;
    const earned=unit.kills+unit.assists;
    const beforeDeath=Math.min(20,previous+earned);
    const total=unit.alive?beforeDeath:Math.floor(beforeDeath/2);
    hero.growth.heavy_is_the_crown=total;
    if(earned||total!==previous)events.push({team,heroIndex:hero.index,key:'heavy_is_the_crown',amount:total-previous,total,
      text:`王冠之重参与击杀 ${earned} 次${unit.alive?'':`，阵亡损失 ${beforeDeath-total} 层`}，剩余 ${total} 层。`});
  }
  if (['Nasus', 'Veigar', 'Smolder', 'Senna', 'Sion', 'Chogath', 'AurelionSol', 'Thresh', 'Kindred'].includes(hero.championId)) {
    const count = (8 + Math.min(20, unit.secondsAlive / 2) + unit.kills * 3) * stackFactor * ((hero.roundProcs || []).includes('stack_dragon') ? 1.25 : 1);
    add('champion', count, 350, '英雄永久成长');
  }
  for (const [base, evolved] of [['3004', '3042'], ['3119', '3121'], ['3003', '3040']]) {
    if (!hero.itemIds.includes(base) || !byId(db.items, evolved)) continue;
    const key = `evolve:${base}`; hero.growth[key] = (hero.growth[key] || 0) + 1;
    if (hero.growth[key] >= 2) {
      hero.itemIds = hero.itemIds.map(id => id === base ? evolved : id); delete hero.growth[key];
      events.push({ team, heroIndex: hero.index, key, text: `${byId(db.items, base).name} 已进化为 ${byId(db.items, evolved).name}` });
    }
  }
}
// The client and the server see the same two possible outcomes. This function
// never consults either pending order or consumes a random roll.
export function previewObjective(game, team, id) {
  const unavailable = reason => ({
    available: false, reason, damage: 0, defendedDamage: 0, gold: 0, defendedGold: 0,
    chance: 0, defendedChance: 0, momentumDelta: 0, failMomentumDelta: 0,
  });
  const report = game.roundReport;
  if (game.phase !== 'aftermath' || !report || ![0, 1].includes(team) || !byId(OBJECTIVES, id)) {
    return unavailable('当前无法选择这个战后行动');
  }
  const final = game.round === LEVELS.length;
  const alive = report.survivors[team];
  if (id === 'backdoor' && game.round < 6) return unavailable('绕后偷塔从第 6 波开放');
  if (final && ['farm_wave', 'take_camps'].includes(id)) return unavailable('决战后没有下一波，无法再利用补给');
  if (!alive.length && ['push_tower', 'backdoor', 'take_camps'].includes(id)) return unavailable('我方无人存活，无法执行');
  const maxDamage = Math.max(0, game.teams[1 - team].baseHp - (final ? 0 : 5));
  if (maxDamage === 0 && ['push_tower', 'backdoor'].includes(id)) return unavailable('决战前敌方基地最低保留 5 点耐久');

  const side = game.teams[team];
  const split = alive.filter(index => side.heroes[index].tacticId === 'split').length;
  const siege = report.encounterResults?.find(result => result.team === team)?.effects?.siegePct || 0;
  const capDamage = amount => Math.min(maxDamage, Math.round(amount * (1 + siege)));
  const result = {...unavailable(''), available: true, chance: 1, defendedChance: 1};
  if (id === 'push_tower') {
    const push = Math.round((3 + alive.length * 1.8 + split * 2) * (report.winner === team ? 1.25 : .55));
    result.damage = capDamage(push);
    result.defendedDamage = capDamage(Math.round(push * .45));
    if (!final) {
      result.gold = result.damage * 25;
      result.defendedGold = result.defendedDamage * 25;
    }
  } else if (id === 'backdoor') {
    const chance = .28 + alive.length * .06 + (split ? .18 : 0);
    result.chance = clamp(chance, .05, .75);
    result.defendedChance = clamp(chance - .35, .05, .75);
    result.damage = result.defendedDamage = capDamage(18);
    if (!final) {
      result.gold = result.defendedGold = 200;
      result.failMomentumDelta = Math.max(-2, side.momentum - .4) - side.momentum;
    }
  } else if (id === 'farm_wave') {
    result.gold = result.defendedGold = 450;
  } else if (id === 'take_camps') {
    result.gold = result.defendedGold = alive.length * 55;
    result.momentumDelta = Math.min(2, side.momentum + alive.length * .22) - side.momentum;
  } else if (id === 'defend_tower' && !final) {
    result.gold = result.defendedGold = 160;
    result.momentumDelta = Math.max(-.4, side.momentum) - side.momentum;
  }
  return result;
}

function compareFinal(a, b, hpA = a.baseHp, hpB = b.baseHp) {
  if (hpA !== hpB) return {margin: hpA - hpB, reason: '七波战罢，基地耐久更高'};
  if (a.score !== b.score) return {margin: a.score - b.score, reason: '基地耐久相同，团战积分更高'};
  if (a.deaths !== b.deaths) return {margin: b.deaths - a.deaths, reason: '基地与积分相同，累计阵亡更少'};
  return {margin: 0, reason: '基地耐久、团战积分与累计阵亡均相同，握手言和'};
}

// In the final wave, compare actual wins/draws against every legal response.
// No scouting of pending actions or game.rng, including in solo second-seat AI.
export function chooseAutoObjective(game, team) {
  const options = side => OBJECTIVES.map(({id}) => ({id, ...previewObjective(game, side, id)})).filter(o => o.available);
  const ours = options(team);
  if (!ours.length) throw new Error('当前阶段没有可用的战后行动');
  const side = game.teams[team], rival = game.teams[1 - team];
  const push = byId(ours, 'push_tower');
  if (game.round < LEVELS.length) {
    const behind = rival.baseHp - side.baseHp;
    if (game.round === 6 && behind > (push?.damage || 0) && byId(ours, 'backdoor')) return 'backdoor';
    if (push && game.roundReport.winner === team && (game.roundReport.survivors[team].length >= 2 || game.round >= 4)) return 'push_tower';
    const threat = previewObjective(game, 1 - team, 'push_tower');
    if (threat.available && (game.round >= 5 || (behind < 0 && threat.damage >= -behind))) return 'defend_tower';
    return 'farm_wave';
  }
  const theirs = options(1 - team);
  function outcomes(order, response) {
    const defended = response.id === 'defend_tower';
    const chance = defended ? order.defendedChance : order.chance;
    const damage = defended ? order.defendedDamage : order.damage;
    return chance === 1 ? [[damage, 1]] : [[damage, chance], [0, 1 - chance]];
  }
  let best = null;
  for (const order of ours) {
    let score = 0;
    for (const response of theirs) {
      for (const [dealt, p] of outcomes(order, response)) {
        for (const [taken, q] of outcomes(response, order)) {
          const {margin} = compareFinal(side, rival, side.baseHp - taken, rival.baseHp - dealt);
          score += Math.sign(margin) * p * q;
        }
      }
    }
    if (!best || score > best.score + 1e-9) best = {id:order.id, score};
  }
  return best.id;
}

function finishObjectives(game) {
  const report = game.roundReport;
  const orders = game.teams.map((side, team) => previewObjective(game, team, side.objectiveId));
  for (const team of [0, 1]) {
    const side = game.teams[team], other = game.teams[1 - team];
    const id = side.objectiveId, preview = orders[team];
    const defended = other.objectiveId === 'defend_tower' && ['push_tower', 'backdoor'].includes(id);
    const chance = defended ? preview.defendedChance : preview.chance;
    // A pre-upgrade save can already contain a locked, now-ineligible order.
    const success = preview.available && (chance === 1 || random(game) < chance);
    const damage = success ? (defended ? preview.defendedDamage : preview.damage) : 0;
    const gold = success ? (defended ? preview.defendedGold : preview.gold) : 0;
    const momentumDelta = success ? preview.momentumDelta : preview.failMomentumDelta;
    side.momentum += momentumDelta;
    other.baseHp -= damage;
    for (const hero of side.heroes) { hero.gold += gold; hero.totalGold += gold; }
    const preventedDamage = defended && id === 'push_tower' ? preview.damage - damage : 0;
    const reason = preview.reason || (!success ? '偷塔未能得手' : '');
    report.objectives.push({team, id, name: byId(OBJECTIVES, id)?.name, damage, gold, success,
      reason, chance, momentumDelta, defended, preventedDamage});
  }
  report.baseHp = game.teams.map(t => t.baseHp); report.score = game.teams.map(t => t.score);
  if (report.narrative) report.narrative.closing += ' ' + report.objectives.map(o => {
    const teamName = o.team === 0 ? '蓝方' : '红方';
    const result = [o.reason, o.damage && `推进 ${o.damage} 点`, o.preventedDamage && `对手回防抵消 ${o.preventedDamage} 点`,
      o.gold && `每人获得 ${o.gold} 金币`, o.momentumDelta && `士气${o.momentumDelta > 0 ? '上升' : '下降'} ${Number(Math.abs(o.momentumDelta).toFixed(2))}`].filter(Boolean);
    return `${teamName}选择${o.name}${result.length ? '，' + result.join('，') : ''}。`;
  }).join(' ');
  game.history.push(clone(report));
  if (game.round === LEVELS.length) {
    const [a, b] = game.teams;
    const {margin, reason} = compareFinal(a, b);
    const winner = margin === 0 ? null : margin > 0 ? 0 : 1;
    game.result = { winner, reason, score: [a.score, b.score], baseHp: [a.baseHp, b.baseHp], deaths: [a.deaths, b.deaths] };
  }
  publish(game); phase(game, 'report');
}
function advance(game, db) {
  switch (game.phase) {
    case 'draft': publish(game); prepareAugments(game, db); break;
    case 'augment': publish(game); phase(game, 'shop'); break;
    case 'shop': publish(game); phase(game, 'plan'); break;
    case 'plan': fight(game, db); break;
    case 'aftermath': finishObjectives(game); break;
    case 'report':
      if (game.result) { phase(game, 'finished'); break; }
      game.round++; game.level = LEVELS[game.round - 1]; game.roundReport = null;
      ensureEncounter(game);
      for (const team of game.teams) {
        team.objectiveId = null;
        for (const hero of team.heroes) { hero.level = game.level; hero.roundProcs = []; }
      }
      if (AUGMENT_ROUNDS.includes(game.round)) prepareAugments(game, db); else phase(game, 'shop');
      break;
    default: throw new Error('当前阶段无法推进');
  }
}
function ready(game, team) {
  const side = game.teams[team];
  if (game.phase === 'draft' && side.heroes.some(h => !h.championId)) throw new Error('请为五名英雄全部完成选择');
  if (game.phase === 'augment' && side.heroes.some(h => !h.augmentPicked)) throw new Error('请为五名英雄全部选择海克斯');
  if (game.phase === 'aftermath' && !side.objectiveId) throw new Error('请选择战后行动');
  if (game.phase === 'finished') throw new Error('对局已经结束');
  side.ready = true;
}
export const UPGRADE_ITEMS = {
  quest_steel_your_heart:'3084', upgrade_sundered_sky:'6610', upgrade_ravenous_hydra:'3074',
  upgrade_infinity_edge:'3031', upgrade_collector:'6676', upgrade_sheen:'3078', upgrade_immolate:'3068',
  upgrade_sword_of_blossoming_dawn:'124011', upgrade_stormsurge:'4646', upgrade_zhonyas:'3157', upgrade_deaths_dance:'6333',
};
export function upgradeActive(hero,id) {
  if (id==='upgrade_sheen') return hero.itemIds.some(item=>['2510','3057','3078','3100','3508','6662'].includes(item));
  if (id==='upgrade_immolate') return hero.itemIds.some(item=>['6664','3068'].includes(item));
  return Boolean(UPGRADE_ITEMS[id] && hero.itemIds.includes(UPGRADE_ITEMS[id]));
}
function recommendedItems(game, team, hero, db) {
  const enemies = game.teams[1 - team].heroes.map(h => byId(db.champions, h.championId)).filter(Boolean);
  const count = tag => enemies.filter(c => c.tags.includes(tag)).length;
  const physical = count('Marksman') + count('Fighter') + count('Assassin');
  const magical = count('Mage');
  const tanks = count('Tank') + count('Fighter');
  const healing = count('Support') >= 1 || enemies.some(c => ['Vladimir', 'Aatrox', 'Warwick', 'DrMundo', 'Swain', 'Briar'].includes(c.id));
  const role = roleOf(byId(db.champions, hero.championId));
  const mr = magical >= physical;
  const boots = mr ? '3111' : '3047';
  const plans = {
    Tank: ['3084', boots, mr ? '4401' : '3143', healing ? '3075' : '3068', mr ? '3065' : '2501', mr ? '2501' : '3065'],
    Fighter: ['3078', boots, '3053', mr ? '3156' : '6333', healing ? '6609' : '3074', '2501'],
    Mage: ['6653', '3020', tanks >= 2 ? '3135' : '3089', healing ? '3165' : '4628', tanks >= 2 ? '3089' : '3135', '3157'],
    Marksman: [tanks >= 2 ? '3153' : '6672', '3006', healing ? '3033' : '3036', '3031', tanks >= 2 ? '6672' : '3153', '3085'],
    Assassin: ['3142', boots, '6692', tanks >= 2 ? '3036' : '6676', '6696', mr ? '3156' : '3814'],
    Support: ['6617', '3158', physical >= 3 ? '3190' : '3107', healing ? '3165' : '3504', '2065', '3222'],
  };
  const linked = hero.augmentIds.flatMap(id=>{
    if(id==='upgrade_sheen')return [role==='Mage'?'3100':role==='Tank'?'6662':'3078'];
    return UPGRADE_ITEMS[id]||[];
  });
  return [...new Set([...linked,...plans[role]])].filter(id => {
    const item = byId(db.items, id);
    return item && item.purchasable !== false && ['legendary', 'boots'].includes(item.category);
  });
}
function autoHeroInternal(game, team, index, db) {
  const hero = game.teams[team].heroes[index];
  if (game.phase === 'draft') {
    if (hero.championId) return;
    const roles = game.teams[team].heroes.filter(h => h.championId).map(h => roleOf(byId(db.champions, h.championId)));
    const desired = ROLES[index];
    if (hero.heroRerollsRemaining > 0 && !hero.heroOffers.some(id => byId(db.champions, id).tags.includes(desired))) {
      heroOffers(game, team, index, db); hero.heroRerollsRemaining--;
    }
    const sorted = hero.heroOffers.map(id => byId(db.champions, id)).sort((a, b) => {
      const score = c => (c.tags.includes(desired) ? 5 : 0) + (roles.includes(roleOf(c)) ? 0 : 3);
      return score(b) - score(a);
    });
    hero.championId = sorted[0].id;
  } else if (game.phase === 'augment') {
    if (hero.augmentPicked) return;
    const role = roleOf(byId(db.champions, hero.championId)); const preferences = ROLE_AUGMENTS[role];
    const rank = id => {
      if (upgradeActive(hero,id)) return 115;
      if (id==='stackosaurusrex'&&['Nasus','Veigar','Smolder','Senna','Sion','Chogath','AurelionSol','Thresh','Kindred'].includes(hero.championId))return 110;
      if (['soul_eater','slap_around'].includes(id))return CONTROL_CHAMPIONS.has(hero.championId)?94:-5;
      if (['first_aid_kit','group_hug','critical_healing'].includes(id)&&!byId(db.champions,hero.championId).tags.includes('Support'))return -1;
      const index = preferences.indexOf(id);
      return index < 0 ? (EXPLICIT.has(id)?10:0) : 100 - index;
    };
    const chosen = [...hero.augmentOffers].sort((a, b) => rank(b) - rank(a))[0];
    selectAugment(game, hero, chosen, db);
  } else if (game.phase === 'shop') {
    const role = roleOf(byId(db.champions, hero.championId));
    const ids = recommendedItems(game, team, hero, db).slice(0,6);
    // Complete recipes before buying into a free slot. A full inventory can still
    // accept upgrades, including tier-two boots and recipes with duplicate parts.
    const buildsFromInventory = id => byId(db.items,id).from?.some(part => hero.itemIds.includes(part)) || false;
    const order = [...ids].sort((a,b) => Number(buildsFromInventory(b)) - Number(buildsFromInventory(a)));
    for (const id of order) {
      if (hero.itemIds.includes(id)) continue;
      try { buy(hero, id, db, true); continue; } catch { /* Consider a safe replacement below. */ }
      if (game.round < 4 || !Array.isArray(hero.autoPurchases)) continue;
      // No provenance in an older save means no permission to sell. Never discard
      // growth gear, even before its first stack or after its evolution.
      const eligible = hero.itemIds.filter(owned => {
        if (!hero.autoPurchases.includes(owned) || ids.includes(owned)) return false;
        if (['3084','126697','6657','3070','3003','3004','3119','2526'].includes(owned)) return false;
        if (hero.growth[owned] || hero.growth[`evolve:${owned}`]) return false;
        const category = byId(db.items,owned)?.category;
        return category === 'starter' || (hero.itemIds.length === 6 && category === 'legendary');
      });
      for (const obsolete of eligible) {
        const candidate = clone(hero);
        sell(candidate, obsolete, db);
        try { buy(candidate, id, db, true); } catch { continue; }
        Object.assign(hero, candidate);
        break;
      }
    }
    if (!hero.itemIds.length) {
      const starter = role === 'Mage' || role === 'Support' ? '1056' : role === 'Tank' ? '1054' : '1055';
      if (byId(db.items, starter)) try { buy(hero, starter, db, true); } catch { /* Price unavailable. */ }
    }
  } else if (game.phase === 'plan') {
    const role = roleOf(byId(db.champions, hero.championId));
    const opponents = game.teams[1 - team].heroes;
    const enemies = opponents.map(h => byId(db.champions, h.championId));
    const previous = game.history.at(-1)?.tactics?.[1 - team] || [];
    const divers = previous.filter(t => ['dive', 'burst'].includes(t)).length + enemies.filter(c => c.tags.includes('Assassin')).length;
    const fragile = enemies.filter(backline).length;
    hero.tacticId = {Tank: divers >= 2 ? 'control' : hero.itemIds.includes('3084') && game.round < 5 ? 'steel' : 'engage', Fighter: fragile >= 3 ? 'dive' : 'engage', Mage: fragile >= 4 ? 'burst' : 'poke', Marksman: 'kite', Assassin: 'dive', Support: 'peel'}[role];
    if(hero.augmentIds.includes('draw_your_sword')&&['kite','poke'].includes(hero.tacticId))hero.tacticId='sustain';
    hero.targetId = role === 'Assassin' || role === 'Mage' ? 'backline' : role === 'Support' ? 'weakest' : 'frontline';
    if (['Assassin', 'Mage'].includes(role)) {
      const threats = opponents.map((enemy, i) => ({index: i, champion: enemies[i], damage: game.history.at(-1)?.heroStats?.[1 - team]?.[i]?.damage || 0})).filter(e => backline(e.champion));
      threats.sort((a,b) => b.damage - a.damage);
      if (threats.length) hero.targetId = threats[0].index;
    }
    // Regroup after defeat using only the previous public report. Avoid
    // scattering attacks over a tank and two different carries again.
    const last = game.history.at(-1);
    if (last?.winner === 1 - team && last.heroStats?.[1 - team]?.length) {
      const threat = last.heroStats[1 - team]
        .map((stat, index) => ({index, damage: stat.damage, champion: enemies[index]}))
        .filter(row => row.champion)
        .sort((a, b) => b.damage - a.damage)[0];
      if (!threat) return;
      const guarded = previous.filter(t => ['control', 'peel'].includes(t)).length >= 2;
      const previousLoss = game.history.at(-2)?.winner === 1 - team;
      // If the last regroup also failed, try the other route: burn down
      // their screen together or bypass it, instead of repeating a wipe.
      const attackedCarry = last.heroStats[team]?.filter(stat => typeof stat.targetId === 'number' && enemies[stat.targetId] && backline(enemies[stat.targetId])).length >= 3;
      const dive = backline(threat.champion) && (previousLoss ? !attackedCarry : !guarded);
      if (role === 'Support') {
        hero.tacticId = divers >= 2 ? 'control' : 'peel';
      } else if (role === 'Tank') {
        hero.tacticId = divers >= 2 ? 'control' : dive ? 'dive' : 'sustain';
      } else if (dive) {
        hero.tacticId = role === 'Mage' && !hero.augmentIds.includes('draw_your_sword') ? 'burst' : 'dive';
      } else {
        hero.tacticId = role === 'Marksman' && !hero.augmentIds.includes('draw_your_sword') ? 'kite' : 'burst';
      }
      hero.targetId = dive || !backline(threat.champion) ? threat.index : 'frontline';
    }
  } else throw new Error('当前阶段不能配置单个英雄');
}
export function autoHero(game, team, heroIndex, db) { return actSquad(game, {team, heroIndex, type: 'auto-hero'}, db); }
export function autoTeam(game, team, db) {
  if (![0, 1].includes(team)) throw new Error('无效队伍');
  if (game.teams[team].ready || game.phase === 'finished') return clone(game);
  let next = clone(game);
  if (['draft', 'augment', 'shop', 'plan'].includes(game.phase)) {
    for (let i = 0; i < 5; i++) autoHeroInternal(next, team, i, db);
    if (game.phase === 'plan') {
      ensureEncounter(next);
      if (next.teams[team].eventChoiceId === DEFAULT_EVENT_CHOICE) {
        const heroes=next.teams[team].heroes;
        const healers=heroes.filter(h=>byId(db.champions,h.championId).tags.includes('Support') || h.tacticId==='sustain').length;
        const value = effects => (effects.attackPct||0)+(effects.defensePct||0)+(effects.openingPct||0)*(effects.openingSeconds||0)/25+(effects.healPct||0)*healers/8+(effects.siegePct||0)*.12+(effects.goldPerHero||0)*.00003+heroes.reduce((sum,h)=>sum+(effects.tacticBonuses?.[h.tacticId]||0),0)/5;
        const choices=next.encounter.choices.filter(c=>heroes.every(h=>h.gold>=c.costPerHero));
        const score=c=>c.successChance*value(c.effects)+(1-c.successChance)*value(c.failureEffects)-c.costPerHero*.00003;
        choices.sort((a,b)=>score(b)-score(a));
        chooseEncounter(next,team,choices[0]?.id||DEFAULT_EVENT_CHOICE);
      }
    }
  } else if (game.phase === 'aftermath') {
    next.teams[team].objectiveId = chooseAutoObjective(next, team);
  }
  next = actSquad(next, {team, type: 'ready'}, db);
  return next;
}
export function actSquad(game, action, db) {
  const {team, type, heroIndex} = action || {};
  if (![0, 1].includes(team)) throw new Error('无效队伍');
  if (game.phase === 'finished') throw new Error('对局已经结束');
  if (game.teams[team].ready) throw new Error('本队已经准备，请等待另一队');
  const next = clone(game); ensureEncounter(next); const side = next.teams[team];
  const heroActions = ['pick-hero', 'reroll-hero', 'pick-augment', 'reroll-augment', 'buy', 'sell', 'plan', 'auto-hero'];
  if (heroActions.includes(type) && (!Number.isInteger(heroIndex) || heroIndex < 0 || heroIndex > 4)) throw new Error('无效英雄位置');
  const hero = side.heroes[heroIndex];
  const requirePhase = expected => { if (next.phase !== expected) throw new Error('当前阶段不能执行该操作'); };
  switch (type) {
    case 'pick-hero':
      requirePhase('draft');
      if (!hero.heroOffers.includes(action.championId)) throw new Error('只能选择随机候选英雄');
      hero.championId = action.championId; break;
    case 'reroll-hero':
      requirePhase('draft');
      if (hero.heroRerollsRemaining <= 0 || hero.championId) throw new Error('已选择英雄或重随机次数已用完');
      heroOffers(next, team, heroIndex, db); hero.heroRerollsRemaining--; break;
    case 'pick-augment': requirePhase('augment'); selectAugment(next, hero, action.augmentId, db); break;
    case 'reroll-augment':
      requirePhase('augment');
      if (hero.augmentPicked || hero.augmentRerollsRemaining <= 0) throw new Error('本次海克斯刷新次数已用完或已锁定');
      augmentOffers(next, hero, db); hero.augmentRerollsRemaining--; break;
    case 'buy': requirePhase('shop'); buy(hero, action.itemId, db); break;
    case 'sell': requirePhase('shop'); sell(hero, action.itemId, db); break;
    case 'plan':
      requirePhase('plan');
      if (!TACTICS.some(t => t.id === action.tacticId)) throw new Error('无效团战策略');
      if (!(Number.isInteger(action.targetId) && action.targetId >= 0 && action.targetId <= 4) && !['frontline', 'backline', 'weakest'].includes(action.targetId)) throw new Error('无效优先目标');
      hero.tacticId = action.tacticId; hero.targetId = action.targetId; break;
    case 'event-choice': requirePhase('plan'); chooseEncounter(next, team, action.choiceId); break;
    case 'objective': {
      requirePhase('aftermath');
      const order = previewObjective(next, team, action.objectiveId);
      if (!order.available) throw new Error(order.reason);
      side.objectiveId = action.objectiveId; break;
    }
    case 'auto-hero': autoHeroInternal(next, team, heroIndex, db); break;
    case 'ready': ready(next, team); break;
    default: throw new Error('未知操作');
  }
  if (next.teams.every(t => t.ready)) advance(next, db);
  next.revision++;
  return next;
}
export function viewSquad(game, team) {
  const view = clone(game); ensureEncounter(view); view.youTeam = team;
  delete view.rng; delete view.eventSeed; delete view.encounterSettlement;
  for (const side of view.teams) for (const hero of side.heroes) delete hero.autoPurchases;
  const hidden = view.teams[1 - team];
  if (!hidden) return view;
  if (['draft','augment','shop','plan'].includes(game.phase)) hidden.eventChoiceId = null;
  hidden.objectiveId = ['aftermath'].includes(game.phase) ? null : hidden.objectiveId;
  for (const hero of hidden.heroes) {
    hero.heroOffers = []; hero.augmentOffers = []; hero.seenAugmentIds = []; hero.lastTransmute = null;
    if (game.phase === 'draft') {
      hero.championId = null;
      hero.heroRerollsRemaining = 0;
    }
    if (game.phase === 'augment') {
      hero.augmentPicked = false;
      hero.augmentRerollsRemaining = 0;
    }
    if (['augment', 'shop'].includes(game.phase) && hero.published) {
      hero.itemIds = [...hero.published.itemIds]; hero.augmentIds = [...hero.published.augmentIds]; hero.gold = hero.published.gold;
      // Withhold reward totals and sold-item stacks as well as the names of hidden cards and items.
      hero.totalGold = hero.published.totalGold;
      hero.growth = {...hero.published.growth};
      if (game.phase === 'augment') {
        hero.augmentStages = hero.augmentStages?.slice(0, hero.augmentIds.length) || [];
        hero.augmentSelections = AUGMENT_ROUNDS.indexOf(game.round);
      }
    }
    if (game.phase === 'plan') { hero.tacticId = null; hero.targetId = null; }
    delete hero.published;
  }
  return view;
}
