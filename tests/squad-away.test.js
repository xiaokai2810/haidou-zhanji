import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createSquadRoom, joinSquadRoom, actSquadRoom, squadPacket } from '../server/squad-rooms.js';
import { previewObjective } from '../src/squad-engine.js';

const db = Object.fromEntries(['champions', 'items', 'augments'].map(name => [
  name, JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url))),
]));

function setup(...teams) {
  const identity = () => randomBytes(32).toString('hex');
  let room = createSquadRoom('TESTMAY', 'Blue', identity(), db, 1);
  for (const team of teams) room = joinSquadRoom(room, {team}, identity(), room.updatedAt + 1);
  const read = seat => squadPacket(room, String(seat));
  function send(seat, type, extra = {}) {
    const body = {type, expectedRound:room.game.round, expectedPhase:room.game.phase, ...extra};
    room = actSquadRoom(room, String(seat), body, db, room.updatedAt + 1);
    return read(seat);
  }
  return {read, send};
}

test('delegation transfers host and captain, requires the current phase and can only affect the caller', () => {
  const {read, send} = setup(0, 1);
  const initial = read(0);
  assert.throws(() => send(0, 'away', {expectedRound:2}), /阶段/);
  assert.throws(() => send(0, 'away', {expectedPhase:'plan'}), /阶段/);
  assert.deepEqual(read(0), initial);
  const delegated = send(0, 'away', {seat:'1', team:1});
  assert.equal(delegated.away, true);
  assert.equal(delegated.host, false);
  assert.equal(delegated.captain, false);
  assert.deepEqual(delegated.members.map(m => m.away), [true, false, false]);
  assert.ok(read(1).host && read(1).captain && read(2).captain);
  assert.throws(() => send(0, 'start'), /托管/);
  assert.throws(() => send(0, 'claim', {heroIndex:4}), /托管/);
  assert.throws(() => send(0, 'away'), /已处于托管/);
  assert.deepEqual(read(0), delegated, 'viewing the seat is read-only');
  send(1, 'start');
  assert.throws(() => send(0, 'auto'), /托管/);
  assert.throws(() => send(0, 'ready'), /托管/);
  const resumed = send(0, 'return');
  assert.ok(resumed.host && resumed.captain && !resumed.away);
  assert.deepEqual(resumed.ownedHeroes, initial.ownedHeroes);
  assert.equal(read(1).captain, false);
  assert.throws(() => send(0, 'return'), /已在指挥/);
});

test('a mixed team retains manual picks and locked choices, then hands an unlocked seat back', () => {
  const {read, send} = setup(0, 1);
  const start = send(0, 'start');
  const championId = start.state.teams[0].heroes[0].heroOffers[1];
  send(0, 'pick-hero', {heroIndex:0,championId});
  send(1, 'auto');
  send(1, 'ready');
  const delegated = send(0, 'away');
  assert.ok(delegated.state.teams[0].ready);
  assert.ok(delegated.state.teams[0].heroes.every(h => h.championId));
  assert.equal(delegated.state.teams[0].heroes[0].championId, championId);
  const locked = send(0, 'return');
  assert.ok(locked.members[0].ready && !locked.away);
  assert.throws(() => send(0, 'unready'), /锁定/);
  send(2, 'auto');
  send(2, 'ready');
  const augment = read(0);
  assert.equal(augment.state.phase,'augment');
  assert.ok(augment.members.every(m => !m.ready));
  const augmentId = augment.state.teams[0].heroes[0].augmentOffers[2];
  const picked = send(0, 'pick-augment', {heroIndex:0,augmentId}).state.teams[0].heroes[0].augmentIds;
  send(0, 'away');
  send(1, 'auto');
  send(1, 'ready');
  send(2, 'auto');
  send(2, 'ready');
  assert.deepEqual(read(0).state.teams[0].heroes[0].augmentIds,picked);
  assert.equal(read(0).state.phase,'shop');
  assert.ok(read(1).captain);
  send(0, 'return');
  send(0, 'buy', {heroIndex:0, itemId:'1028'});
  send(0, 'away');
  send(1, 'ready');
  assert.deepEqual(read(0).state.teams[0].heroes[0].itemIds, ['1028']);
  send(2, 'ready');
  assert.equal(read(1).state.phase,'plan');
  send(0,'return');
  send(0,'plan',{heroIndex:0,tacticId:'sustain',targetId:3});
  send(0,'away');
  send(1,'ready');
  send(2,'ready');
  assert.equal(read(1).state.phase,'aftermath');
  assert.equal(read(1).state.roundReport.tactics[0][0],'sustain');
  send(1,'objective',{objectiveId:'defend_tower'});
  assert.throws(() => send(0,'objective',{objectiveId:'farm_wave'}), /托管/);
  send(1,'ready');
  send(2,'objective',{objectiveId:'farm_wave'});
  assert.equal(send(2,'ready').state.phase, 'report');
  const resumed = send(0,'return');
  assert.ok(!resumed.away && !resumed.members[0].ready);
});

