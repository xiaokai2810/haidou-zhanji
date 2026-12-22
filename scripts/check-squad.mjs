// node scripts/check-squad.mjs http://127.0.0.1:4186/api/squads
// Creates one new room and plays it to completion. No existing session needed.
import assert from 'node:assert/strict';
import { previewObjective } from '../src/squad-engine.js';

const levels = [3, 5, 7, 11, 15, 18, 18];
let step = '参数检查';
let requests = 0;

async function check() {
  const url = new URL(process.argv[2]);
  assert.ok(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password);
  assert.ok(/\/api\/squads\/?$/.test(url.pathname) && !url.search && !url.hash);
  const base = url.href.replace(/\/$/, '');
  async function api(path, client, body) {
    const headers = {};
    if (client) headers.Authorization = 'Bearer ' + client.token;
    if (body) headers['Content-Type'] = 'application/json';
    requests++;
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw Object.assign(new Error(), {status: res.status});
    const packet = await res.json();
    if (client) assert.equal(packet.seat, client.seat);
    else assert.match(packet.token, /^[0-9a-f]{64}$/);
    for (const field of ['rng', 'eventSeed', 'encounterSettlement']) {
      assert.ok(!Object.hasOwn(packet.state, field));
    }
    return packet;
  }

  step = '创建房间并分配十个席位';
  const host = await api('', null, {name: '验收 1'});
  assert.match(host.code, /^[A-Z2-9]{7}$/);
  const room = '/' + host.code;
  const clients = [host];
  for (let i = 1; i < 10; i++) {
    clients.push(await api(room + '/join', null, {name: '验收 ' + (i + 1), team: i % 2}));
  }
  assert.equal(new Set(clients.map(c => c.seat)).size, 10);
  const captains = clients.slice(0, 2);
  const view = client => api(room, client);
  let {state, members} = await api(room + '/actions', host, {type: 'start'});
  assert.equal(members.length, 10);
  assert.ok(members.every(m => m.heroIndices.length === 1));
  for (const team of [0, 1]) {
    assert.deepEqual(members.filter(m => m.team === team).flatMap(m => m.heroIndices).sort(), [0, 1, 2, 3, 4]);
  }
  const send = (client, type, fields) => api(room + '/actions', client, {
    type, expectedRound: state.round, expectedPhase: state.phase, ...fields,
  });
  step = '房主托管与原席位接手';
  assert.equal((await send(host, 'away')).away, true);
  const [nextHost, nextBlueCaptain] = await Promise.all(clients.slice(1, 3).map(view));
  assert.ok(nextHost.host && nextBlueCaptain.captain);
  const back = await send(host, 'return');
  assert.ok(!back.away && back.host && back.captain);
  assert.deepEqual(back.ownedHeroes, members.find(m => m.id === host.seat).heroIndices);

  async function advance(phase, round, auto = false) {
    step = '第 ' + round + ' 波 ' + phase;
    assert.equal(state.phase, phase);
    assert.equal(state.round, round);
    assert.equal(state.level, levels[round - 1]);
    if (auto) await Promise.all(clients.map(c => send(c, 'auto')));
    const packets = await Promise.all(clients.map(c => send(c, 'ready')));
    // HTTP completion order is not necessarily the order of server commits.
    const changed = packets.filter(p => p.state.phase !== phase);
    assert.equal(changed.length, 1);
    state = changed[0].state;
  }

  async function sealedChoices(type, field, ids) {
    await Promise.all(captains.map((c, team) => send(c, type, {
      [type === 'event-choice' ? 'choiceId' : field]: ids[team],
    })));
    const allies = await Promise.all(clients.slice(2, 4).map(view));
    for (const [team, packet] of allies.entries()) {
      assert.equal(packet.team, team);
      assert.equal(packet.state.teams[team][field], ids[team]);
      assert.equal(packet.state.teams[1 - team][field], null);
      if (type === 'event-choice') {
        assert.ok(packet.state.teams[1 - team].heroes.every(h => h.tacticId === null && h.targetId === null));
      } else assert.deepEqual(packet.state.roundReport.objectives, []);
    }
  }

  await advance('draft', 1, true);
  for (let round = 1; round <= levels.length; round++) {
    if ([1, 2, 4, 6].includes(round)) await advance('augment', round, true);
    // Reserve the opening balance so at least one paid choice is exercised.
    await advance('shop', round, round > 1);
    step = '第 ' + round + ' 波事件与指令保密';
    await Promise.all(clients.map(c => send(c, 'auto')));
    const plans = await Promise.all(captains.map(view));
    const event = state.encounter;
    assert.equal(event.choices.length, 3);
    const choices = plans.map(({state: own, captain}, team) => {
      assert.ok(captain);
      assert.deepEqual(own.encounter, event);
      const heroes = own.teams[team].heroes;
      const available = event.choices.filter(c => heroes.every(h => h.gold >= c.costPerHero));
      const active = available.filter(c => c.id !== event.defaultChoiceId);
      return active[team] || available[0];
    });
    if (round === 1) assert.ok(choices[0].costPerHero > 0);
    await sealedChoices('event-choice', 'eventChoiceId', choices.map(c => c.id));
    await advance('plan', round);
    step = '第 ' + round + ' 波团战结算与战后指令';
    const report = state.roundReport;
    assert.ok(report.narrative.opening && report.highlights.length);
    assert.deepEqual(report.encounterResults.map(r => r.choiceId), choices.map(c => c.id));
    for (const result of report.encounterResults) {
      const team = result.team;
      const before = plans[team].state.teams[team].heroes;
      assert.equal(result.costPerHero, choices[team].costPerHero);
      state.teams[team].heroes.forEach((h, i) => {
        assert.equal(h.gold, before[i].gold - result.costPerHero + (result.effects.goldPerHero || 0) + report.gold[team][i]);
      });
    }
    const orders = [0, 1].map(team => {
      const preferences = round < 6 ? ['push_tower', 'defend_tower'] : ['backdoor', 'push_tower', 'defend_tower'];
      return preferences.find(id => previewObjective(state, team, id).available);
    });
    await sealedChoices('objective', 'objectiveId', orders);
    const hp = state.teams.map(t => t.baseHp);
    await advance('aftermath', round);
    const actions = state.roundReport.objectives;
    assert.deepEqual(actions.map(o => o.id), orders);
    for (const action of actions) {
      const target = 1 - action.team;
      assert.equal(state.teams[target].baseHp, hp[target] - action.damage);
    }
    await advance('report', round);
  }

  step = '终局七波战史与十席位结果一致性';
  assert.equal(state.phase, 'finished');
  assert.deepEqual(state.history.map(r => r.level), levels);
  assert.equal(new Set(state.history.map(r => r.encounter.id)).size, levels.length);
  const {baseHp, score, deaths, winner} = state.result;
  const margin = baseHp[0] - baseHp[1] || score[0] - score[1] || deaths[1] - deaths[0];
  assert.equal(winner, margin === 0 ? null : margin > 0 ? 0 : 1);
  for (const packet of await Promise.all(clients.map(view))) {
    assert.equal(packet.status, 'finished');
    assert.deepEqual(packet.state.result, state.result);
    assert.deepEqual(packet.state.history, state.history);
  }
  console.log('验收通过，10 席位、7 波、7 个不同事件，托管接手、选择保密、战后行动和终局一致性均已验证。请求数 ' + requests);
}

try {
  await check();
} catch (error) {
  // Assertion details and fetch exceptions can contain private request data.
  if (!requests) console.error('用法：node scripts/check-squad.mjs <以 /api/squads 结尾的 HTTP 或 HTTPS 地址>');
  else console.error('验收失败，' + step + (Number.isInteger(error.status) ? '，HTTP ' + error.status : ''));
  process.exitCode = 1;
}
