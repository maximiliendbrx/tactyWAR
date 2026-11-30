// Partie à deux : l'hôte joue les Bleus, l'invité les Rouges.
// Chaque joueur applique les mêmes actions ; en cas d'écart, l'état est renvoyé.
// Pendant le recrutement, les deux camps choisissent en même temps : l'invité envoie
// son armée à l'hôte, qui l'enregistre et renvoie l'état (pas de conflit possible).

import { applyAction, createGame, isValidState } from './engine.js?v=4';

export const PING_MS = 3000;
export const OFFLINE_MS = 12000;
const BYE_DELAY_MS = 400; // laisse partir le message d'adieu avant de fermer

// Ordre entre deux états : la partie, puis « terminée » (une fin de partie ne se
// défait jamais, même si l'autre joueur agissait au même instant), puis la version.
const rank = (s) => [s.game, s.winner ? 1 : 0, s.version];
const compare = (a, b) => {
  const [ra, rb] = [rank(a), rank(b)];
  const i = ra.findIndex((value, n) => value !== rb[n]);
  return i < 0 ? 0 : ra[i] - rb[i];
};
const isNewer = (a, b) => !b || compare(a, b) > 0;

export function createSession({ transport, role, playerId, saved = null, onChange, now = Date.now }) {
  const seat = role === 'host' ? 'blue' : 'red';
  const restored = saved?.state && isValidState(saved.state) ? saved.state : null;
  const data = {
    role,
    playerId,
    // Un invité sans état utilisable (ancienne version du jeu) se représente à l'hôte.
    opponentId: role === 'guest' && !restored ? null : saved?.opponentId ?? null,
    state: restored ?? (role === 'host' ? createGame() : null),
  };
  let lastSeen = 0;
  let refused = false;
  let left = false; // l'adversaire a cliqué sur « Quitter »
  let pendingDraft = null; // armée de l'invité pas encore confirmée par l'hôte
  let closed = false;

  const view = () => ({
    seat,
    role,
    state: data.state,
    paired: Boolean(data.opponentId && data.state),
    online: !left && lastSeen > 0 && now() - lastSeen < OFFLINE_MS,
    left,
    refused,
    waitingDraft: Boolean(pendingDraft),
  });
  const draftPending = () =>
    pendingDraft && data.state?.phase === 'draft' && !data.state.winner &&
    data.state.game === pendingDraft.game && !data.state.ready[seat];
  const sendDraft = () => send({ type: 'draft', to: data.opponentId, ...pendingDraft });
  const changed = () => onChange(view(), { ...data });
  const send = (message) => transport.send({ ...message, from: playerId });
  const sendState = () => send({ type: 'state', to: data.opponentId, state: data.state });
  // À rang égal (deux fins de partie simultanées), l'hôte fait foi.
  const adopt = (state) => {
    if (!isValidState(state)) return;
    if (isNewer(state, data.state) || (role === 'guest' && compare(state, data.state) === 0)) data.state = state;
  };
  const stamp = () => ({ game: data.state.game, version: data.state.version, winner: data.state.winner });
  const seen = () => {
    lastSeen = now();
    left = false;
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
      seen();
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
      seen();
      changed();
      return;
    }

    if (m.from !== data.opponentId) return;
    if (m.type === 'bye') {
      left = true;
      changed();
      return;
    }
    seen();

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
    } else if (m.type === 'draft' && role === 'host') {
      if (data.state.game === m.game && data.state.phase === 'draft' && !data.state.ready.red) {
        try {
          data.state = applyAction(data.state, { type: 'draft', units: m.units }, 'red');
        } catch { /* armée refusée : l'invité reste en recrutement */ }
      }
      sendState();
    } else if (m.type === 'ping') {
      // La réponse part dès la réception : un onglet en arrière-plan reste « connecté ».
      send({ type: 'pong', to: data.opponentId });
      if (data.state && isNewer(m, data.state)) send({ type: 'sync', to: data.opponentId });
      else if (data.state && (isNewer(data.state, m) || (role === 'host' && data.state.winner !== m.winner))) {
        sendState();
      }
    } else if (m.type === 'sync') {
      if (data.state) sendState();
    } else if (m.type === 'rematch' && role === 'host' && data.state.winner) {
      data.state = createGame(data.state.game + 1);
      sendState();
    }
    if (!draftPending()) pendingDraft = null;
    changed();
  }

  function tick() {
    if (closed) return;
    if (role === 'guest' && !data.opponentId) send({ type: 'hello' });
    else if (data.opponentId) {
      // L'invité qui recharge la page se représente à l'hôte.
      if (role === 'guest' && !lastSeen) send({ type: 'hello' });
      send({ type: 'ping', to: data.opponentId, ...stamp() });
      if (draftPending()) sendDraft(); // message perdu : on renvoie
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
      if (action.type === 'draft' && role === 'guest') {
        applyAction(data.state, action, seat); // vérifie seulement ; l'hôte enregistre
        pendingDraft = { game: data.state.game, units: action.units };
        sendDraft();
        changed();
        return;
      }
      data.state = applyAction(data.state, action, seat);
      send({ type: 'action', to: data.opponentId, action, ...stamp() });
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
    close({ bye = false } = {}) {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      if (bye && data.opponentId) {
        send({ type: 'bye', to: data.opponentId });
        setTimeout(() => transport.close(), BYE_DELAY_MS);
      } else {
        transport.close();
      }
    },
  };
}
