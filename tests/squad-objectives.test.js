import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  actSquad, autoTeam, chooseAutoObjective, createSquad, previewObjective, viewSquad, LEVELS, OBJECTIVES,
} from '../src/squad-engine.js';

const db = Object.fromEntries(['champions', 'items', 'augments'].map(name => [
  name, JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url))),
]));

// Start with a real battle report, then isolate the public post-fight state.
let battle = createSquad({db, seed:'objective-fixture'});
while (battle.phase !== 'aftermath') battle = autoTeam(battle, battle.teams[0].ready ? 1 : 0, db);
function scene(round, survivors = [[0, 1, 2], [1]]) {
  const game = structuredClone(battle);
  const level = LEVELS[round - 1];
  const [a, b] = survivors.map(side => side.length);
  Object.assign(game, {round, level});
  Object.assign(game.roundReport, {round, level, survivors, deaths: [5 - a, 5 - b],
    winner: a === b ? null : a > b ? 0 : 1, encounterResults: []});
  for (const side of game.teams) {
    Object.assign(side, {baseHp: 60, score: 7, deaths: 12, momentum: 0});
    for (const hero of side.heroes) hero.tacticId = 'balanced';
  }
  return game;
}
const choose = (game, team, objectiveId) => actSquad(game, {team, type: 'objective', objectiveId}, db);
const ready = (game, team) => actSquad(game, {team, type: 'ready'}, db);
function settle(game, blue, red) {
  return ready(ready(choose(choose(game, 0, blue), 1, red), 0), 1);
}

test('public previews match each team’s actual push, defend, siege and per-hero payouts', () => {
  for (const team of [0, 1]) {
    const game = scene(4, team ? [[1], [0, 1, 2]] : [[0, 1, 2], [1]]);
    const opponent = 1 - team;
    game.teams[team].heroes[0].tacticId = 'split';
    game.roundReport.encounterResults = [{team, effects: {siegePct: .18}}];
    const original = structuredClone(game);
    const preview = previewObjective(viewSquad(game, team), team, 'push_tower');
    assert.deepEqual(game, original, 'viewing a choice must not spend resources or roll the dice');
    assert.ok(preview.damage > preview.defendedDamage && preview.defendedDamage > 0);
    assert.equal(preview.gold, preview.damage * 25);
    assert.equal(preview.defendedGold, preview.defendedDamage * 25);
    for (const response of ['defend_tower', 'farm_wave']) {
      const defended = response === 'defend_tower';
      const pending = ready(choose(game, opponent, response), opponent);
      const viewer = viewSquad(pending, team);
      assert.equal(viewer.teams[opponent].objectiveId, null);
      assert.deepEqual(previewObjective(pending, team, 'push_tower'), preview);
      assert.deepEqual(previewObjective(viewer, team, 'push_tower'), preview);
      const settled = ready(choose(pending, team, 'push_tower'), team);
      const order = settled.roundReport.objectives[team];
      const expectedGold = defended ? preview.defendedGold : preview.gold;
      const expectedDamage = defended ? preview.defendedDamage : preview.damage;
      assert.equal(order.damage, expectedDamage);
      assert.equal(order.defended, defended);
      assert.equal(order.preventedDamage, preview.damage - expectedDamage);
      assert.equal(settled.teams[opponent].baseHp, 60 - expectedDamage);
      assert.equal(order.gold, expectedGold);
      for (const [i, hero] of settled.teams[team].heroes.entries()) {
        const before = game.teams[team].heroes[i];
        assert.equal(hero.gold - before.gold, expectedGold);
        assert.equal(hero.totalGold - before.totalGold, expectedGold);
      }
    }
  }
});

test('a protected base only pays for real damage, and camps cannot push momentum past its cap', () => {
  const game = scene(6);
  game.teams[1].baseHp = 7;
  game.teams[1].momentum = 1.95;
  const order = previewObjective(game, 0, 'push_tower');
  assert.equal(order.damage, 2);
  assert.equal(order.defendedDamage, 2);
  const result = settle(game, 'push_tower', 'take_camps');
  assert.equal(result.teams[1].baseHp, 5);
  assert.equal(result.teams[1].momentum, 2);
  assert.equal(result.roundReport.objectives[0].gold, 50);
  assert.equal(result.roundReport.objectives[1].gold, 55);
  game.teams[1].baseHp = 5;
  for (const id of ['push_tower', 'backdoor']) {
    assert.equal(previewObjective(game, 0, id).available, false);
    assert.throws(() => choose(game, 0, id), /最低保留/);
  }
});

