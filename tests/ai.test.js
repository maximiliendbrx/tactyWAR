import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HQ, UNITS,
  applyAction, buyProblem, checkArmy, createGame, isValidState, reachable, spawnCells, targets,
} from '../js/engine.js';
import { aiAction } from '../js/ai.js';
import { createSoloSession } from '../js/solo.js';

function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const unit = (id, type, owner, x, y, hp = UNITS[type].hp) =>
  ({ id, type, owner, x, y, hp, moved: false, attacked: false });
const scenario = (units, extra = {}) =>
  ({ ...createGame(), phase: 'battle', ready: { blue: true, red: true }, turn: 'red', units, ...extra });
const pick = (rand, list) => list[Math.floor(rand() * list.length)];

/** Un joueur qui agit au hasard (mais toujours de façon légale). */
function randomAction(rand, state, me) {
  if (state.phase === 'draft') return { type: 'draft', units: ['inf', 'inf', 'inf', 'recon', 'tank', 'tank'] };
  const affordable = Object.keys(UNITS).filter((t) => !buyProblem(state, me, t));
  if (affordable.length && rand() < 0.5) {
    const type = pick(rand, affordable);
    return { type: 'buy', unit: type, ...pick(rand, spawnCells(state, me, type)) };
  }
  const mine = state.units.filter((u) => u.owner === me);
  const shooters = mine.filter((u) => targets(state, u).length);
  if (shooters.length) {
    const u = pick(rand, shooters);
    return { type: 'attack', id: u.id, target: pick(rand, targets(state, u)).id };
  }
  const movers = mine.filter((u) => reachable(state, u).length);
  if (movers.length && rand() < 0.9) {
    const u = pick(rand, movers);
    return { type: 'move', id: u.id, ...pick(rand, reachable(state, u)) };
  }
  return { type: 'end' };
}

/** Joue une partie entière ; toute action illégale fait échouer le test. */
function playGame(seed, brains) {
  const rand = random(seed);
  let state = createGame(1 + (seed % 2));
  let thisTurn = 0;
  for (let step = 0; !state.winner; step += 1) {
    assert.ok(step < 6000, `partie ${seed} bloquée`);
    const me = state.phase === 'draft' ? (state.ready.blue ? 'red' : 'blue') : state.turn;
    const action = brains[me](rand, state, me);
    const next = applyAction(state, action, me);
    thisTurn = next.turn === state.turn ? thisTurn + 1 : 0;
    assert.ok(thisTurn < 60, `tour sans fin (partie ${seed})`);
    state = next;
    assert.ok(isValidState(state));
    assert.equal(new Set(state.units.map((u) => `${u.x},${u.y}`)).size, state.units.length);
  }
  return state;
}

const computer = (rand, state, me) => aiAction(state, me, rand);

test('les armées de l’ordinateur respectent le budget', () => {
  for (const r of [0, 0.4, 0.99]) {
    const { units } = aiAction(createGame(), 'red', () => r);
    assert.equal(checkArmy(units), null);
    assert.ok(units.includes('recon') && units.includes('inf'));
  }
});

test('l’ordinateur ne triche pas : les ennemis cachés ne changent rien à ses décisions', () => {
  const mine = [unit('r', 'recon', 'red', 16, 6), unit('t', 'tank', 'red', 16, 7), unit('i', 'inf', 'red', 16, 5)];
  const here = scenario([...mine, unit('h', 'tank', 'blue', 1, 1)]);
  const there = scenario([...mine, unit('h', 'inf', 'blue', 2, 10)]);
  assert.deepEqual(aiAction(here, 'red', () => 0), aiAction(there, 'red', () => 0));
});

test('l’ordinateur attaque, capture et défend son QG', () => {
  const kill = scenario([unit('t', 'tank', 'red', 10, 5), unit('b', 'inf', 'blue', 9, 5, 2), unit('c', 'inf', 'blue', 0, 0)]);
  // Il peut d’abord se mettre à couvert, mais la cible blessée est achevée.
  let state = kill;
  for (let i = 0; i < 3 && state.units.some((u) => u.id === 'b'); i += 1) {
    state = applyAction(state, aiAction(state, 'red'), 'red');
  }
  assert.ok(!state.units.some((u) => u.id === 'b'));

  const grab = scenario([unit('i', 'inf', 'red', 12, 1), unit('c', 'inf', 'blue', 0, 0)]);
  assert.deepEqual(aiAction(grab, 'red'), { type: 'move', id: 'i', x: 13, y: 1 });

  const win = scenario([unit('i', 'inf', 'red', 2, 5), unit('c', 'inf', 'blue', 17, 0)]);
  assert.deepEqual(aiAction(win, 'red'), { type: 'move', id: 'i', ...HQ.blue });

  const { x, y } = HQ.red;
  const raid = scenario([unit('t', 'tank', 'red', x - 3, y), unit('b', 'inf', 'blue', x, y)]);
  const order = aiAction(raid, 'red');
  const after = applyAction(raid, order, 'red');
  const then = aiAction(after, 'red');
  assert.equal(then.type, 'attack');
  assert.equal(then.target, 'b');
});

