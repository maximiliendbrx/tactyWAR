// Partie à deux : l'hôte joue les Bleus, l'invité les Rouges.
// Chaque joueur applique les mêmes actions ; en cas d'écart, l'état est renvoyé.

import { applyAction, createGame, isValidState } from './engine.js';

export const PING_MS = 3000;
export const OFFLINE_MS = 12000;

const isNewer = (a, b) => !b || a.game > b.game || (a.game === b.game && a.version > b.version);

export function createSession({ transport, role, playerId, saved = null, onChange, now = Date.now }) {
  const seat = role === 'host' ? 'blue' : 'red';
  const data = {
    role,
    playerId,
    opponentId: saved?.opponentId ?? null,
    state: saved?.state && isValidState(saved.state) ? saved.state : role === 'host' ? createGame() : null,
  };
  let lastSeen = 0;
  let refused = false;
  let closed = false;

  const view = () => ({
    seat,
    role,
    state: data.state,
    paired: Boolean(data.opponentId && data.state),
    online: lastSeen > 0 && now() - lastSeen < OFFLINE_MS,
    refused,
  });
  const changed = () => onChange(view(), { ...data });
  const send = (message) => transport.send({ ...message, from: playerId });
  const sendState = () => send({ type: 'state', to: data.opponentId, state: data.state });
  const adopt = (state) => {
    if (isValidState(state) && isNewer(state, data.state)) data.state = state;
  };

  function receive(m) {
    if (closed || !m || typeof m.from !== 'string' || m.from === playerId) return;
    if (m.to && m.to !== playerId) return;

    if (role === 'host' && m.type === 'hello') {
      if (data.opponentId && data.opponentId !== m.from) {
        send({ type: 'full', to: m.from });
        return;
      }
      data.opponentId = m.from;
      lastSeen = now();
      send({ type: 'welcome', to: m.from, state: data.state });
      changed();
      return;
    }

    if (role === 'guest' && !data.opponentId) {
      if (m.type === 'welcome' && isValidState(m.state)) {
        data.opponentId = m.from;
        data.state = m.state;
        refused = false;
      } else if (m.type === 'full') {
        refused = true;
      } else {
        return;
      }
      lastSeen = now();
      changed();
      return;
    }

    if (m.from !== data.opponentId) return;
    lastSeen = now();

    if (m.type === 'welcome' || m.type === 'state') {
      adopt(m.state);
    } else if (m.type === 'action') {
      const opponentSeat = seat === 'blue' ? 'red' : 'blue';
      const inOrder = data.state && m.game === data.state.game &&
        (m.version === data.state.version + 1 || m.action?.type === 'resign');
      if (inOrder) {
        try {
          data.state = applyAction(data.state, m.action, opponentSeat);
        } catch {
          send({ type: 'sync', to: data.opponentId });
        }
      } else if (isNewer(m, data.state)) {
        send({ type: 'sync', to: data.opponentId });
      }
    } else if (m.type === 'ping') {
      if (data.state && isNewer(m, data.state)) send({ type: 'sync', to: data.opponentId });
      else if (data.state && isNewer(data.state, m)) sendState();
    } else if (m.type === 'sync') {
      if (data.state) sendState();
    } else if (m.type === 'rematch' && role === 'host' && data.state.winner) {
      data.state = createGame(data.state.game + 1);
      sendState();
    }
    changed();
  }

  function tick() {
    if (closed) return;
    if (role === 'guest' && !data.opponentId) send({ type: 'hello' });
    else if (data.opponentId) {
      // L'invité qui recharge la page se représente à l'hôte.
      if (role === 'guest' && !lastSeen) send({ type: 'hello' });
      send({ type: 'ping', to: data.opponentId, game: data.state.game, version: data.state.version });
    }
    changed();
  }

  transport.listen(receive);
  const timer = setInterval(tick, PING_MS);
  tick();

  return {
    view,
    tick,
    /** Joue une action locale. Lève une erreur si elle est interdite. */
    play(action) {
      if (!data.opponentId || !data.state) throw new Error('En attente de l’adversaire.');
      data.state = applyAction(data.state, action, seat);
      send({ type: 'action', to: data.opponentId, action, game: data.state.game, version: data.state.version });
      changed();
    },
    rematch() {
      if (!data.state?.winner || !data.opponentId) return;
      if (role === 'host') {
        data.state = createGame(data.state.game + 1);
        sendState();
        changed();
      } else {
        send({ type: 'rematch', to: data.opponentId });
      }
    },
    close() {
      closed = true;
      clearInterval(timer);
      transport.close();
    },
  };
}
