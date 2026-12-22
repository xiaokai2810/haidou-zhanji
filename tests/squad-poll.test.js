import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';

async function setup(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'squad-poll-'));
  const {server} = await createApp({dataDir});
  t.after(async () => {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeIdleConnections?.();
    });
    await rm(dataDir, {recursive: true, force: true});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/squads';
  function request(path, client, body) {
    const headers = {};
    if (client) headers.Authorization = 'Bearer ' + client.token;
    if (body) headers['Content-Type'] = 'application/json';
    return fetch(base + path, {
      method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
    });
  }
  const host = await (await request('', null, {name: 'blue'})).json();
  const room = '/' + host.code;
  return {request, host, room};
}

async function assertUnchanged(response) {
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.arrayBuffer()).byteLength, 0);
}

test('conditional squad polling checks membership first and preserves legacy or malformed requests', async t => {
  const {request, host, room} = await setup(t);
  const otherRoom = await (await request('', null, {name: 'visitor'})).json();
  const current = room + '?since=' + host.revision;
  for (const visitor of [null, otherRoom]) {
    const response = await request(current, visitor);
    assert.equal(response.status, 401);
    assert.ok((await response.json()).error);
  }
  for (let i = 0; i < 3; i++) await assertUnchanged(await request(current, host));
  for (const query of ['', '?since=', '?since=x', '?since=1.0', '?since=1e0', '?since=1&since=2', '?since=0', '?since=2']) {
    const response = await request(room + query, host);
    assert.equal(response.status, 200);
    const packet = await response.json();
    assert.equal(packet.revision, host.revision);
    assert.deepEqual(packet.state, host.state);
  }
});

test('room changes invalidate old revisions and deliver distinct team views before returning to empty polls', async t => {
  const {request, host, room} = await setup(t);
  const rival = await (await request(room + '/join', null, {name: 'red', team: 1})).json();
  const poll = (client, revision) => request(room + '?since=' + revision, client);
  const joined = await (await poll(host, host.revision)).json();
  assert.equal(joined.members.length, 2);
  assert.equal(joined.state.revision, host.state.revision);
  assert.equal(joined.revision, rival.revision);
  await assertUnchanged(await poll(host, joined.revision));

  const start = await (await request(room + '/actions', host, {type: 'start'})).json();
  const picked = await (await request(room + '/actions', host, {
    type: 'auto', expectedRound: 1, expectedPhase: 'draft',
  })).json();
  assert.ok(picked.revision > start.revision);
  for (const client of [host, rival]) {
    const response = await poll(client, start.revision);
    assert.equal(response.status, 200);
    const packet = await response.json();
    assert.equal(packet.revision, picked.revision);
    assert.equal(packet.team, client.team);
    const teams = packet.state.teams;
    assert.ok(teams[client.team].heroes.every(h => h.heroOffers.length === 2));
    assert.ok(teams[1 - client.team].heroes.every(h => !h.heroOffers.length && h.championId === null));
    if (client === host) assert.ok(teams[0].heroes.every(h => h.championId));
    await assertUnchanged(await poll(client, packet.revision));
  }
});
