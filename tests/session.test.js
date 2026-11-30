import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../js/session.js';

/** Salle simulée : les messages sont livrés dans l'ordre, à la demande. */
function room() {
  const peers = [];
  const queue = [];
  let drop = false;
  return {
    transport() {
      const peer = { handler: null };
      peers.push(peer);
      return {
        listen: (h) => { peer.handler = h; },
        send: (m) => {
          if (!drop) for (const p of peers) if (p !== peer) queue.push([p, structuredClone(m)]);
        },
        close: () => { peer.handler = null; },
      };
    },
    flush() {
      while (queue.length) {
        const [p, m] = queue.shift();
        p.handler?.(m);
      }
    },
    losing(fn) { drop = true; fn(); drop = false; },
  };
}

function setup(t) {
  const net = room();
  const sessions = [];
  const join = (role, playerId, saved) => {
    const s = createSession({ transport: net.transport(), role, playerId, saved, onChange() {} });
    sessions.push(s);
    net.flush();
    return s;
  };
  t.after(() => sessions.forEach((s) => s.close()));
  return { net, join };
}

const ARMY = ['inf', 'tank', 'recon'];

/** Les deux joueurs valident leur armée en même temps. */
function draftBoth(net, host, guest) {
  guest.play({ type: 'draft', units: ARMY });
  host.play({ type: 'draft', units: ['inf', 'arty'] });
  net.flush();
}

test('les deux joueurs se trouvent, recrutent en même temps et partagent la partie', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  assert.ok(host.view().paired && guest.view().paired);
  draftBoth(net, host, guest);
  assert.equal(host.view().state.phase, 'battle');
  assert.deepEqual(host.view().state, guest.view().state);
  assert.ok(!guest.view().waitingDraft);
  host.play({ type: 'end' });
  net.flush();
  assert.equal(guest.view().state.turn, 'red');
  const tank = guest.view().state.units.find((u) => u.owner === 'red' && u.type === 'tank');
  guest.play({ type: 'move', id: tank.id, x: tank.x - 1, y: tank.y });
  net.flush();
  assert.deepEqual(host.view().state, guest.view().state);
});

test('l’armée de l’invité est renvoyée si le message se perd', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  net.losing(() => guest.play({ type: 'draft', units: ARMY }));
  assert.ok(guest.view().waitingDraft);
  assert.equal(host.view().state.ready.red, false);
  guest.tick();
  net.flush();
  assert.equal(host.view().state.ready.red, true);
  assert.ok(!guest.view().waitingDraft);
  assert.throws(() => guest.play({ type: 'draft', units: ['tank', 'tank', 'tank', 'tank', 'tank'] }));
});

test('un troisième joueur est refusé', (t) => {
  const { join } = setup(t);
  join('host', 'H');
  join('guest', 'G');
  const intruder = join('guest', 'X');
  assert.ok(intruder.view().refused);
  assert.equal(intruder.view().state, null);
});

test('un message perdu est rattrapé au ping suivant', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  draftBoth(net, host, guest);
  net.losing(() => host.play({ type: 'end' }));
  assert.equal(guest.view().state.turn, 'blue');
  guest.tick();
  net.flush();
  assert.deepEqual(guest.view().state, host.view().state);
});

test('l’invité reprend sa place après un rechargement', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  draftBoth(net, host, guest);
  const saved = { opponentId: 'H', state: guest.view().state };
  guest.close();
  host.play({ type: 'end' });
  net.flush();
  const back = join('guest', 'G', saved);
  assert.equal(back.view().state.version, 3);
  assert.ok(back.view().online);
});

test('quitter prévient l’adversaire, et l’on peut revenir à sa place', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  draftBoth(net, host, guest);
  const saved = { opponentId: 'H', state: guest.view().state };
  guest.close({ bye: true });
  net.flush();
  assert.ok(host.view().left);
  assert.ok(!host.view().online);
  host.play({ type: 'end' });
  net.flush();
  const back = join('guest', 'G', saved);
  assert.ok(!host.view().left && host.view().online);
  assert.deepEqual(back.view().state, host.view().state);
});