test('both sides away pause, then one human plays a full match against a delegated opponent', () => {
  const {read, send} = setup(1);
  send(0,'start');
  send(1,'away');
  const paused = send(0,'away');
  assert.ok(paused.members.every(m => m.away));
  assert.ok(!paused.host && !paused.captain);
  assert.equal(paused.state.phase,'draft');
  assert.deepEqual(read(0),paused);
  let p = send(0,'return');
  assert.ok(!p.away && p.state.teams[1].ready);
  for (let step=0; p.status !== 'finished' && step<40; step++) {
    assert.ok(p.state.teams[1].ready && !p.state.teams[0].ready);
    if (['draft','augment','shop','plan'].includes(p.state.phase)) send(0,'auto');
    if (p.state.phase === 'aftermath') {
      const id = read(1).state.teams[1].objectiveId;
      assert.ok(previewObjective(p.state,1,id).available);
      assert.equal(p.state.teams[1].objectiveId,null);
      send(0,'objective',{objectiveId:'defend_tower'});
    }
    p = send(0,'ready');
  }
  assert.equal(p.status, 'finished');
  assert.equal(p.state.history.length,7);
  assert.deepEqual(p.state.result,read(1).state.result);
  assert.throws(() => send(1,'return'), /已结束/);
});

test('all-away rule also pauses against built-in AI; an already chosen objective is retained', () => {
  const {read, send} = setup();
  send(0,'start',{fillAi:true});
  const snapshot = read(0).state;
  send(0,'away');
  assert.deepEqual(read(0).state,snapshot);
  send(0,'return');
  for (const phase of ['draft','augment','shop','plan']) {
    assert.equal(read(0).state.phase,phase);
    send(0,'auto');
    send(0,'ready');
  }
  send(0,'objective',{objectiveId:'defend_tower'});
  const paused = send(0,'away');
  assert.equal(paused.state.phase,'aftermath');
  assert.equal(paused.state.teams[0].objectiveId,'defend_tower');
  send(0,'return');
  const next = send(0,'ready');
  assert.equal(next.state.phase,'report');
  assert.equal(next.state.roundReport.objectives[0].id,'defend_tower');
});

test('formations set real tactics for owned heroes only and still allow a manual override',()=>{
  const {read,send}=setup(0,1);
  send(0,'start');
  assert.throws(()=>send(0,'formation',{formationId:'hunt'}),/阵型/);
  for(const phase of ['draft','augment','shop']){
    assert.equal(read(0).state.phase,phase);
    for(const i of [0,1,2]){send(i,'auto');send(i,'ready');}
  }
  const before=read(1),mate=before.ownedHeroes[0];
  const host=read(0),heroIndex=host.ownedHeroes[0];
  assert.throws(()=>send(0,'formation',{formationId:'unsupported'}),/阵型/);
  for(const formationId of ['hunt','guard','siege']){
    const result=send(0,'formation',{formationId,heroIndices:[mate],team:1});
    const side=result.state.teams[0];
    assert.deepEqual(side.heroes[mate],before.state.teams[0].heroes[mate]);
    assert.ok(side.heroes[heroIndex].tacticId!=='balanced');
    if(formationId==='siege')assert.equal(side.heroes.filter(h=>h.tacticId==='split').length,1);
    assert.ok(read(2).state.teams[0].heroes.every(h=>h.tacticId===null));
  }
  send(0,'plan',{heroIndex,tacticId:'steel',targetId:2});
  for(const i of [0,1,2])send(i,'ready');
  const report=read(2).state.roundReport;
  assert.equal(report.tactics[0][heroIndex],'steel');
  assert.equal(report.tactics[0][mate],'balanced');
});