test('à l’approche d’une infanterie adverse, l’ordinateur bloque son QG et y reste', () => {
  const start = scenario([
    unit('t', 'tank', 'red', 15, 6), unit('r', 'recon', 'red', 14, 9), unit('b', 'inf', 'blue', 11, 6),
  ]);
  const order = aiAction(start, 'red');
  assert.deepEqual(order, { type: 'move', id: 't', ...HQ.red });
  let state = applyAction(start, order, 'red');
  state = applyAction(applyAction(state, { type: 'end' }, 'red'), { type: 'end' }, 'blue');
  const next = aiAction(state, 'red');
  assert.ok(!(next.type === 'move' && next.id === 't'), 'le gardien ne bouge plus');
});

test('l’ordinateur ne dit rien quand ce n’est pas à lui', () => {
  assert.equal(aiAction(scenario([], { turn: 'blue' }), 'red'), null);
  assert.equal(aiAction(scenario([], { winner: 'red' }), 'red'), null);
});

test('ordinateur contre ordinateur : 60 parties complètes sans action illégale', () => {
  const stats = {};
  for (let seed = 1; seed <= 60; seed += 1) {
    const end = playGame(seed, { blue: computer, red: computer });
    stats[end.winner] = (stats[end.winner] ?? 0) + 1;
    const how = end.reason.replace(/Bleus|Rouges/g, '…');
    stats[how] = (stats[how] ?? 0) + 1;
  }
  console.log(JSON.stringify(stats, null, 1));
});

test('l’ordinateur bat largement un joueur qui joue au hasard', () => {
  let won = 0;
  const games = 60;
  for (let seed = 1; seed <= games; seed += 1) {
    const side = seed % 4 < 2 ? 'red' : 'blue';
    const brains = side === 'red'
      ? { red: computer, blue: randomAction }
      : { blue: computer, red: randomAction };
    if (playGame(seed, brains).winner === side) won += 1;
  }
  console.log(`ordinateur : ${won} victoires sur ${games}`);
  assert.ok(won >= games * 0.9, `${won} / ${games}`);
});

/** Horloge manuelle pour dérouler le tour de l'ordinateur. */
function solo(saved) {
  const queue = [];
  let seen = null;
  const session = createSoloSession({
    saved,
    random: random(7),
    onChange: (view, data) => { seen = data; },
    schedule: (fn) => queue.push(fn),
    cancel: () => { queue.length = 0; },
  });
  const run = () => {
    let guard = 0;
    while (queue.length) {
      assert.ok((guard += 1) < 100, 'l’ordinateur ne rend pas la main');
      queue.shift()();
    }
  };
  return { session, queue, run, saved: () => seen };
}

test('solo : l’ordinateur recrute, joue son tour puis rend la main', () => {
  const { session, queue, run } = solo();
  assert.equal(session.view().state.ready.red, true);
  assert.equal(session.view().state.phase, 'draft');
  session.play({ type: 'draft', units: ['inf', 'recon', 'tank'] });
  assert.equal(session.view().state.phase, 'battle');
  assert.equal(queue.length, 0, 'les Bleus commencent');
  session.play({ type: 'end' });
  assert.throws(() => session.play({ type: 'end' }), /tour/);
  run();
  assert.equal(session.view().state.turn, 'blue');
  session.close();
});

test('solo : reprise d’une partie sauvegardée pendant le tour de l’ordinateur', () => {
  const first = solo();
  first.session.play({ type: 'draft', units: ['inf'] });
  first.session.play({ type: 'end' });
  const saved = first.saved();
  first.session.close();
  assert.equal(first.queue.length, 0);
  const back = solo(saved);
  assert.equal(back.session.view().state.turn, 'red');
  back.run();
  assert.equal(back.session.view().state.turn, 'blue');
  back.session.close();
});

test('solo : abandon pendant le tour de l’ordinateur, puis revanche où il commence', () => {
  const { session, run } = solo();
  session.play({ type: 'draft', units: ['inf'] });
  session.play({ type: 'end' });
  session.play({ type: 'resign' });
  run();
  assert.equal(session.view().state.winner, 'red');
  session.rematch();
  assert.equal(session.view().state.turn, 'red');
  session.play({ type: 'draft', units: ['inf'] });
  run();
  assert.equal(session.view().state.turn, 'blue');
  assert.ok(session.view().state.units.some((u) => u.owner === 'red'));
  session.close();
});
