// Partie contre l'ordinateur : même interface que la session à deux, sans réseau.
// Le joueur commande les Bleus ; l'ordinateur joue les Rouges, une action à la fois.

import { applyAction, createGame, isValidState } from './engine.js?v=6';
import { aiAction } from './ai.js?v=6';

export const THINK_MS = 400;
const HUMAN = 'blue';
const COMPUTER = 'red';

export function createSoloSession({
  saved = null, onChange, delay = THINK_MS, random = Math.random, schedule = setTimeout, cancel = clearTimeout,
}) {
  let state = saved?.state && isValidState(saved.state) ? saved.state : createGame();
  let timer = null;
  let closed = false;

  const view = () => ({
    solo: true, seat: HUMAN, role: 'solo', state,
    paired: true, online: true, left: false, refused: false, waitingDraft: false,
  });
  const changed = () => onChange(view(), { solo: true, state });

  /** L'ordinateur compose son armée sans faire attendre. */
  function recruit() {
    if (state.phase === 'draft' && !state.winner && !state.ready[COMPUTER]) {
      state = applyAction(state, aiAction(state, COMPUTER, random), COMPUTER);
    }
  }

  const computerToPlay = () => !state.winner && state.phase === 'battle' && state.turn === COMPUTER;

  function step() {
    timer = null;
    if (closed || !computerToPlay()) return;
    try {
      state = applyAction(state, aiAction(state, COMPUTER, random), COMPUTER);
    } catch (error) {
      console.error(error); // ne jamais bloquer la partie
      state = applyAction(state, { type: 'end' }, COMPUTER);
    }
    changed();
    pump();
  }

  function pump() {
    if (!closed && timer === null && computerToPlay()) timer = schedule(step, delay);
  }

  recruit();
  changed();
  pump();

  return {
    view,
    tick: pump,
    /** Joue une action du joueur. Lève une erreur si elle est interdite. */
    play(action) {
      state = applyAction(state, action, HUMAN);
      changed();
      pump();
    },
    rematch() {
      if (!state.winner) return;
      state = createGame(state.game + 1);
      recruit();
      changed();
      pump();
    },
    close() {
      closed = true;
      if (timer !== null) cancel(timer);
      timer = null;
    },
  };
}
