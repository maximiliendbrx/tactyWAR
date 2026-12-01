import {
  BUDGET, HEIGHT, HQ, MAP, MAX_FIELD, MAX_UNITS, PLAYER_NAMES, TERRAIN, TURN_LIMIT, UNITS, WIDTH,
  armyCost, buyProblem, canAct, checkArmy, deploy, forecast, income, logFor, other, ownerOf, reachable,
  spawnCells, targets, unitById, visibleCells, visibleUnits,
} from './engine.js?v=6';
import { createSession } from './session.js?v=6';
import { createSoloSession } from './solo.js?v=6';
import { isOnlineConfigured, openTransport } from './net.js?v=6';
import { TERRAIN_ART, UNIT_ART } from './art.js?v=6';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'tactywar-rooms';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const SOLO = 'SOLO'; // fiche de la partie contre l'ordinateur (jamais un code de salle)
const SUGGESTED = ['inf', 'inf', 'inf', 'recon', 'tank', 'tank'];
const TERRAIN_NOTES = {
  f: 'ralentit les véhicules',
  m: 'réservée à l’infanterie, qui y avance lentement',
  w: 'infranchissable',
  c: 'soigne 2 PV par tour',
};

let session = null;
let view = null;
let room = null;
let selectedId = null;
let targetId = null;
let buyType = null; // renfort en attente d'une case d'arrivée
let inspected = null; // case consultée {x, y}
let resignArmed = false;
let connecting = false;
let picks = []; // armée en cours de recrutement (types d'unités)
let picksGame = null;

const inDraft = () => view?.state?.phase === 'draft';
const draftLocked = () =>
  !inDraft() || Boolean(view.state.winner) || view.state.ready[view.seat] || view.waitingDraft || !view.paired;
const isMyTurn = () => Boolean(view?.paired && view.state.phase === 'battle' &&
  !view.state.winner && view.state.turn === view.seat);
const rangeText = (spec) =>
  (spec.minRange === spec.maxRange ? `${spec.maxRange}` : `${spec.minRange}–${spec.maxRange}`);

/**
 * Unités affichées : au combat, les siennes et les ennemis repérés ;
 * pendant le recrutement, seulement les siennes (ou l'aperçu).
 */
function shownUnits() {
  const { state, seat } = view;
  if (!state) return [];
  if (state.phase === 'battle') return visibleUnits(state, seat);
  if (state.ready[seat]) return state.units.filter((u) => u.owner === seat);
  return checkArmy(picks) ? [] : deploy(seat, picks).map((u) => ({ ...u, ghost: true }));
}

/** Cases observées, ou null quand tout est visible (recrutement, fin de partie). */
function sight() {
  const { state, seat } = view;
  return state && state.phase === 'battle' && !state.winner ? visibleCells(state, seat) : null;
}

/** Camp qui tient un objectif, tel que le joueur peut le savoir. */
function knownHolder(state, x, y, seen) {
  const holder = ownerOf(state, x, y);
  return holder === view.seat || !seen || seen.has(`${x},${y}`) ? holder : null;
}

