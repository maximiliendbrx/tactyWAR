import {
  BUDGET, HEIGHT, HQ, MAP, MAX_HP, MAX_UNITS, PLAYER_NAMES, TERRAIN, TURN_LIMIT, UNITS, WIDTH,
  armyCost, canAct, checkArmy, deploy, forecast, other, reachable, targets, unitAt, unitById,
} from './engine.js?v=2';
import { createSession } from './session.js?v=2';
import { isOnlineConfigured, openTransport } from './net.js?v=2';
import { TERRAIN_ART, UNIT_ART } from './art.js?v=2';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'tactywar-session';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

let session = null;
let view = null;
let room = null;
let selectedId = null;
let targetId = null;
let inspected = null; // case consultée {x, y}
let resignArmed = false;
let connecting = false;
let picks = []; // armée en cours de recrutement (types d'unités)
let picksGame = null;
const SUGGESTED = ['inf', 'inf', 'tank', 'tank', 'recon'];

const inDraft = () => view?.state?.phase === 'draft';
const draftLocked = () => !inDraft() || view.state.ready[view.seat] || view.waitingDraft || !view.paired;

/** Unités visibles : pendant le recrutement, seulement les siennes (ou l'aperçu). */
function shownUnits() {
  const { state, seat } = view;
  if (!state) return [];
  if (state.phase === 'battle') return state.units;
  if (state.ready[seat]) return state.units.filter((u) => u.owner === seat);
  return checkArmy(picks) ? [] : deploy(seat, picks).map((u) => ({ ...u, ghost: true }));
}

// sessionStorage : propre à chaque onglet, conservé quand on recharge la page.
const storage = {
  read() {
    try {
      return JSON.parse(sessionStorage.getItem(STORAGE_KEY));
    } catch {
      return null;
    }
  },
  write(value) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch { /* la partie continue sans reprise possible */ }
  },
  clear() {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch { /* rien à effacer */ }
  },
};