test('l’hôte reprend la partie après être parti', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  draftBoth(net, host, guest);
  const saved = { opponentId: 'G', state: host.view().state };
  host.close({ bye: true });
  net.flush();
  assert.ok(guest.view().left);
  const back = join('host', 'H', saved);
  assert.ok(back.view().paired && back.view().online);
  back.play({ type: 'end' });
  net.flush();
  assert.deepEqual(back.view().state, guest.view().state);
});

test('une sauvegarde d’une ancienne version ne bloque pas l’invité', (t) => {
  const { join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G', { opponentId: 'H', state: { game: 1, version: 4 } });
  guest.tick();
  assert.ok(guest.view().paired);
  assert.deepEqual(guest.view().state, host.view().state);
});

test('répondre à un ping suffit à rester connecté (onglet en arrière-plan)', (t) => {
  const net = room();
  let clock = 1000;
  const make = (role, playerId) => createSession({
    transport: net.transport(), role, playerId, onChange() {}, now: () => clock,
  });
  const host = make('host', 'H');
  const guest = make('guest', 'G');
  t.after(() => { host.close(); guest.close(); });
  guest.tick();
  net.flush();
  clock += 60000; // l'onglet invité ne fait plus tourner ses minuteries
  assert.ok(!host.view().online);
  host.tick();
  net.flush();
  assert.ok(host.view().online);
});

test('captures et renforts sont identiques chez les deux joueurs', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  guest.play({ type: 'draft', units: ['inf'] });
  host.play({ type: 'draft', units: ['inf'] });
  net.flush();
  const walk = (session, x, y) => {
    const { seat, state } = session.view();
    session.play({ type: 'move', id: state.units.find((u) => u.owner === seat).id, x, y });
    net.flush();
  };
  const pass = (session) => { session.play({ type: 'end' }); net.flush(); };
  walk(host, 2, 3); pass(host); pass(guest);
  walk(host, 4, 2); // dépôt des Bleus
  assert.equal(guest.view().state.owners['4,2'], 'blue');
  pass(host); pass(guest);
  assert.equal(guest.view().state.credits.blue, 5);
  pass(host); pass(guest);
  host.play({ type: 'buy', unit: 'inf', x: 1, y: 5 });
  net.flush();
  assert.equal(guest.view().state.credits.blue, 0);
  assert.equal(guest.view().state.units.filter((u) => u.owner === 'blue').length, 2);
  assert.deepEqual(host.view().state, guest.view().state);
  assert.throws(() => guest.play({ type: 'buy', unit: 'inf', x: 16, y: 6 }), /tour/);
});

for (const [name, resignLost] of [['l’abandon', true], ['l’action', false]]) {
  test(`abandon et action simultanés, ${name} perdu(e) : la partie finit des deux côtés`, (t) => {
    const { net, join } = setup(t);
    const host = join('host', 'H');
    const guest = join('guest', 'G');
    draftBoth(net, host, guest);
    const resign = () => guest.play({ type: 'resign' });
    const act = () => {
      const tank = host.view().state.units.find((u) => u.owner === 'blue' && u.type === 'inf');
      host.play({ type: 'move', id: tank.id, x: tank.x + 1, y: tank.y });
      host.play({ type: 'end' });
    };
    if (resignLost) { net.losing(resign); act(); } else { net.losing(act); resign(); }
    for (let i = 0; i < 4; i += 1) { net.flush(); host.tick(); guest.tick(); }
    net.flush();
    assert.equal(host.view().state.winner, 'blue');
    assert.deepEqual(host.view().state, guest.view().state);
  });
}

test('deux abandons simultanés : l’hôte fait foi', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  draftBoth(net, host, guest);
  net.losing(() => { host.play({ type: 'resign' }); guest.play({ type: 'resign' }); });
  for (let i = 0; i < 4; i += 1) { host.tick(); guest.tick(); net.flush(); }
  assert.deepEqual(host.view().state, guest.view().state);
});

test('abandon puis revanche demandée par l’invité', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  guest.play({ type: 'resign' });
  net.flush();
  assert.equal(host.view().state.winner, 'blue');
  guest.rematch();
  net.flush();
  assert.equal(guest.view().state.game, 2);
  assert.equal(guest.view().state.winner, null);
  assert.equal(guest.view().state.phase, 'draft', 'chaque revanche commence par un recrutement');
  assert.equal(guest.view().state.turn, 'red');
});
