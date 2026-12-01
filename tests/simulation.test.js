// Des centaines de parties complètes jouées au hasard à travers deux sessions,
// avec des messages perdus, pour vérifier que les deux joueurs voient la même chose.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HQ, MAP, MAX_FIELD, OBJECTIVES, TERRAIN, UNITS,
  buyProblem, distance, isValidState, ownerOf, reachable, spawnCells, targets, visibleCells, visibleUnits,
} from '../js/engine.js';
import { createSession } from '../js/session.js';

const GAMES = 300;
const LOSS = 0.08; // part des messages perdus

/** Générateur reproductible. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulatedRoom(rand) {
  const peers = [];
  const queue = [];
  return {
    loss: 0,
    transport() {
      const peer = { handler: null };
      peers.push(peer);
      const room = this;
      return {
        listen: (h) => { peer.handler = h; },
        send: (m) => {
          for (const p of peers) {
            if (p !== peer && rand() >= room.loss) queue.push([p, JSON.parse(JSON.stringify(m))]);
          }
        },
        close: () => { peer.handler = null; },
      };
    },
    flush() {
      let guard = 0;
      while (queue.length) {
        assert.ok((guard += 1) < 500, 'les joueurs s’échangent des messages sans fin');
        const [p, m] = queue.shift();
        p.handler?.(m);
      }
    },
  };
}

const pick = (rand, list) => list[Math.floor(rand() * list.length)];

function randomArmy(rand) {
  const army = ['inf'];
  let left = 90;
  while (army.length < 8) {
    const options = Object.keys(UNITS).filter((t) => UNITS[t].cost <= left);
    if (!options.length || rand() < 0.1) break;
    const type = pick(rand, options);
    army.push(type);
    left -= UNITS[type].cost;
  }
  return army;
}

/** Une décision plausible : acheter, attaquer, avancer vers un but, ou finir le tour. */
function decide(rand, state, seat) {
  const affordable = Object.keys(UNITS).filter((t) => !buyProblem(state, seat, t));
  if (affordable.length && rand() < 0.5) {
    const type = pick(rand, affordable);
    return { type: 'buy', unit: type, ...pick(rand, spawnCells(state, seat, type)) };
  }
  const mine = state.units.filter((u) => u.owner === seat);
  const shooters = mine.filter((u) => targets(state, u).length);
  if (shooters.length && rand() < 0.9) {
    const u = pick(rand, shooters);
    return { type: 'attack', id: u.id, target: pick(rand, targets(state, u)).id };
  }
  const movers = mine.filter((u) => reachable(state, u).length);
  if (movers.length && rand() < 0.93) {
    const u = pick(rand, movers);
    const enemies = visibleUnits(state, seat).filter((e) => e.owner !== seat);
    const free = OBJECTIVES.filter((o) => ownerOf(state, o.x, o.y) !== seat);
    const enemyHq = HQ[seat === 'blue' ? 'red' : 'blue'];
    const goals = u.type === 'inf' ? [...free, enemyHq] : [...enemies, enemyHq];
    const goal = goals.sort((a, b) => distance(u, a) - distance(u, b))[0];
    const cells = reachable(state, u);
    const to = rand() < 0.7
      ? cells.sort((a, b) => distance(a, goal) - distance(b, goal))[0]
      : pick(rand, cells);
    return { type: 'move', id: u.id, x: to.x, y: to.y };
  }
  return { type: 'end' };
}

function checkRules(state) {
  assert.ok(isValidState(state), 'état invalide');
  const places = new Set(state.units.map((u) => `${u.x},${u.y}`));
  assert.equal(places.size, state.units.length, 'deux unités sur la même case');
  assert.equal(new Set(state.units.map((u) => u.id)).size, state.units.length, 'identifiants en double');
  for (const u of state.units) {
    assert.ok(Number.isFinite(TERRAIN[MAP[u.y][u.x]][UNITS[u.type].mobility]), `${u.type} sur un terrain interdit`);
  }
  for (const p of ['blue', 'red']) {
    const seen = visibleCells(state, p);
    const known = visibleUnits(state, p);
    // Brouillard : jamais de cible cachée, jamais de renfort hors de vue.
    for (const u of known) assert.ok(u.owner === p || state.winner || seen.has(`${u.x},${u.y}`));
    for (const u of state.units.filter((v) => v.owner === p)) {
      assert.ok(targets(state, u).every((t) => known.includes(t)), 'cible invisible');
    }
    for (const type of Object.keys(UNITS)) {
      assert.ok(spawnCells(state, p, type).every((c) => seen.has(`${c.x},${c.y}`)), 'renfort hors de vue');
    }
    assert.ok(state.credits[p] >= 0);
    assert.ok(state.units.filter((u) => u.owner === p).length <= MAX_FIELD);
  }
}

test(`${GAMES} parties complètes à deux joueurs avec pertes de messages`, () => {
  const stats = { wins: {}, buys: 0, captures: 0, ambushes: 0, actions: 0 };
  for (let seed = 1; seed <= GAMES; seed += 1) {
    const rand = random(seed);
    const net = simulatedRoom(rand);
    const make = (role, playerId) =>
      createSession({ transport: net.transport(), role, playerId, onChange() {} });
    const players = [make('host', 'H'), make('guest', 'G')];
    players[1].tick();
    net.flush();
    net.loss = LOSS;
    const armies = [randomArmy(rand), randomArmy(rand)];

    for (let step = 0; ; step += 1) {
      assert.ok(step < 8000, `partie ${seed} bloquée`);
      const [a, b] = players.map((p) => p.view().state);
      if (a.winner && b.winner) break;
      let acted = false;
      for (const [i, player] of players.entries()) {
        const { state, seat, waitingDraft } = player.view();
        if (state.winner) continue;
        let action = null;
        if (state.phase === 'draft' && !state.ready[seat] && !waitingDraft) {
          action = { type: 'draft', units: armies[i] };
        } else if (state.phase === 'battle' && state.turn === seat) {
          action = decide(rand, state, seat);
        }
        if (!action) continue;
        player.play(action); // une action choisie sur son propre écran doit toujours passer
        if (action.type === 'buy') stats.buys += 1;
        stats.actions += 1;
        acted = true;
        const after = player.view().state;
        if (action.type === 'move' && after.log.at(-1).text.startsWith('Embuscade')) stats.ambushes += 1;
        checkRules(after);
        net.flush();
      }
      // Personne ne peut agir, ou de temps en temps : les pings rattrapent les pertes.
      if (!acted || rand() < 0.05) {
        players.forEach((p) => p.tick());
        net.flush();
      }
    }

    net.loss = 0;
    for (let i = 0; i < 3; i += 1) {
      players.forEach((p) => p.tick());
      net.flush();
    }
    const [host, guest] = players.map((p) => p.view().state);
    assert.deepEqual(host, guest, `partie ${seed} désynchronisée`);
    stats.captures += Object.keys(host.owners).length;
    const how = host.reason.replace(/Bleus|Rouges/g, '…');
    stats.wins[how] = (stats.wins[how] ?? 0) + 1;
    players.forEach((p) => p.close());
  }
  console.log(JSON.stringify(stats, null, 1));
  assert.ok(stats.buys > 0 && stats.captures > 0 && stats.ambushes > 0);
});
