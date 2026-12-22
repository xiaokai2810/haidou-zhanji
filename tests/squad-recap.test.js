import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSquad, autoTeam } from '../src/squad-engine.js';
import { getMatchRecap } from '../src/squad-recap.js';

const db = Object.fromEntries(['champions', 'items', 'augments'].map(name => [
  name, JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url))),
]));

test('both perspectives reproduce the finished engine scores, deaths and damage without touching the archive', () => {
  let game = createSquad({db, seed: 'recap'});
  for (let step = 0; step < 80 && game.phase !== 'finished'; step++) {
    game = autoTeam(game, game.teams[0].ready ? 1 : 0, db);
  }
  assert.equal(game.phase, 'finished');
  const saved = structuredClone(game);
  for (const team of [0, 1]) {
    const {leaders, waves, turningPoints, summary} = getMatchRecap(game.history, team, game.teams, db);
    assert.equal(waves.length, 7);
    assert.deepEqual(waves.at(-1), {round: 7, ourBase: game.result.baseHp[team], theirBase: game.result.baseHp[1-team],
      ourScore: game.result.score[team], theirScore: game.result.score[1-team]});
    assert.match(summary, /7 波团战/);
    assert.equal(leaders.length, 5);
    for (const [position, row] of leaders.entries()) {
      const hero = game.teams[team].heroes[row.index];
      assert.equal(row.name, db.champions.find(c => c.id === hero.championId).name);
      for (const stat of ['damage', 'kills', 'deaths', 'assists']) assert.equal(row[stat], hero[stat]);
      if (position) assert.ok(leaders[position - 1].damage >= row.damage);
    }
    assert.ok(Math.abs(leaders.reduce((n, hero) => n + hero.damageShare, 0) - 100) < 0.3);
    assert.ok(turningPoints.length > 0 && turningPoints.length <= 3);
    assert.ok(turningPoints.every((point, i) => !i || turningPoints[i - 1].round < point.round));
  }
  assert.deepEqual(game, saved);
});

test('red-side archive correctly identifies a lead reversal, failed steal during defense and a multi-kill', () => {
  const reports = [
    {round: 5, baseHp: [91, 82], deaths: [3, 5], heroStats: [[], [{kills: 3, damage: 450}, {damage: 150}]]},
    {round: 6, baseHp: [73, 82], deaths: [5, 2], objectives: [{team: 1, id: 'backdoor', success: true, damage: 18}]},
    {round: 7, baseHp: [73, 82], deaths: [3, 4], objectives: [
      {team: 1, id: 'defend_tower', success: true}, {team: 0, id: 'backdoor', success: false, damage: 0},
    ]},
  ];
  const archive = [null, {heroes: [{name: '旧版名字', championId: 'Ashe', damage: 99999}]}];
  const recap = getMatchRecap([reports[2], ...reports], 1, archive, db);
  assert.equal(recap.leaders[0].name, '旧版名字');
  assert.equal(recap.leaders[0].damageShare, 75);
  assert.equal(recap.leaders[0].damage, 450);
  assert.match(recap.summary, /1 胜 0 平 2 负.*领先 9 点/);
  assert.deepEqual(recap.turningPoints.map(p => p.round), [5, 6, 7]);
  assert.match(recap.turningPoints[0].title, /旧版名字单波 3 杀/);
  assert.match(recap.turningPoints[1].title, /我方反超/);
  assert.match(recap.turningPoints[1].text, /我方绕后偷塔.*下降 18 点/);
  assert.match(recap.turningPoints[2].title, /敌方偷塔未果/);
  assert.match(recap.turningPoints[2].text, /我方选择回防/);
});

test('equal bases use score before deaths, with an explicit tie and no guessed tiebreaker for incomplete records', () => {
  const reports = Array.from({length: 7}, (_, i) => ({round: i + 1, baseHp: [100, 100], deaths: [2, 2], score: [i+1, i+1]}));
  const recap = () => getMatchRecap(reports, 1).summary;
  assert.match(recap(), /双方战平/);
  reports[0].deaths = [2, 3];
  assert.match(recap(), /累计阵亡 15 比 14，我方落败/);
  reports[6].score = [7, 8];
  assert.match(recap(), /团战积分 8 比 7，我方获胜/);
  reports[6].score = [7, 7];
  delete reports[2].deaths;
  assert.match(recap(), /记录不全/);
});

test('empty or incomplete legacy history never invents damage or a lead swing across gaps', () => {
  const empty = getMatchRecap(undefined, 0);
  assert.deepEqual(empty.waves, []);
  assert.match(empty.summary, /暂无/);
  assert.ok(empty.leaders.every(row => row.damageShare === 0));
  const recap = getMatchRecap([null, {round: 1, baseHp: [100, 100]}, {round: 5, baseHp: [85, 65]},
    {round: 7, objectives: [null], heroStats: [[null, {kills: -3, damage: 'unknown'}]]}, {round: 8}], 0);
  assert.equal(recap.waves.length, 3);
  assert.equal(recap.waves[2].ourBase, null);
  assert.equal(recap.waves[2].theirScore, null);
  assert.deepEqual(recap.turningPoints, []);
  assert.ok(recap.leaders.every(row => row.damage === 0 && row.kills === 0));
});