test('a wipe prevents attacking or contesting camps, but both teams can still finish even after a double wipe', () => {
  const game = scene(6, [[], [0]]);
  for (const id of ['push_tower', 'take_camps', 'backdoor']) {
    assert.equal(previewObjective(game, 0, id).available, false);
    assert.throws(() => choose(game, 0, id), /无人存活/);
  }
  assert.equal(settle(game, 'farm_wave', 'defend_tower').roundReport.objectives[0].gold, 450);
  const doubleWipe = scene(7, [[], []]);
  for (const team of [0, 1]) {
    const allowed = OBJECTIVES.filter(o => previewObjective(doubleWipe, team, o.id).available);
    assert.deepEqual(allowed.map(o => o.id), ['defend_tower']);
    assert.equal(chooseAutoObjective(doubleWipe, team), 'defend_tower');
  }
  assert.equal(settle(doubleWipe, 'defend_tower', 'defend_tower').result.winner, null);
  // A room saved by the previous version may already have locked the impossible order.
  game.teams[0].objectiveId = 'push_tower';
  game.teams[0].ready = true;
  const recovered = ready(choose(game, 1, 'farm_wave'), 1);
  assert.equal(recovered.phase, 'report');
  const old = recovered.roundReport.objectives[0];
  assert.equal(old.success, false);
  assert.match(old.reason, /无人存活/);
  assert.equal(old.damage + old.gold, 0);
});

test('backdoor opens at wave six and defense can turn the same attempt into a failed steal', () => {
  const early = scene(5);
  assert.throws(() => choose(early, 0, 'backdoor'), /第 6 波/);
  const game = scene(6, [[0], [1]]);
  game.teams[0].heroes[0].tacticId = 'split';
  game.teams[0].momentum = -1.9;
  game.rng = 4096; // A fixed roll between normal and defended success chances.
  const preview = previewObjective(game, 0, 'backdoor');
  assert.ok(preview.defendedChance > 0 && preview.defendedChance < preview.chance);
  const success = settle(game, 'backdoor', 'farm_wave');
  const failure = settle(game, 'backdoor', 'defend_tower');
  assert.equal(success.rng, failure.rng);
  assert.equal(success.roundReport.objectives[0].chance, preview.chance);
  assert.equal(success.teams[1].baseHp, 42);
  assert.equal(success.teams[0].heroes[0].gold - game.teams[0].heroes[0].gold, 200);
  assert.equal(failure.roundReport.objectives[0].chance, preview.defendedChance);
  assert.equal(failure.roundReport.objectives[0].success, false);
  assert.equal(failure.teams[1].baseHp, 60);
  assert.equal(failure.teams[0].heroes[0].gold, game.teams[0].heroes[0].gold);
  assert.equal(failure.teams[0].momentum, -2);
});

test('the final AI protects a real lead or risks a comeback without reading pending orders or random rolls', () => {
  for (const leading of [0, 1]) {
    const game = scene(7, [[0], [1]]);
    game.teams[leading].baseHp = 74;
    for (const team of [0, 1]) {
      const expected = team === leading ? 'defend_tower' : 'backdoor';
      for (const response of ['push_tower', 'backdoor', 'defend_tower']) {
        const pending = choose(game, 1 - team, response);
        pending.rng = response === 'backdoor' ? 1 : 98765;
        assert.equal(chooseAutoObjective(pending, team), expected);
        assert.equal(chooseAutoObjective(viewSquad(pending, team), team), expected);
      }
      assert.equal(autoTeam(game, team, db).teams[team].objectiveId, expected);
    }
  }
});

test('final action changes the winner, with points and then casualties breaking ties and no unused objective rewards', () => {
  const game = scene(7, [[0], [1]]);
  for (const id of ['farm_wave', 'take_camps']) assert.throws(() => choose(game, 0, id), /决战后/);
  game.teams[0].score = 4;
  game.teams[1].score = 12;
  game.teams[1].baseHp = 5;
  game.teams[0].baseHp = 5;
  const result = settle(game, 'push_tower', 'defend_tower');
  assert.equal(result.result.winner, 0, 'base HP takes priority over a large point deficit');
  assert.equal(result.result.baseHp[1], 4);
  assert.deepEqual(result.teams.map(t => t.heroes.map(h => h.gold)), game.teams.map(t => t.heroes.map(h => h.gold)));
  assert.equal(settle(game, 'defend_tower', 'defend_tower').result.winner, 1);
  game.teams[0].score = 12;
  game.teams[0].deaths = 10;
  assert.equal(settle(game, 'defend_tower', 'defend_tower').result.winner, 0);
  game.rng = 1;
  const steal = settle(game, 'backdoor', 'defend_tower');
  assert.equal(steal.result.baseHp[1], 0);
  assert.equal(steal.roundReport.objectives[0].gold, 0);
});
