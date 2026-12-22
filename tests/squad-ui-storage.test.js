import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import * as engine from '../src/squad-engine.js';
import * as coach from '../src/squad-coach.js';
import * as recap from '../src/squad-recap.js';
import { counterModifier } from '../src/battle-engine.js';
import * as formations from '../src/squad-formations.js';

const db = Object.fromEntries(['champions', 'items', 'augments', 'meta'].map(name => [
  name, JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url))),
]));
const uiSource = readFileSync(new URL('../src/squad-ui.js', import.meta.url), 'utf8');
const SAVE = 'haidou-squad-v2';
const HISTORY = 'haidou-squad-history-v1';

function harness() {
  const values = new Map();
  const root = {innerHTML: '', addEventListener() {}, querySelector() { return null; }};
  const context = vm.createContext({
    counterModifier, ...engine, ...coach, ...recap, ...formations, URL, URLSearchParams, crypto: webcrypto, clearInterval,
    location: {origin: 'http://localhost', hostname: 'localhost', search: ''},
    history: {replaceState() {}}, window: {scrollTo() {}},
    document: {querySelector() { return root; }, addEventListener() {}, body: {style: {}}},
    localStorage: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    },
  });
  // Exercise production functions, not a mirrored validator. Only module loading
  // and automatic network boot are replaced; rendering uses the real UI code.
  assert.match(uiSource, /\nboot\(\);\s*$/);
  const executable = uiSource.replace(/^import .*;\n/gm, '')
    .replaceAll('import.meta.env.BASE_URL', "'/'")
    .replace(/\nboot\(\);\s*$/, '') + `
globalThis.subject = {
  validSave, readArchive, render, solo, setReplay, reportText,
  setDatabase(value) { db = value; },
  currentGame() { return localGame; },
};`;
  vm.runInContext(executable, context, {filename: 'src/squad-ui.js'});
  context.subject.setDatabase(db);
  return {subject: context.subject, values, root};
}

test('corrupt archive roster entries are ignored without blocking the lobby', () => {
  const {subject, values, root} = harness();
  const originalReproduction = {id: 'broken', reports: [], team: 0, rosters: [{heroes: [null]}]};
  const otherwiseValid = {
    id: 'broken-roster', team: 0, result: {winner: 0}, reports: [{round: 1}],
    rosters: [0, 1].map(() => ({heroes: Array.from({length: 5}, () => ({championId: 'Ashe'}))})),
  };
  otherwiseValid.rosters[0].heroes[2] = null;
  values.set(HISTORY, JSON.stringify([originalReproduction, otherwiseValid]));
  assert.equal(subject.readArchive().length, 0);
  assert.doesNotThrow(() => subject.render());
  assert.match(root.innerHTML, /开始单人指挥/);
  assert.match(root.innerHTML, /完成第一局后/);
});

test('a same-version save with null teams is rejected without blocking the lobby', () => {
  const {subject, values, root} = harness();
  const state = engine.createSquad({db, seed: 'broken-save-regression'});
  const saved = {patch: db.meta.patch, id: 'broken-save', game: state};
  assert.equal(subject.validSave(saved), true, 'the fixture starts as a valid engine save');
  saved.game.teams = [null, null];
  assert.equal(subject.validSave(saved), false);
  values.set(SAVE, JSON.stringify(saved));
  assert.doesNotThrow(() => subject.render());
  assert.match(root.innerHTML, /开始单人指挥/);
  assert.doesNotMatch(root.innerHTML, /data-action="resume"/);
});

test('valid new and pre-encounter saves resume through the actual UI without losing their run identity', () => {
  for (const legacy of [false, true]) {
    const {subject, values, root} = harness();
    const state = engine.createSquad({db, seed: 'valid-storage-regression'});
    if (legacy) {
      delete state.eventSeed;
      delete state.encounter;
      for (const side of state.teams) delete side.eventChoiceId;
    }
    const saved = {patch: legacy?'26.21':db.meta.patch, id: legacy ? 'legacy-run' : 'current-run', game: state};
    values.set(SAVE, JSON.stringify(saved));
    assert.equal(subject.validSave(saved), true);
    assert.doesNotThrow(() => subject.render());
    assert.match(root.innerHTML, /data-action="resume"/);
    assert.doesNotThrow(() => subject.solo(true));
    const persisted = JSON.parse(values.get(SAVE));
    assert.equal(persisted.id, saved.id);
    assert.equal(persisted.game.phase, 'draft');
    assert.deepEqual(persisted.game.teams, state.teams);
    assert.equal(subject.currentGame().round, 1);
    assert.match(root.innerHTML, /随机英雄/);
    assert.equal(persisted.patch,db.meta.patch);
    saved.game.teams[0].heroes[0].heroOffers[0]='unavailable-champion';
    assert.equal(subject.validSave(saved), false);
  }
});

test('a full run renders every phase, archives once and can be reviewed without changing the save',()=>{
  const {subject, values, root}=harness();
  let state=engine.createSquad({db,seed:'archive-replay'});
  for(let i=0;i<45;i++){
    values.set(SAVE,JSON.stringify({id:'run',patch:db.meta.patch,game:state}));
    subject.solo(true);
    if(state.phase==='finished')break;
    if(state.phase==='plan')assert.match(root.innerHTML,/快速布阵/);
    if(state.phase==='shop')assert.match(root.innerHTML,/本波事件/);
    state=engine.autoTeam(engine.autoTeam(state,0,db),1,db);
  }
  assert.equal(state.phase,'finished');
  assert.match(root.innerHTML,/七波复盘/);
  assert.match(subject.reportText(),/第 7 波/);
  const saved=values.get(SAVE);
  subject.render();
  const archive=subject.readArchive();
  assert.equal(archive.length,1);
  const {reports,team,rosters}=archive[0];
  assert.equal(reports.length,7);
  reports[0].achievements=[{id:'unknown',source:'bad-link'}];
  reports[0].highlights=[{text:7}];
  reports[0].objectives[0].momentumDelta='invalid';
  for(const round of [0,1,7]){
    subject.setReplay(reports,team,rosters,round,'测试复盘');
    subject.render();
    assert.match(root.innerHTML,/只读回放/);
    assert.doesNotMatch(root.innerHTML,/bad-link/);
    assert.equal(values.get(SAVE),saved);
  }
});
