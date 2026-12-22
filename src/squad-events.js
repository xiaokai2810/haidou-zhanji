// Original encounter fiction for this text game; these are not live-client ARAM rules.
// All randomness is derived here and never consumes the combat/draft RNG stream.
export const DEFAULT_EVENT_CHOICE = 'steady';
const safe = (name, description, successText) => ({
  id: DEFAULT_EVENT_CHOICE, name, description, costPerHero: 0, successChance: 1,
  effects: {}, failureEffects: {}, successText, failureText: '',
});
const choice = (id, name, description, costPerHero, successChance, effects, failureEffects, successText, failureText = '') => ({
  id, name, description, costPerHero, successChance, effects, failureEffects, successText, failureText,
});
export const ENCOUNTERS = [
  { id: 'whiteout', title: '风雪压桥', description: '骤雪遮住桥面的裂缝。前排正在试探冰层，侧翼只剩一串模糊的脚印。', choices: [
    safe('沿旧路前进', '踩着旧脚印过桥，不去试探薄冰。',
      '雪很快盖住了最后一串脚印。五个人沿着熟路走出了风雪。'),
    choice('clear_path', '清出安全通道', '标出冰缝，让队伍有地方落脚。', 30, 1, {defensePct:.035}, {},
      '红布条沿裂缝排成一线。交手时，队员们脚下多了几处稳当的退路。'),
    choice('ice_flank', '沿冰面抢侧翼', '抢先发难，冰面一旦开裂就难以互相照应。', 0, .72, {openingPct:.08,openingSeconds:8}, {defensePct:-.025},
      '冰层撑住了。敌人还在看着桥头，侧面已传来兵刃破空的声响。',
      '冰面突然裂开。队员们分散躲避，防线露出了空当。'),
  ]},
  { id: 'supply_cart', title: '遗落的补给车', description: '一辆补给车侧翻在桥边，药箱被雪盖住。搬走物资会耽误正面布阵。', choices: [
    safe('留给后续部队', '标记药箱位置，原队形继续前进。',
      '一面小旗插在雪堆上。补给车渐渐消失在队伍身后。'),
    choice('buy_bandages', '购买急救补给', '备足绷带与护垫，适合能持续回复的队伍。', 50, 1, {healPct:.07,defensePct:.01}, {},
      '护垫塞进甲缝，急救包挂在腰间。需要治疗时，药布伸手可及。'),
    choice('salvage_cart', '抢救补给箱', '开战时分发变卖所得。即使只收回成本，也得花力气搬箱子。', 40, .7, {goldPerHero:180,attackPct:-.02}, {goldPerHero:40,attackPct:-.02},
      '铜锁弹开，箱里装满了完好的药剂。大家分到了钱，搬箱子的手臂却还在发酸。',
      '瓶子全碎了，卖掉空箱仅够抵回搬运费。队伍还没缓过劲就得迎战。'),
  ]},
  { id: 'cannon_wave', title: '炮车正在过桥', description: '炮车轮轴卡在碎石间。队伍可以护送它，也可以拆下零件换取补给。', choices: [
    safe('按兵线节奏前进', '跟上队列，让车组自行排障。',
      '步兵从炮车两侧绕过，车轮后又响起了敲打声。'),
    choice('escort_cannon', '护送攻城炮车', '掩护牵制队员，为战后推塔或偷塔做准备。', 25, 1, {siegePct:.18,tacticBonuses:{split:.03}}, {},
      '轮轴转动起来。车身能掩护牵制的队员，炮口也已对准远处的防线。'),
    choice('strip_parts', '拆取备用零件', '开战时换得现钱，代价是分散火力。', 0, 1, {goldPerHero:100,attackPct:-.025}, {},
      '备用齿轮换成了金币。收起工具再举起武器，队伍的攻势慢了半拍。'),
  ]},
  { id: 'flickering_portal', title: '闪烁的传送阵', description: '旧传送阵亮起不稳定的光。校准可以争取先手，盲目进入则可能打乱队形。', choices: [
    safe('从桥面正面推进', '绕开符文，照原计划接敌。',
      '最后一人迈过阵外的石阶，传送阵在背后又闪了一下。'),
    choice('calibrate', '校准落点', '请人对齐符文，集中打出第一轮攻势。', 35, 1, {openingPct:.06,openingSeconds:8}, {},
      '符文依次亮起。五双靴子同时落地，第一轮攻势紧随而至。'),
    choice('blind_jump', '赌一次快速传送', '不等阵法稳定就起跳，落点偏移会分散火力。', 0, .65, {openingPct:.12,openingSeconds:8}, {attackPct:-.025},
      '白光一收，队伍已越过冰墙。第一轮攻击从近处骤然袭来。',
      '符文在半途熄灭。队员们落在桥面各处，很难把火力集中起来。'),
  ]},
  { id: 'narrow_bridge', title: '狭桥残垣', description: '倒塌的护栏让通路变窄。有人想守住窄口，也有人准备翻越残垣。', choices: [
    safe('依次通过窄口', '前排先行，后排按原分工跟进。',
      '最后一人穿过缺口，队伍在石栏尽头重新排开。'),
    choice('hold_wall', '筑起临时防线', '堆起石垒挡住来袭，也会压缩出手空间。', 25, 1, {defensePct:.04,attackPct:-.015}, {},
      '碎石垒到了胸口。身前多了掩护，能还击的缝隙也变窄了。'),
    choice('vault_wall', '翻越残垣包抄', '为绕后与收割探路，翻墙失手会露出侧翼。', 0, .75, {tacticBonuses:{dive:.06,execute:.04}}, {defensePct:-.03},
      '墙后有条隐蔽的小径。想要绕后切入或追击残敌的队员有了近路。',
      '一块石砖松脱滚落。侧翼还没站稳，就已暴露在对手眼前。'),
  ]},
  { id: 'cold_forge', title: '尚有余温的熔炉', description: '废弃铁匠铺里，余火还没有熄灭。趁开战前修整装备，或带走值钱的碎料。', choices: [
    safe('继续前进', '不在炉边停留，带着原有装备上阵。',
      '炉火闪了一下，桥面上的脚步声渐渐远去。'),
    choice('temper', '淬火修整兵刃', '借炉中余火重新锻打受损的刃口。', 70, 1, {attackPct:.03}, {},
      '水槽腾起一片白汽。兵刃出水时，锋口连成一道寒光。'),
    choice('collect_scrap', '收集金属碎料', '开战时领取回收款，负重会妨碍防守。', 0, 1, {goldPerHero:90,defensePct:-.025}, {},
      '回收商当场付了钱。背着待运的铁料，转身招架变得吃力。'),
  ]},
  { id: 'signal_beacon', title: '失灵的烽火', description: '桥头的信号装置忽明忽暗。修好它能看清接近的身影，强行点火则可能暴露位置。', choices: [
    safe('依靠队友报点', '放弃修理，沿用队内口令。',
      '烽火又暗了下去。桥上传来一声短哨，队友随即回应。'),
    choice('repair_signal', '修复警戒信号', '提早发现来袭，给留控制反打的队员争取时机。', 30, 1, {defensePct:.02,tacticBonuses:{control:.04}}, {},
      '灯火照亮了桥口。来敌的轮廓清晰可见，留着控制的队员也更好把握出手时机。'),
    choice('flash_signal', '点亮突袭信号', '借强光掩护开场突袭，逆风时可能晃到自己。', 0, .8, {openingPct:.07,openingSeconds:6}, {openingPct:-.04,openingSeconds:6},
      '烽火迎风蹿起。队伍借着刺眼的白光，抢出了第一轮攻势。',
      '风向忽变，浓烟倒灌。开场几秒，队员们只能隔着烟雾瞄准。'),
  ]},
  { id: 'echo_chamber', title: '桥下的回声', description: '桥洞把脚步与呼喊传得很远。队伍调整呼吸与节奏，等待下一次碰撞。', choices: [
    safe('保持安静', '收起号角，按手势行动。',
      '一只手高高举起。桥洞里只剩风声，队伍照常前进。'),
    choice('rally', '整队呼应', '约定求援口令，让治疗更有效。', 30, 1, {healPct:.10}, {},
      '短促的口令在桥下回荡。需要救治的人一开口，队友就能辨明方向。'),
    choice('feint', '制造佯攻回声', '用假脚步为开团与爆发创造机会，回音也可能扰乱己方。', 0, .7, {tacticBonuses:{engage:.06,burst:.06}}, {attackPct:-.02},
      '靴声从另一侧传来。对手分神的片刻，正适合先手开团或集中爆发。',
      '几重回声盖过了进攻口令。队员们各自出手，攻势没能接上。'),
  ]},
];
export function encounterHash(value) {
  let n = 2166136261;
  for (const c of String(value)) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  n ^= n >>> 16; n = Math.imul(n, 0x7feb352d); n ^= n >>> 15; n = Math.imul(n, 0x846ca68b); n ^= n >>> 16;
  return n >>> 0;
}
export function getEncounter(game) {
  if (game.encounter?.round === game.round && ENCOUNTERS.some(e => e.id === game.encounter.id)) return JSON.parse(JSON.stringify(game.encounter));
  const seed = game.eventSeed ?? encounterHash(`legacy:${game.rng}:${game.round}`);
  const deck = ENCOUNTERS.map((_, index) => index);
  let state = encounterHash(`schedule:${seed}`) || 0x6d2b79f5;
  for (let i = deck.length - 1; i > 0; i--) {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
    const j = Math.floor(state / 0x100000000 * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const index = deck[(game.round - 1) % deck.length];
  return {...JSON.parse(JSON.stringify(ENCOUNTERS[index])), round: game.round, defaultChoiceId: DEFAULT_EVENT_CHOICE};
}
// Called on a cloned trusted game. Never call this on a client-masked snapshot.
export function ensureEncounter(game) {
  if (!Number.isInteger(game.eventSeed)) game.eventSeed = encounterHash(`legacy:${game.rng}:${game.round}`);
  if (game.encounter?.round !== game.round) {
    game.encounter = getEncounter(game);
    for (const team of game.teams) team.eventChoiceId = DEFAULT_EVENT_CHOICE;
  }
  for (const team of game.teams) team.eventChoiceId ||= DEFAULT_EVENT_CHOICE;
  return game.encounter;
}
export function chooseEncounter(game, teamIndex, choiceId) {
  const encounter = ensureEncounter(game);
  const selected = encounter.choices.find(choice => choice.id === choiceId);
  if (!selected) throw new Error('不存在这个战场事件选项');
  if (game.teams[teamIndex].heroes.some(hero => hero.gold < selected.costPerHero)) throw new Error(`事件需要每名英雄 ${selected.costPerHero} 金币，有英雄余额不足`);
  game.teams[teamIndex].eventChoiceId = choiceId;
}
export function resolveEncounter(game) {
  const encounter = ensureEncounter(game);
  if (game.encounterSettlement?.round === game.round) return game.encounterSettlement.results;
  const results = game.teams.map((team, index) => {
    let selected = encounter.choices.find(choice => choice.id === team.eventChoiceId) || encounter.choices[0];
    const insufficient = team.heroes.some(hero => hero.gold < selected.costPerHero);
    if (insufficient) selected = encounter.choices[0];
    // Separate team lanes, identical probability law; changing choices never changes this roll.
    const roll = encounterHash(`roll:${game.eventSeed}:${game.round}:${index}`) / 0x100000000;
    const success = roll < selected.successChance;
    const effects = JSON.parse(JSON.stringify(success ? selected.effects : selected.failureEffects));
    for (const hero of team.heroes) {
      hero.gold -= selected.costPerHero;
      hero.gold += effects.goldPerHero || 0;
      hero.totalGold += effects.goldPerHero || 0;
    }
    return {team:index,choiceId:selected.id,choiceName:selected.name,success,effects,costPerHero:selected.costPerHero,
      text: `${insufficient ? '余额不足，改为稳妥方案。' : ''}${success ? selected.successText : selected.failureText}`};
  });
  game.encounterSettlement = {round:game.round,results};
  return results;
}