// sessionStorage : propre à chaque onglet, conservé quand on recharge la page.
// On garde une fiche par salle pour pouvoir y revenir après « Quitter ».
const storage = {
  read() {
    try {
      const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
      if (value?.rooms) return value;
    } catch { /* données illisibles : on repart de zéro */ }
    return { active: null, rooms: {} };
  },
  write(change) {
    const value = this.read();
    change(value);
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch { /* la partie continue sans reprise possible */ }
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

function lobbyMessage(text, isError = false) {
  $('lobby-error').textContent = text;
  $('lobby-error').className = isError ? 'error' : 'muted';
}

function showGame(code, search) {
  room = code;
  history.replaceState(null, '', search);
  $('lobby').hidden = true;
  $('game').hidden = false;
  lobbyMessage('');
}

/** Affiche chaque changement de la partie et la mémorise pour pouvoir la reprendre. */
const follow = (code) => (next, data) => {
  view = next;
  storage.write((value) => {
    value.active = code;
    value.rooms[code] = data;
  });
  render();
};

function busy(value) {
  connecting = value;
  $('create').disabled = $('join').disabled = $('solo').disabled = value;
}

async function enter(code, requestedRole) {
  if (connecting) return;
  busy(true);
  lobbyMessage('Connexion au serveur…');
  try {
    const transport = await openTransport(code);
    const saved = storage.read().rooms[code] ?? null;
    showGame(code, `?salle=${code}`);
    session = createSession({
      transport,
      role: saved?.role ?? requestedRole,
      playerId: saved?.playerId ?? randomString(16),
      saved,
      onChange: follow(code),
    });
    view = session.view();
    render();
  } catch (error) {
    console.error(error);
    lobbyMessage('Connexion impossible au serveur de jeu. Vérifiez votre réseau et réessayez.', true);
  } finally {
    busy(false);
  }
}

/** Partie contre l'ordinateur : sans réseau, reprise là où on l'avait laissée. */
function enterSolo({ resumeFinished = false } = {}) {
  if (connecting) return;
  const saved = storage.read().rooms[SOLO] ?? null;
  showGame(SOLO, '?mode=ordi');
  session = createSoloSession({
    saved: saved?.state?.winner && !resumeFinished ? null : saved,
    onChange: follow(SOLO),
  });
  view = session.view();
  render();
}

function leave() {
  session?.close({ bye: true });
  session = view = room = null;
  selectedId = targetId = buyType = inspected = null;
  for (const id of ['board', 'info', 'draft', 'shop', 'log']) delete $(id).dataset.signature;
  picks = [];
  picksGame = null;
  $('game-error').textContent = '';
  storage.write((value) => { value.active = null; });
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

  if (buyType) {
    const type = buyType;
    buyType = null;
    if (spawnCells(state, seat, type).some((c) => c.x === x && c.y === y)) {
      selectedId = targetId = null;
      play({ type: 'buy', unit: type, x, y });
      render();
      return;
    }
  }

  const myTurn = isMyTurn();
  const unit = shownUnits().find((u) => u.x === x && u.y === y);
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
  delete board.dataset.signature;
  board.style.setProperty('--cols', WIDTH);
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

/** Vrai si le contenu d'une zone doit être reconstruit. */
function changedSince(element, ...parts) {
  const signature = JSON.stringify(parts);
  if (element.dataset.signature === signature) return false;
  element.dataset.signature = signature;
  return true;
}

function renderBoard() {
  const { state, seat } = view;
  buildBoard(seat === 'red');
  const board = $('board');
  if (!changedSince(board, state?.game, state?.version, state?.phase, view.paired, view.waitingDraft,
    selectedId, targetId, buyType, picks)) return;

  const units = shownUnits();
  const seen = sight();
  const selected = state && selectedId ? unitById(state, selectedId) : null;
  const myUnit = selected && selected.owner === seat && isMyTurn();
  const moves = new Set(myUnit && !buyType ? reachable(state, selected).map((c) => `${c.x},${c.y}`) : []);
  const foes = new Set(myUnit && !buyType ? targets(state, selected).map((u) => u.id) : []);
  const spawns = new Set(buyType ? spawnCells(state, seat, buyType).map((c) => `${c.x},${c.y}`) : []);

  for (const cell of board.children) {
    const x = Number(cell.dataset.x);
    const y = Number(cell.dataset.y);
    const tile = MAP[y][x];
    const key = `${x},${y}`;
    const unit = units.find((u) => u.x === x && u.y === y);
    const hqOwner = tile === 'H' ? (x === HQ.blue.x && y === HQ.blue.y ? 'blue' : 'red') : null;
    const isObjective = Boolean(TERRAIN[tile].income);
    const holder = state && isObjective ? knownHolder(state, x, y, seen) : null;
    const hidden = Boolean(seen) && !seen.has(key);

    cell.className = `cell t-${tile === '.' ? 'plain' : tile}`;
    if (hidden) cell.classList.add('fog');
    if (hqOwner) cell.classList.add(`hq-${hqOwner}`);
    if (isObjective) cell.classList.add('objective', holder ? `held-${holder}` : 'neutral');
    if (moves.has(key)) cell.classList.add('can-move');
    if (spawns.has(key)) cell.classList.add('can-spawn');
    if (unit && foes.has(unit.id)) cell.classList.add('can-hit');
    if (unit && unit.id === selectedId) cell.classList.add('selected');
    if (unit && unit.id === targetId) cell.classList.add('targeted');

    cell.innerHTML = `<span class="ground">${TERRAIN_ART[tile]}</span>`;
    let name = TERRAIN[tile].name;
    if (hqOwner) name += ` des ${PLAYER_NAMES[hqOwner]}`;
    if (isObjective) name += holder ? ` tenu par les ${PLAYER_NAMES[holder]}` : hidden ? '' : ' neutre';
    if (hidden) name += ' (hors de vue)';
    let label = `${name}, colonne ${x + 1}, ligne ${y + 1}`;
    if (unit) {
      const token = document.createElement('span');
      token.className = `unit ${unit.owner}`;
      // Grisée : une de vos unités qui ne peut plus rien faire pendant votre tour.
      if (isMyTurn() && unit.owner === seat && !canAct(state, unit)) token.classList.add('spent');
      if (unit.ghost) token.classList.add('ghost');
      // Le camp ennemi regarde vers la gauche de l'écran.
      if (unit.owner !== seat) token.classList.add('mirrored');
      token.innerHTML = UNIT_ART[unit.type];
      const spec = UNITS[unit.type];
      line(token, 'i', spec.attack);
      line(token, 'b', unit.hp, unit.hp < spec.hp ? 'hurt' : '');
      cell.append(token);
      label = `${spec.name}, camp des ${PLAYER_NAMES[unit.owner]}, ${unit.hp} points de vie, `
        + `attaque ${spec.attack}. ${label}`;
    }
    if (moves.has(key)) label += '. Déplacement possible';
    if (spawns.has(key)) label += '. Renfort possible ici';
    if (unit && foes.has(unit.id)) label += '. Attaque possible';
    cell.setAttribute('aria-label', label);
    cell.title = unit
      ? `${UNITS[unit.type].name} — PV ${unit.hp}/${UNITS[unit.type].hp}, attaque ${UNITS[unit.type].attack} (${name})`
      : name;
  }
}

function line(parent, tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  parent.append(el);
  return el;
}

function terrainText(state, { x, y }) {
  const tile = TERRAIN[MAP[y][x]];
  const seen = sight();
  const hidden = Boolean(seen) && !seen.has(`${x},${y}`);
  const parts = [`Terrain : ${tile.name}`];
  if (TERRAIN_NOTES[MAP[y][x]]) parts.push(TERRAIN_NOTES[MAP[y][x]]);
  if (tile.income) {
    const holder = knownHolder(state, x, y, seen);
    parts.push(`+${tile.income} crédits par tour`);
    if (tile.spawnRadius) parts.push('les renforts peuvent y arriver');
    if (holder) parts.push(`tenu par les ${PLAYER_NAMES[holder]}`);
    else if (!hidden) parts.push('neutre : amenez-y une infanterie');
  }
  if (hidden) parts.push('hors de vue : des ennemis peuvent s’y cacher');
  return parts.join(' · ');
}

function renderInfo() {
  const { state, seat } = view;
  const panel = $('info');
  if (!changedSince(panel, state?.game, state?.version, state?.phase, selectedId, targetId, inspected)) return;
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
    line(panel, 'p', `PV ${selected.hp}/${spec.hp} · Attaque ${spec.attack}`, 'power');
    line(panel, 'p', `Mouvement ${spec.move} · Portée ${rangeText(spec)} · Vue ${spec.vision}`, 'stats');
    line(panel, 'p', spec.note, 'muted');
  }
  const spot = selected ?? inspected;
  if (spot) line(panel, 'p', terrainText(state, spot), 'stats');

  if (selected && target) {
    const { dealt, taken } = forecast(selected, target);
    const box = line(panel, 'div', '', 'forecast');
    line(box, 'p', `${UNITS[target.type].name} : ${target.hp} PV − ${dealt} = ${target.hp - dealt}`
      + `${dealt >= target.hp ? ' (détruit)' : ''}`, 'power');
    line(box, 'p', taken ? `Riposte : vos ${selected.hp} PV − ${taken} = ${selected.hp - taken}`
      + `${taken >= selected.hp ? ' (unité perdue)' : ''}` : 'Aucune riposte');
    const button = line(box, 'button', 'Attaquer', 'primary');
    button.type = 'button';
    button.addEventListener('click', () => onCell(target.x, target.y));
  } else if (selected && selected.owner === seat && isMyTurn()) {
    const hasTarget = targets(state, selected).length > 0;
    const canMove = reachable(state, selected).length > 0;
    line(panel, 'p', hasTarget ? 'Touchez un ennemi encadré en rouge pour voir le résultat.'
      : canMove ? 'Touchez une case surlignée pour vous déplacer.'
        : 'Cette unité a terminé son tour.', 'muted');
  } else if (!selected && state.phase === 'draft') {
    line(panel, 'p', 'Vos troupes se placent automatiquement dans les deux colonnes près de votre QG : '
      + 'unités de contact devant, artillerie derrière. Au combat, vous ne verrez les ennemis '
      + 'que près de vos troupes : emmenez des éclaireurs.', 'muted');
  } else if (!selected) {
    line(panel, 'p', 'Touchez une unité ou une case pour voir ses capacités.', 'muted');
  }
}

/** Ligne commune au recrutement et aux renforts : icône, nom, caractéristiques. */
function unitRow(type, seat, unitLabel) {
  const spec = UNITS[type];
  const item = document.createElement('li');
  const icon = line(item, 'span', '', `pick-icon ${seat}`);
  icon.innerHTML = UNIT_ART[type];
  const name = line(item, 'span', spec.name, 'pick-name');
  line(name, 'small', `PV ${spec.hp} · Attaque ${spec.attack}`, 'power');
  line(name, 'small', `${spec.cost} ${unitLabel} · mouv. ${spec.move} · portée ${rangeText(spec)} · vue ${spec.vision}`);
  return item;
}

function actionButton(parent, text, label, disabled, onClick) {
  const button = line(parent, 'button', text);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.disabled = disabled;
  button.addEventListener('click', onClick);
  return button;
}

function renderDraft() {
  const panel = $('draft');
  panel.hidden = !inDraft() || !view.paired || Boolean(view.state.winner);
  $('game').classList.toggle('drafting', !panel.hidden);
  if (panel.hidden) return;
  const { state, seat } = view;
  if (picksGame !== state.game) {
    picksGame = state.game;
    picks = [];
  }
  const locked = draftLocked();
  const spent = armyCost(picks);
  if (!changedSince(panel, picks, locked, state.ready, seat)) return;

  const budget = $('draft-budget');
  budget.textContent = `${BUDGET - spent} points restants · ${picks.length} / ${MAX_UNITS} unités`;

  const list = $('draft-list');
  list.replaceChildren();
  for (const [type, spec] of Object.entries(UNITS)) {
    const count = picks.filter((t) => t === type).length;
    const item = unitRow(type, seat, 'pts');
    actionButton(item, '−', `Retirer ${spec.name}`, locked || count === 0, () => {
      picks.splice(picks.lastIndexOf(type), 1);
      render();
    });
    const counter = line(item, 'span', String(count), 'pick-count');
    counter.setAttribute('aria-label', `${count} ${spec.name}`);
    actionButton(item, '+', `Ajouter ${spec.name}`,
      locked || picks.length >= MAX_UNITS || spent + spec.cost > BUDGET, () => {
        picks.push(type);
        render();
      });
    list.append(item);
  }

  $('draft-suggest').disabled = locked;
  $('draft-clear').disabled = locked || picks.length === 0;
  $('draft-confirm').hidden = locked;
  $('draft-confirm').disabled = Boolean(checkArmy(picks));
  const theirs = view.solo ? 'L’ordinateur est prêt.'
    : state.ready[other(seat)] ? 'Votre adversaire est prêt.' : 'Votre adversaire recrute…';
  const noInfantry = picks.length && !picks.includes('inf')
    ? ' Sans infanterie, vous ne pourrez prendre ni les objectifs ni le QG.' : '';
  const noScout = picks.length && !picks.includes('recon')
    ? ' Sans éclaireur, vous verrez l’ennemi très tard.' : '';
  $('draft-state').textContent = locked ? `Armée validée. ${theirs}` : `${theirs}${noInfantry}${noScout}`;
}

function renderShop() {
  const panel = $('shop');
  const { state, seat } = view;
  panel.hidden = !view.paired || state.phase !== 'battle' || Boolean(state.winner);
  if (panel.hidden) return;
  if (!changedSince(panel, state.game, state.version, seat, buyType)) return;

  const credits = state.credits[seat];
  const gain = income(state, seat);
  const fielded = state.units.filter((u) => u.owner === seat).length;
  $('shop-credits').textContent = `${credits} crédits · +${gain} par tour · ${fielded} / ${MAX_FIELD} unités`;

  const list = $('shop-list');
  list.replaceChildren();
  for (const [type, spec] of Object.entries(UNITS)) {
    const item = unitRow(type, seat, 'crédits');
    const chosen = buyType === type;
    const problem = buyProblem(state, seat, type);
    const button = actionButton(item, chosen ? 'Annuler' : 'Acheter',
      `${chosen ? 'Annuler l’achat' : 'Acheter'} : ${spec.name}`, Boolean(problem), () => {
        buyType = chosen ? null : type;
        selectedId = targetId = null;
        render();
      });
    if (problem) button.title = problem;
    list.append(item);
  }

  let hint;
  if (state.turn !== seat) hint = 'Vous pourrez acheter pendant votre tour.';
  else if (buyType) hint = 'Touchez une case en vert pour y faire arriver le renfort.';
  else if (!gain && credits < UNITS.inf.cost) {
    hint = 'Amenez une infanterie sur un dépôt ou une base avancée pour gagner des crédits.';
  } else hint = 'Les renforts arrivent près de votre QG ou d’une base avancée tenue, et agissent au tour suivant.';
  $('shop-hint').textContent = hint;
}

function renderStatus() {
  const { state, seat, paired, online, left, refused, role } = view;
  const status = $('status');
  let text;
  if (refused) text = 'Cette salle est déjà complète.';
  else if (!paired) text = role === 'host' ? 'En attente de votre adversaire…' : 'Recherche de la partie…';
  else if (state.winner === 'draw') text = 'Égalité';
  else if (state.winner) text = state.winner === seat ? 'Victoire !' : 'Défaite';
  else if (state.phase === 'draft') text = draftLocked() ? 'En attente de l’adversaire…' : 'Recrutez votre armée';
  else if (state.turn === seat) text = 'À vous de jouer';
  else text = view.solo ? 'Tour de l’ordinateur…' : 'Tour de l’adversaire';
  if (status.textContent !== text) status.textContent = text; // évite les annonces répétées
  const mine = isMyTurn() || (paired && inDraft() && !draftLocked());
  status.className = mine ? 'mine' : '';

  const searching = !paired && !refused && role === 'guest';
  $('side').textContent = searching
    ? 'Vérifiez le code et que votre adversaire a gardé sa page ouverte.'
    : `Vous commandez les ${PLAYER_NAMES[seat]}`;
  $('side').className = searching ? 'muted' : `side ${seat}`;
  $('turn').textContent = !state ? '' : state.phase === 'draft' ? 'Recrutement'
    : `Tour ${Math.min(state.turnNumber, TURN_LIMIT)} / ${TURN_LIMIT}`;
  $('credits').textContent = paired && state.phase === 'battle' ? `Crédits : ${state.credits[seat]}` : '';
  $('presence').textContent = view.solo ? 'Contre l’ordinateur' : !paired ? ''
    : online ? '● Adversaire connecté' : left ? '○ Adversaire parti' : '○ Adversaire injoignable';
  $('presence').className = view.solo ? '' : online ? 'online' : 'offline';
  $('invite').hidden = paired || refused || role !== 'host';
  if (!$('invite').hidden) {
    $('room-code').textContent = room;
    if ($('invite-link').value !== inviteLink()) $('invite-link').value = inviteLink();
  }

  $('end-turn').hidden = !paired || state.phase !== 'battle' || Boolean(state.winner);
  $('end-turn').disabled = !isMyTurn();
  $('resign').hidden = !paired || Boolean(state?.winner);
  $('resign').textContent = resignArmed ? 'Confirmer l’abandon' : 'Abandonner';
  $('rematch').hidden = !paired || !state.winner;

  const log = $('log');
  if (changedSince(log, state?.game, state?.version, seat)) {
    log.replaceChildren();
    for (const text of (state ? logFor(state, seat) : []).reverse()) line(log, 'li', text);
  }
}

function render() {
  if (!view) return;
  // Une unité détruite ou repassée dans le brouillard ne reste pas sélectionnée.
  const known = new Set(shownUnits().map((u) => u.id));
  if (selectedId && !known.has(selectedId)) selectedId = targetId = null;
  if (targetId && (!isMyTurn() || !known.has(targetId))) targetId = null;
  if (buyType && (!isMyTurn() || buyProblem(view.state, view.seat, buyType))) buyType = null;
  renderBoard();
  renderStatus();
  renderDraft();
  renderShop();
  renderInfo();
}

$('solo').addEventListener('click', () => enterSolo());
$('create').addEventListener('click', () => enter(randomString(CODE_LENGTH), 'host'));
$('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = normalizeCode($('code').value);
  if (code.length !== CODE_LENGTH) {
    lobbyMessage(`Un code de salle compte ${CODE_LENGTH} caractères.`, true);
    return;
  }
  enter(code, 'guest');
});
$('end-turn').addEventListener('click', () => {
  selectedId = targetId = buyType = null;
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
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && view) {
    selectedId = targetId = buyType = null;
    render();
  }
});
// Au retour sur l'onglet ou sur le réseau, on se resynchronise sans attendre.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) session?.tick();
});
window.addEventListener('online', () => session?.tick());

$('local-notice').hidden = isOnlineConfigured();

// Reprise après rechargement, ou arrivée par un lien d'invitation.
const query = new URLSearchParams(location.search);
const invited = normalizeCode(query.get('salle') ?? '');
const resume = invited.length === CODE_LENGTH ? invited
  : query.get('mode') === 'ordi' ? SOLO : storage.read().active;
if (resume === SOLO) enterSolo({ resumeFinished: true });
else if (resume) enter(resume, 'guest');
