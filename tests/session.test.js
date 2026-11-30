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
