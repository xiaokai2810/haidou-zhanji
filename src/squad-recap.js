// Use only completed, public reports. A saved roster may contain final totals,
// which would double-count a wave or reveal later results in a partial replay.
const list = value => Array.isArray(value) ? value : [];
const count = (value, max = Infinity) => Number.isFinite(value) && value >= 0 && value <= max ? value : null;
const known = (...values) => values.every(Number.isFinite);
const nameOf = (...values) => values.find(value => typeof value === 'string' && value.trim());

function heroName(rows, rosters, db, team, index) {
  const hero = rosters?.[team]?.heroes?.[index];
  const stat = rows.map(row => row.heroStats?.[team]?.[index]).find(s => s?.championId || s?.name);
  const id = nameOf(hero?.championId, stat?.championId);
  return nameOf(hero?.name, stat?.name, stat?.championName,
    list(db?.champions).find(c => c?.id === id)?.name, id, `席位 ${index + 1}`);
}

function summarize(rows, waves, team) {
  if (!rows.length) return '暂无可复盘的团战记录。';
  const results = {win: 0, draw: 0, loss: 0};
  let deaths = 0, enemyDeaths = 0, completeDeaths = rows.length === 7;
  for (const row of rows) {
    const ours = count(row.deaths?.[team], 5), theirs = count(row.deaths?.[1 - team], 5);
    if (known(ours, theirs)) {
      deaths += ours;
      enemyDeaths += theirs;
      results[ours === theirs ? 'draw' : ours < theirs ? 'win' : 'loss']++;
    } else {
      completeDeaths = false;
      if ([0, 1, null].includes(row.winner)) results[row.winner === null ? 'draw' : row.winner === team ? 'win' : 'loss']++;
    }
  }
  const n = results.win + results.draw + results.loss;
  const record = n ? `已记录 ${n} 波团战，我方 ${results.win} 胜 ${results.draw} 平 ${results.loss} 负。` : '旧战报缺少团战胜负记录。';
  const {round, ourBase, theirBase, ourScore, theirScore} = waves.at(-1);
  if (!known(ourBase, theirBase)) return record;
  const margin = ourBase - theirBase;
  const base = `第 ${round} 波后，我方基地耐久${margin ? (margin > 0 ? '领先' : '落后') + ' ' + Math.abs(margin) + ' 点' : '与对手持平'}。`;
  if (round < 7 || margin || !known(ourScore, theirScore)) return record + base;
  if (ourScore !== theirScore) return record + `基地耐久持平，团战积分 ${ourScore} 比 ${theirScore}，我方${ourScore > theirScore ? '获胜' : '落败'}。`;
  if (!completeDeaths) return record + '基地耐久与积分持平，累计阵亡记录不全。';
  if (deaths === enemyDeaths) return record + '基地耐久、积分和累计阵亡全部持平，双方战平。';
  return record + `基地耐久与积分持平，累计阵亡 ${deaths} 比 ${enemyDeaths}，我方${deaths < enemyDeaths ? '获胜' : '落败'}。`;
}