function randomString(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

const normalizeCode = (text) =>
  [...text.toUpperCase()].filter((c) => CODE_ALPHABET.includes(c)).join('').slice(0, CODE_LENGTH);

const inviteLink = () => {
  const url = new URL(location.href);
  url.search = `?salle=${room}`;
  url.hash = '';
  return url.toString();
};

async function enter(code, role, saved = null) {
  if (connecting) return;
  connecting = true;
  $('lobby-error').textContent = 'Connexion…';
  try {
    const transport = await openTransport(code);
    room = code;
    const playerId = saved?.playerId ?? randomString(16);
    history.replaceState(null, '', `?salle=${code}`);
    $('lobby').hidden = true;
    $('game').hidden = false;
    $('lobby-error').textContent = '';
    session = createSession({
      transport, role, playerId, saved,
      onChange(next, data) {
        view = next;
        storage.write({ room: code, ...data });
        render();
      },
    });
    view = session.view();
    render();
  } catch (error) {
    $('lobby-error').textContent = `${error.message} Réessayez dans un instant.`;
  } finally {
    connecting = false;
  }
}

function leave() {
  session?.close();
  session = view = room = null;
  selectedId = targetId = inspected = null;
  delete $('info').dataset.signature;
  delete $('draft').dataset.signature;
  picks = [];
  picksGame = null;
  $('game-error').textContent = '';
  storage.clear();
  history.replaceState(null, '', location.pathname);
  $('game').hidden = true;
  $('lobby').hidden = false;
}

function play(action) {
  try {
    session.play(action);
    $('game-error').textContent = '';
  } catch (error) {
    $('game-error').textContent = error.message;
  }
}

function onCell(x, y) {
  const { state, seat } = view;
  if (!state) return;
  inspected = { x, y };
  if (state.phase !== 'battle') {
    selectedId = targetId = null;
    render();
    return;
  }
  const myTurn = view.paired && !state.winner && state.turn === seat;
  const unit = unitAt(state, x, y);
  const selected = selectedId && unitById(state, selectedId);

  if (myTurn && selected?.owner === seat && unit && unit.owner !== seat &&
      targets(state, selected).some((t) => t.id === unit.id)) {
    if (targetId === unit.id) {
      targetId = null;
      play({ type: 'attack', id: selected.id, target: unit.id });
    } else {
      targetId = unit.id;
    }
  } else if (myTurn && selected?.owner === seat && !unit &&
      reachable(state, selected).some((c) => c.x === x && c.y === y)) {
    targetId = null;
    play({ type: 'move', id: selected.id, x, y });
  } else {
    selectedId = unit && unit.id !== selectedId ? unit.id : null;
    targetId = null;
  }
  render();
}

function buildBoard(flipped) {
  const board = $('board');
  if (board.dataset.flipped === String(flipped)) return;
  board.dataset.flipped = String(flipped);
  board.replaceChildren();
  for (let row = 0; row < HEIGHT; row += 1) {
    for (let col = 0; col < WIDTH; col += 1) {
      // Chaque joueur voit son camp à gauche.
      const x = flipped ? WIDTH - 1 - col : col;
      const y = flipped ? HEIGHT - 1 - row : row;
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.dataset.x = x;
      cell.dataset.y = y;
      cell.addEventListener('click', () => onCell(x, y));
      board.append(cell);
    }
  }
}

function renderBoard() {
  const { state, seat } = view;
  buildBoard(seat === 'red');
  const units = shownUnits();
  const selected = state && selectedId ? unitById(state, selectedId) : null;
  const myUnit = selected && selected.owner === seat && state.turn === seat && view.paired &&
    !state.winner && state.phase === 'battle';
  const moves = new Set(myUnit ? reachable(state, selected).map((c) => `${c.x},${c.y}`) : []);
  const foes = new Set(myUnit ? targets(state, selected).map((u) => u.id) : []);

  for (const cell of $('board').children) {
    const x = Number(cell.dataset.x);
    const y = Number(cell.dataset.y);
    const tile = MAP[y][x];
    const unit = units.find((u) => u.x === x && u.y === y);
    const hqOwner = tile === 'H' ? (x === HQ.blue.x && y === HQ.blue.y ? 'blue' : 'red') : null;

    cell.className = `cell t-${tile === '.' ? 'plain' : tile}`;
    if (hqOwner) cell.classList.add(`hq-${hqOwner}`);
    if (moves.has(`${x},${y}`)) cell.classList.add('can-move');
    if (unit && foes.has(unit.id)) cell.classList.add('can-hit');
    if (unit && unit.id === selectedId) cell.classList.add('selected');
    if (unit && unit.id === targetId) cell.classList.add('targeted');

    cell.innerHTML = `<span class="ground">${TERRAIN_ART[tile]}</span>`;
    let label = `${TERRAIN[tile].name}${hqOwner ? ` des ${PLAYER_NAMES[hqOwner]}` : ''}, colonne ${x + 1}, ligne ${y + 1}`;
    if (unit) {
      const token = document.createElement('span');
      token.className = `unit ${unit.owner}`;
      if (state.phase === 'battle' && unit.owner === state.turn && !canAct(state, unit)) token.classList.add('spent');
      if (unit.ghost) token.classList.add('ghost');
      // Le camp ennemi regarde vers la gauche de l'écran.
      if (unit.owner !== seat) token.classList.add('mirrored');
      token.innerHTML = UNIT_ART[unit.type];
      const hp = document.createElement('b');
      hp.textContent = unit.hp;
      token.append(hp);
      cell.append(token);
      label = `${UNITS[unit.type].name}, camp des ${PLAYER_NAMES[unit.owner]}, ${unit.hp} points de vie. ${label}`;
    }
    if (moves.has(`${x},${y}`)) label += '. Déplacement possible';
    if (unit && foes.has(unit.id)) label += '. Attaque possible';
    cell.setAttribute('aria-label', label);
    cell.title = unit ? `${UNITS[unit.type].name} — ${unit.hp}/${MAX_HP}` : TERRAIN[tile].name;
  }
}

function line(parent, tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  parent.append(el);
  return el;
}

function renderInfo() {
  const { state, seat } = view;
  const panel = $('info');
  panel.replaceChildren();
  if (!state) {
    line(panel, 'p', 'La carte s’affichera dès que l’hôte aura répondu.', 'muted');
    return;
  }
  const selected = selectedId ? unitById(state, selectedId) : null;
  const target = targetId ? unitById(state, targetId) : null;

  if (selected) {
    const spec = UNITS[selected.type];
    line(panel, 'h3', `${spec.name} · ${PLAYER_NAMES[selected.owner]}`);
    const range = spec.minRange === spec.maxRange ? spec.maxRange : `${spec.minRange}–${spec.maxRange}`;
    line(panel, 'p', `PV ${selected.hp}/${MAX_HP} · Mouvement ${spec.move} · Portée ${range}`, 'stats');
    line(panel, 'p', spec.note, 'muted');
  }
  const spot = selected ?? inspected;
  if (spot) {
    const tile = TERRAIN[MAP[spot.y][spot.x]];
    const heal = MAP[spot.y][spot.x] === 'c' ? ' · soigne 2 PV par tour' : '';
    line(panel, 'p', `Terrain : ${tile.name} · protection ${tile.defense * 10} %${heal}`, 'stats');
  }
  if (selected && target) {
    const { dealt, taken } = forecast(selected, target);
    const box = line(panel, 'div', '', 'forecast');
    line(box, 'p', `${UNITS[target.type].name} : −${dealt} PV${dealt >= target.hp ? ' (détruit)' : ''}`);
    line(box, 'p', taken ? `Riposte : −${taken} PV${taken >= selected.hp ? ' (vous perdez l’unité)' : ''}` : 'Aucune riposte');
    const button = line(box, 'button', 'Attaquer', 'primary');
    button.type = 'button';
    button.addEventListener('click', () => onCell(target.x, target.y));
  } else if (selected && selected.owner === seat && state.turn === seat && !state.winner) {
    const hasTarget = targets(state, selected).length > 0;
    const canMove = reachable(state, selected).length > 0;
    line(panel, 'p', hasTarget ? 'Touchez un ennemi encadré en rouge pour voir le résultat.'
      : canMove ? 'Touchez une case surlignée pour vous déplacer.'
        : 'Cette unité a terminé son tour.', 'muted');
  } else if (!selected && state.phase === 'draft') {
    line(panel, 'p', 'Vos troupes se placent automatiquement dans les deux colonnes près de votre QG : '
      + 'unités de contact devant, artillerie derrière. L’armée adverse reste cachée jusqu’à la bataille.', 'muted');
  } else if (!selected) {
    line(panel, 'p', 'Touchez une unité pour voir ses capacités.', 'muted');
  }
}

function renderDraft() {
  const panel = $('draft');
  panel.hidden = !inDraft() || !view.paired;
  $('game').classList.toggle('drafting', !panel.hidden && !view.state.winner);
  if (panel.hidden) return;
  const { state, seat } = view;
  if (picksGame !== state.game) {
    picksGame = state.game;
    picks = [];
  }
  const locked = draftLocked();
  const spent = armyCost(picks);
  const signature = JSON.stringify([picks, locked, state.ready, seat]);
  if (panel.dataset.signature === signature) return;
  panel.dataset.signature = signature;

  const budget = $('draft-budget');
  budget.textContent = `${BUDGET - spent} points restants · ${picks.length} / ${MAX_UNITS} unités`;
  budget.classList.toggle('over', spent > BUDGET);

  const list = $('draft-list');
  list.replaceChildren();
  for (const [type, spec] of Object.entries(UNITS)) {
    const count = picks.filter((t) => t === type).length;
    const item = document.createElement('li');
    const icon = line(item, 'span', '', `pick-icon ${seat}`);
    icon.innerHTML = UNIT_ART[type];
    const name = line(item, 'span', spec.name, 'pick-name');
    const range = spec.minRange === spec.maxRange ? spec.maxRange : `${spec.minRange}–${spec.maxRange}`;
    line(name, 'small', `${spec.cost} pts · mouv. ${spec.move} · portée ${range}`);
    const minus = line(item, 'button', '−');
    minus.type = 'button';
    minus.setAttribute('aria-label', `Retirer ${spec.name}`);
    minus.disabled = locked || count === 0;
    minus.addEventListener('click', () => {
      picks.splice(picks.lastIndexOf(type), 1);
      render();
    });
    const counter = line(item, 'span', String(count), 'pick-count');
    counter.setAttribute('aria-label', `${count} ${spec.name}`);
    const plus = line(item, 'button', '+');
    plus.type = 'button';
    plus.setAttribute('aria-label', `Ajouter ${spec.name}`);
    plus.disabled = locked || picks.length >= MAX_UNITS || spent + spec.cost > BUDGET;
    plus.addEventListener('click', () => {
      picks.push(type);
      render();
    });
    list.append(item);
  }

  $('draft-suggest').disabled = locked;
  $('draft-clear').disabled = locked || picks.length === 0;
  $('draft-confirm').hidden = locked;
  $('draft-confirm').disabled = Boolean(checkArmy(picks));
  const theirs = state.ready[other(seat)] ? 'Votre adversaire est prêt.' : 'Votre adversaire recrute…';
  const noInfantry = picks.length && !picks.includes('inf') ? ' Sans infanterie, vous ne pourrez pas prendre le QG.' : '';
  $('draft-state').textContent = locked ? `Armée validée. ${theirs}` : `${theirs}${noInfantry}`;
}

function renderStatus() {
  const { state, seat, paired, online, refused, role } = view;
  const status = $('status');
  let text;
  if (refused) text = 'Cette salle est déjà complète.';
  else if (!paired) text = role === 'host' ? 'En attente de votre adversaire…' : 'Recherche de la partie…';
  else if (state.winner === 'draw') text = 'Égalité';
  else if (!state.winner && state.phase === 'draft') text = draftLocked() ? 'En attente de l’adversaire…' : 'Recrutez votre armée';
  else if (state.winner) text = state.winner === seat ? 'Victoire !' : 'Défaite';
  else text = state.turn === seat ? 'À vous de jouer' : 'Tour de l’adversaire';
  if (status.textContent !== text) status.textContent = text; // évite les annonces répétées
  const myTurn = paired && !state.winner && state.phase === 'battle' && state.turn === seat;
  status.className = myTurn || (paired && !state.winner && !draftLocked()) ? 'mine' : '';

  $('side').textContent = `Vous commandez les ${PLAYER_NAMES[seat]}`;
  $('side').className = `side ${seat}`;
  $('turn').textContent = !state ? '' : state.phase === 'draft' ? 'Recrutement'
    : `Tour ${Math.min(state.turnNumber, TURN_LIMIT)} / ${TURN_LIMIT}`;
  $('presence').textContent = !paired ? '' : online ? '● Adversaire connecté' : '○ Adversaire injoignable';
  $('presence').className = online ? 'online' : 'offline';
  $('invite').hidden = paired || refused || role !== 'host';
  $('room-code').textContent = room;
  $('invite-link').value = inviteLink();

  $('end-turn').hidden = state?.phase === 'draft' && !state.winner;
  $('end-turn').disabled = !myTurn;
  $('resign').hidden = !paired || Boolean(state?.winner);
  $('resign').textContent = resignArmed ? 'Confirmer l’abandon' : 'Abandonner';
  $('rematch').hidden = !state?.winner;

  const log = $('log');
  log.replaceChildren();
  for (const entry of [...(state?.log ?? [])].reverse()) line(log, 'li', entry);
}

function render() {
  if (!view) return;
  if (view.state && selectedId && !unitById(view.state, selectedId)) selectedId = targetId = null;
  if (targetId && (!view.state || view.state.turn !== view.seat || !unitById(view.state, targetId))) targetId = null;
  renderBoard();
  renderStatus();
  renderDraft();
  // Ne reconstruit le panneau que s'il change, pour ne pas voler les clics pendant les pings.
  const signature = JSON.stringify([view.state?.game, view.state?.version, view.state?.phase, selectedId, targetId, inspected]);
  if ($('info').dataset.signature !== signature) {
    $('info').dataset.signature = signature;
    renderInfo();
  }
}

$('create').addEventListener('click', () => enter(randomString(CODE_LENGTH), 'host'));
$('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = normalizeCode($('code').value);
  if (code.length !== CODE_LENGTH) {
    $('lobby-error').textContent = `Un code de salle compte ${CODE_LENGTH} caractères.`;
    return;
  }
  enter(code, 'guest');
});
$('end-turn').addEventListener('click', () => {
  selectedId = targetId = null;
  play({ type: 'end' });
  render();
});
$('resign').addEventListener('click', () => {
  if (resignArmed) {
    resignArmed = false;
    play({ type: 'resign' });
  } else {
    resignArmed = true;
    setTimeout(() => { resignArmed = false; render(); }, 4000);
  }
  render();
});
$('rematch').addEventListener('click', () => session.rematch());
$('draft-suggest').addEventListener('click', () => {
  picks = [...SUGGESTED];
  render();
});
$('draft-clear').addEventListener('click', () => {
  picks = [];
  render();
});
$('draft-confirm').addEventListener('click', () => {
  play({ type: 'draft', units: [...picks] });
  render();
});
$('leave').addEventListener('click', leave);
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteLink());
    $('copy').textContent = 'Lien copié';
  } catch {
    $('invite-link').select();
    $('copy').textContent = 'Copiez le lien sélectionné';
  }
});

$('local-notice').hidden = isOnlineConfigured();

// Reprise après rechargement, ou arrivée par un lien d'invitation.
const saved = storage.read();
const invited = normalizeCode(new URLSearchParams(location.search).get('salle') ?? '');
if (saved?.room && (!invited || invited === saved.room)) enter(saved.room, saved.role, saved);
else if (invited.length === CODE_LENGTH) enter(invited, 'guest');
