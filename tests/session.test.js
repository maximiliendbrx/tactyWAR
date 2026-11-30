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

test('les deux joueurs se trouvent et partagent la partie', (t) => {
  const { net, join } = setup(t);
  const host = join('host', 'H');
  const guest = join('guest', 'G');
  assert.ok(host.view().paired && guest.view().paired);
  host.play({ type: 'end' });
  net.flush();
  assert.equal(guest.view().state.turn, 'red');
  guest.play({ type: 'move', id: 'r0', x: 9, y: 5 });
  net.flush();
  assert.deepEqual(host.view().state, guest.view().state);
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
  const saved = { opponentId: 'H', state: guest.view().state };
  guest.close();
  host.play({ type: 'end' });
  net.flush();
  const back = join('guest', 'G', saved);
  assert.equal(back.view().state.version, 1);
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
  assert.equal(guest.view().state.turn, 'red');
});
