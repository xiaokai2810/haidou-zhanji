import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {autoHero, createSquad} from '../src/squad-engine.js';

const db = Object.fromEntries(['champions','augments','items'].map(k => [k,
  JSON.parse(fs.readFileSync(new URL('../public/data/' + k + '.json', import.meta.url)))]));

function lostWave(team) {
  const game = createSquad({db, seed: 'regroup-' + team});
  game.phase = 'plan';
  game.round = 2;
  const rival = 1 - team;
  const tactics = [[], []], heroStats = [[], []];
  ['Ornn','Garen','Veigar','Ashe','Lulu'].forEach((id,i) => {
    game.teams[team].heroes[i].championId = id;
    heroStats[team].push({damage: 30, targetId: 'frontline'});
  });
  ['Sion','Darius','Janna','Caitlyn','Jinx'].forEach((id,i) => {
    game.teams[rival].heroes[i].championId = id;
    heroStats[rival].push({damage: [40, 90, 100, 850, 310][i]});
  });
  tactics[rival] = ['engage','engage','peel','kite','kite'];
  game.history = [{round: 1, winner: rival, heroStats, tactics}];
  return game;
}

function orders(game, team) {
  return game.teams[team].heroes.map((_,i) => {
    const h = autoHero(game, team, i, db).teams[team].heroes[i];
    return [h.tacticId, h.targetId];
  });
}

test('after a loss either side can regroup on the last public damage leader without reading sealed orders', () => {
  for (const team of [0, 1]) {
    const game = lostWave(team);
    const expected = orders(game, team);
    assert.ok(expected.every(([,id]) => id === 3));
    assert.equal(expected[1][0], 'dive');
    assert.equal(expected[2][0], 'burst');
    for (const h of game.teams[1-team].heroes) {
      h.tacticId = 'control';
      h.targetId = 1;
    }
    assert.deepEqual(orders(game, team), expected);
    game.history[0].tactics[1-team][1] = 'control';
    assert.ok(orders(game, team).every(([,id]) => id === 'frontline'));
  }
});

test('a failed coordinated dive is followed by a shift to the frontline rather than another identical order', () => {
  const game = lostWave(0);
  const report = structuredClone(game.history[0]);
  report.round = 2;
  for (const h of report.heroStats[0]) h.targetId = 3;
  game.history.push(report);
  game.round = 3;
  assert.ok(orders(game, 0).every(([,id]) => id === 'frontline'));
  report.heroStats[1][1].damage = 910;
  assert.ok(orders(game, 0).every(([,id]) => id === 1));
});