export function getMatchRecap(reports, team, rosters, db) {
  // A refresh can deliver the same round twice. Retain the last copy without
  // sorting or patching the input stored in the ongoing game or archive.
  const unique = new Map();
  for (const row of list(reports)) {
    if (Number.isInteger(row?.round) && row.round >= 1 && row.round <= 7) unique.set(row.round, row);
  }
  const rows = [...unique.values()].sort((a, b) => a.round - b.round);
  const rival = 1 - team;
  const waves = rows.map(row => ({
    round: row.round, ourBase: count(row.baseHp?.[team], 100), theirBase: count(row.baseHp?.[rival], 100),
    ourScore: count(row.score?.[team]), theirScore: count(row.score?.[rival]),
  }));
  const leaders = Array.from({length: 5}, (_, index) => ({
    index, name: heroName(rows, rosters, db, team, index), damage: 0, kills: 0, assists: 0, deaths: 0,
  }));
  const candidates = [];
  rows.forEach((row, i) => {
    const {round, ourBase, theirBase} = waves[i];
    const add = (kind, rank, title, text) => candidates.push({kind, rank, round, title, text});
    const before = waves[i - 1] ?? {round: 0, ourBase: 100, theirBase: 100};
    const actions = list(row.objectives);
    const action = side => actions.find(a => a?.team === side);
    const sideName = side => side === team ? '我方' : '敌方';
    // Never attribute a multi-wave change to one wave if a report is missing.
    if (before.round === round - 1 && known(before.ourBase, before.theirBase, ourBase, theirBase)) {
      const previous = before.ourBase - before.theirBase, current = ourBase - theirBase;
      const leader = current > previous ? team : rival;
      const side = sideName(leader);
      const change = Math.abs(current - previous);
      const damage = leader === team ? before.theirBase - theirBase : before.ourBase - ourBase;
      const choice = action(leader);
      const move = choice?.success !== false && choice?.id === 'backdoor' ? '绕后偷塔' :
        choice?.success !== false && choice?.id === 'push_tower' ? '抱团推塔' : '推进';
      const effect = `${side}${move}，对方基地耐久下降 ${damage} 点。波末我方 ${ourBase} 点，敌方 ${theirBase} 点。`;
      if (damage > 0 && change > 0 && Math.sign(previous) !== Math.sign(current)) {
        const title = !current ? `${side}追平基地耐久` : !previous ? `${side}取得推进优势` : `${side}反超基地耐久`;
        add('lead', (previous * current < 0 ? 120 : current ? 80 : 90) + change, title, effect);
      }
      if (damage > 0 && change > 0) add('siege', (move === '绕后偷塔' ? 72 : 45) + change, `${side}${move}`, effect);
    }
    for (const side of [team, rival]) {
      const attempt = action(side);
      if (attempt?.id === 'backdoor' && attempt.success === false && action(1 - side)?.id === 'defend_tower') {
        add('defense', 69, `${sideName(side)}偷塔未果`, `${sideName(1 - side)}选择回防守塔，${sideName(side)}的偷塔没有造成基地伤害。`);
      }
    }
    for (const hero of leaders) {
      const stats = row.heroStats?.[team]?.[hero.index];
      if (!stats) continue;
      for (const key of ['damage', 'kills', 'assists', 'deaths']) hero[key] += count(stats[key]) ?? 0;
      if (count(stats.kills, 5) >= 2) {
        const damage = count(stats.damage);
        add('kills', 52 + stats.kills * 5, `${hero.name}单波 ${stats.kills} 杀`,
          `${hero.name}完成 ${stats.kills} 次击倒${damage === null ? '' : `，造成 ${Math.round(damage).toLocaleString('zh-CN')} 点伤害`}。`);
      }
    }
    const ours = count(row.deaths?.[team], 5), theirs = count(row.deaths?.[rival], 5);
    if (known(ours, theirs) && ours !== theirs) {
      add('fight', 35 + Math.abs(ours - theirs) * 3, ours < theirs ? '我方赢下团战' : '敌方赢下团战',
        `我方阵亡 ${ours} 人，敌方阵亡 ${theirs} 人。`);
    }
  });
  const total = leaders.reduce((sum, hero) => sum + hero.damage, 0);
  for (const hero of leaders) hero.damageShare = total ? Math.round(hero.damage / total * 1000) / 10 : 0;
  leaders.sort((a, b) => b.damage - a.damage || a.index - b.index);

  // Prefer a reversal, a tactical play and a hero highlight over three copies
  // of the same type of event. Present them in the order they happened.
  const turningPoints = [], kinds = new Set();
  for (const {kind, round, title, text} of candidates.sort((a, b) => b.rank - a.rank || b.round - a.round)) {
    if (kinds.has(kind) || turningPoints.some(point => point.round === round)) continue;
    kinds.add(kind);
    turningPoints.push({round, title, text});
    if (turningPoints.length === 3) break;
  }
  turningPoints.sort((a, b) => a.round - b.round);
  return {summary: summarize(rows, waves, team), turningPoints, leaders, waves};
}
