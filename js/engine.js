// Règles de tactyWAR. Aucune dépendance à la page : testable avec Node.

export const MAX_HP = 10;
export const TURN_LIMIT = 60; // 30 tours par joueur
export const PLAYERS = ['blue', 'red'];
export const PLAYER_NAMES = { blue: 'Bleus', red: 'Rouges' };

export const TERRAIN = {
  '.': { name: 'Plaine', defense: 0, foot: 1, wheel: 1 },
  f: { name: 'Forêt', defense: 2, foot: 1, wheel: 2 },
  c: { name: 'Ville', defense: 3, foot: 1, wheel: 1 },
  m: { name: 'Montagne', defense: 4, foot: 2, wheel: Infinity },
  w: { name: 'Eau', defense: 0, foot: Infinity, wheel: Infinity },
  H: { name: 'QG', defense: 3, foot: 1, wheel: 1 },
  // Objectifs annexes : capturés par l'infanterie, ils rapportent des crédits.
  D: { name: 'Dépôt', defense: 2, foot: 1, wheel: 1, income: 5 },
  B: { name: 'Base avancée', defense: 3, foot: 1, wheel: 1, income: 5, spawnRadius: 1 },
};

export const BUDGET = 100; // armée de départ
export const MAX_UNITS = 8; // unités au recrutement
export const MAX_FIELD = 12; // unités en jeu par camp, renforts compris
export const HQ_SPAWN_RADIUS = 2;

export const UNITS = {
  inf: {
    name: 'Infanterie', cost: 10, move: 4, minRange: 1, maxRange: 1, mobility: 'foot',
    damage: { inf: 5, recon: 3, tank: 2, arty: 5 },
    note: 'Seule à capturer les objectifs et le QG, et à traverser les montagnes.',
  },
  recon: {
    name: 'Éclaireur', cost: 15, move: 8, minRange: 1, maxRange: 1, mobility: 'wheel',
    damage: { inf: 7, recon: 5, tank: 2, arty: 7 },
    note: 'Très rapide, fort contre l’infanterie et l’artillerie.',
  },
  tank: {
    name: 'Char', cost: 25, move: 6, minRange: 1, maxRange: 1, mobility: 'wheel',
    damage: { inf: 6, recon: 8, tank: 5, arty: 8 },
    note: 'La force de frappe principale.',
  },
  arty: {
    name: 'Artillerie', cost: 20, move: 4, minRange: 2, maxRange: 3, mobility: 'wheel',
    damage: { inf: 7, recon: 6, tank: 6, arty: 6 },
    note: 'Tire à 2 ou 3 cases, mais pas après s’être déplacée.',
  },
};

// Les six rangées du bas sont la rotation à 180° de celles du haut.
const TOP_ROWS = [
  '..f.....m.....f...',
  '..c...f..w.m.D....',
  '....D..m.B..f..c..',
  '...f....ww....m...',
  '.....mf..w.f......',
  'H...f..cD...mf....',
];
export const MAP = [
  ...TOP_ROWS,
  ...[...TOP_ROWS].reverse().map((row) => [...row].reverse().join('')),
];
export const WIDTH = MAP[0].length;
export const HEIGHT = MAP.length;

export const HQ = { blue: { x: 0, y: 5 }, red: { x: WIDTH - 1, y: HEIGHT - 6 } };

export const cellKey = (x, y) => `${x},${y}`;

export const OBJECTIVES = MAP.flatMap((row, y) =>
  [...row].map((tile, x) => ({ x, y, tile })).filter(({ tile }) => TERRAIN[tile].income));

// Zone de déploiement des Bleus (les Rouges ont la symétrie à 180°), du plus au moins exposé.
const FRONT = [5, 6, 4, 7, 3, 8, 2, 9].map((y) => ({ x: 1, y }));
const BACK = [6, 4, 7, 3, 8, 2, 9].map((y) => ({ x: 0, y }));
const ORDER = ['tank', 'recon', 'inf', 'arty'];

export const other = (player) => (player === 'blue' ? 'red' : 'blue');
export const terrainAt = (x, y) => TERRAIN[MAP[y][x]];
export const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const unitAt = (state, x, y) => state.units.find((u) => u.x === x && u.y === y);
export const unitById = (state, id) => state.units.find((u) => u.id === id);
const inside = (x, y) => x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT;

export const armyCost = (types) => types.reduce((sum, t) => sum + UNITS[t].cost, 0);

export function checkArmy(types) {
  if (!Array.isArray(types) || !types.every((t) => Object.hasOwn(UNITS, t))) return 'Composition invalide.';
  if (types.length === 0) return 'Choisissez au moins une unité.';
  if (types.length > MAX_UNITS) return `${MAX_UNITS} unités au maximum.`;
  if (armyCost(types) > BUDGET) return `Budget dépassé (${armyCost(types)} / ${BUDGET}).`;
  return null;
}

const newUnit = (id, type, owner, x, y) =>
  ({ id, type, owner, x, y, hp: MAX_HP, moved: false, attacked: false });

/** Place une armée dans sa zone : unités de contact devant, artillerie derrière. */
export function deploy(player, types) {
  const front = [...FRONT];
  const back = [...BACK];
  const sorted = [...types].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return sorted.map((type, i) => {
    const spot = type === 'arty' ? back.shift() ?? front.shift() : front.shift() ?? back.shift();
    const { x, y } = player === 'blue' ? spot : { x: WIDTH - 1 - spot.x, y: HEIGHT - 1 - spot.y };
    return newUnit(`${player[0]}${i}`, type, player, x, y);
  });
}

/** Nouvelle partie : chaque camp commence par recruter son armée. */
export function createGame(game = 1) {
  const starter = game % 2 === 1 ? 'blue' : 'red'; // alterne à chaque revanche
  return {
    game, version: 0, phase: 'draft', ready: { blue: false, red: false },
    turn: starter, turnNumber: 1, units: [],
    credits: { blue: 0, red: 0 }, owners: {},
    winner: null, reason: null,
    log: [`Recrutement : ${BUDGET} points pour composer votre armée.`],
  };
}

export const ownerOf = (state, x, y) => state.owners[cellKey(x, y)] ?? null;

/** Crédits gagnés au début de chaque tour grâce aux objectifs tenus. */
export const income = (state, player) =>
  OBJECTIVES.reduce((sum, o) => (ownerOf(state, o.x, o.y) === player ? sum + TERRAIN[o.tile].income : sum), 0);

/** Cases libres où un renfort de ce type peut arriver. */
export function spawnCells(state, player, type) {
  const { mobility } = UNITS[type];
  const sources = [{ ...HQ[player], radius: HQ_SPAWN_RADIUS }];
  for (const o of OBJECTIVES) {
    const radius = TERRAIN[o.tile].spawnRadius;
    // Une base occupée par l'ennemi est bloquée.
    const occupant = radius ? unitAt(state, o.x, o.y) : null;
    if (radius && ownerOf(state, o.x, o.y) === player && (!occupant || occupant.owner === player)) {
      sources.push({ x: o.x, y: o.y, radius });
    }
  }
  const cells = [];
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      if (Number.isFinite(terrainAt(x, y)[mobility]) && !unitAt(state, x, y) &&
          sources.some((s) => distance(s, { x, y }) <= s.radius)) {
        cells.push({ x, y });
      }
    }
  }
  return cells;
}

/** Raison empêchant d'acheter cette unité maintenant, ou null. */
export function buyProblem(state, player, type) {
  if (!Object.hasOwn(UNITS, type)) return 'Unité inconnue.';
  if (state.winner || state.phase !== 'battle') return 'Les renforts ne sont pas disponibles.';
  if (state.turn !== player) return 'Ce n’est pas votre tour.';
  if (state.credits[player] < UNITS[type].cost) return 'Crédits insuffisants.';
  if (state.units.filter((u) => u.owner === player).length >= MAX_FIELD) {
    return `${MAX_FIELD} unités au maximum sur le terrain.`;
  }
  if (spawnCells(state, player, type).length === 0) return 'Aucune case libre pour ce renfort.';
  return null;
}

/** Cases où l'unité peut s'arrêter ce tour-ci. */
export function reachable(state, unit) {
  if (unit.moved || unit.attacked) return [];
  const spec = UNITS[unit.type];
  const best = new Map([[cellKey(unit.x, unit.y), 0]]);
  const queue = [{ x: unit.x, y: unit.y, cost: 0 }];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const here = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = here.x + dx;
      const y = here.y + dy;
      if (!inside(x, y)) continue;
      const cost = here.cost + terrainAt(x, y)[spec.mobility];
      if (cost > spec.move) continue;
      const occupant = unitAt(state, x, y);
      if (occupant && occupant.owner !== unit.owner) continue;
      const key = cellKey(x, y);
      if (best.has(key) && best.get(key) <= cost) continue;
      best.set(key, cost);
      queue.push({ x, y, cost });
    }
  }
  return [...best.keys()]
    .map((key) => {
      const [x, y] = key.split(',').map(Number);
      return { x, y };
    })
    .filter(({ x, y }) => !unitAt(state, x, y));
}

/** Ennemis que l'unité peut attaquer depuis sa position actuelle. */
export function targets(state, unit) {
  if (unit.attacked) return [];
  const spec = UNITS[unit.type];
  if (spec.minRange > 1 && unit.moved) return [];
  return state.units.filter((enemy) => {
    const d = distance(unit, enemy);
    return enemy.owner !== unit.owner && d >= spec.minRange && d <= spec.maxRange;
  });
}

export function damage(attacker, defender, attackerHp = attacker.hp) {
  const base = UNITS[attacker.type].damage[defender.type];
  const cover = 1 - terrainAt(defender.x, defender.y).defense / 10;
  return Math.max(1, Math.round(base * (attackerHp / MAX_HP) * cover));
}

/** Résultat prévu d'une attaque (les combats ne comportent aucun hasard). */
export function forecast(attacker, defender) {
  const dealt = Math.min(defender.hp, damage(attacker, defender));
  const left = defender.hp - dealt;
  const counters = left > 0 && distance(attacker, defender) === 1 && UNITS[defender.type].minRange === 1;
  const taken = counters ? Math.min(attacker.hp, damage(defender, attacker, left)) : 0;
  return { dealt, taken };
}

export const canAct = (state, unit) =>
  !state.winner && state.phase === 'battle' && unit.owner === state.turn &&
  (reachable(state, unit).length > 0 || targets(state, unit).length > 0);

function finish(state, winner, reason) {
  state.winner = winner;
  state.reason = reason;
  state.log.push(reason);
}

function checkElimination(state) {
  for (const player of PLAYERS) {
    if (!state.units.some((u) => u.owner === player)) {
      const winner = other(player);
      finish(state, winner, `Victoire des ${PLAYER_NAMES[winner]} : l’armée adverse est détruite.`);
      return;
    }
  }
}

function endTurn(state) {
  const next = other(state.turn);
  for (const u of state.units) {
    u.moved = false;
    u.attacked = false;
  }
  state.turn = next;
  state.turnNumber += 1;

  const enemyHq = HQ[other(next)];
  const occupier = unitAt(state, enemyHq.x, enemyHq.y);
  if (occupier && occupier.owner === next && occupier.type === 'inf') {
    finish(state, next, `Victoire des ${PLAYER_NAMES[next]} : le QG adverse est pris.`);
    return;
  }

  if (state.turnNumber > TURN_LIMIT) {
    const strength = (p) => state.units.filter((u) => u.owner === p).reduce((s, u) => s + u.hp, 0);
    const blue = strength('blue');
    const red = strength('red');
    if (blue === red) finish(state, 'draw', 'Limite de tours atteinte : égalité parfaite.');
    else {
      const winner = blue > red ? 'blue' : 'red';
      finish(state, winner, `Limite de tours atteinte : les ${PLAYER_NAMES[winner]} gardent le plus de forces.`);
    }
    return;
  }

  for (const u of state.units) {
    if (u.owner === next && MAP[u.y][u.x] === 'c') u.hp = Math.min(MAX_HP, u.hp + 2);
  }
  state.log.push(`Aux ${PLAYER_NAMES[next]} de jouer.`);
  const gain = income(state, next);
  if (gain) {
    state.credits[next] += gain;
    state.log.push(`Les ${PLAYER_NAMES[next]} reçoivent ${gain} crédits.`);
  }
}

function moveUnit(state, unit, { x, y }, player) {
  if (!reachable(state, unit).some((c) => c.x === x && c.y === y)) throw new Error('Déplacement impossible.');
  unit.x = x;
  unit.y = y;
  unit.moved = true;
  if (unit.type !== 'inf') return;
  const hq = HQ[other(player)];
  if (x === hq.x && y === hq.y) state.log.push(`L’infanterie des ${PLAYER_NAMES[player]} occupe le QG adverse !`);
  const tile = terrainAt(x, y);
  if (tile.income && ownerOf(state, x, y) !== player) {
    state.owners[cellKey(x, y)] = player;
    state.log.push(`Les ${PLAYER_NAMES[player]} capturent : ${tile.name.toLowerCase()} (+${tile.income} par tour).`);
  }
}

function attack(state, unit, targetId, player) {
  const enemy = targets(state, unit).find((t) => t.id === targetId);
  if (!enemy) throw new Error('Attaque impossible.');
  const { dealt, taken } = forecast(unit, enemy);
  enemy.hp -= dealt;
  unit.hp -= taken;
  unit.attacked = true;
  state.log.push(
    `${UNITS[unit.type].name} (${PLAYER_NAMES[player]}) frappe ${UNITS[enemy.type].name.toLowerCase()} : ` +
    `−${dealt}${taken ? `, riposte −${taken}` : ''}${enemy.hp <= 0 ? ' — détruit' : ''}.`,
  );
  if (unit.hp <= 0) state.log.push(`${UNITS[unit.type].name} (${PLAYER_NAMES[player]}) détruit par la riposte.`);
  state.units = state.units.filter((u) => u.hp > 0);
  checkElimination(state);
}

function buy(state, { unit: type, x, y }, player) {
  const problem = buyProblem(state, player, type);
  if (problem) throw new Error(problem);
  if (!spawnCells(state, player, type).some((c) => c.x === x && c.y === y)) {
    throw new Error('Un renfort ne peut pas arriver sur cette case.');
  }
  state.credits[player] -= UNITS[type].cost;
  // Le renfort n'agit qu'au tour suivant.
  state.units.push({ ...newUnit(`${player[0]}n${state.version}`, type, player, x, y), moved: true, attacked: true });
  state.log.push(`Renfort des ${PLAYER_NAMES[player]} : ${UNITS[type].name.toLowerCase()}.`);
}

/**
 * Applique une action et renvoie un NOUVEL état.
 * Lève une erreur si l'action est interdite.
 */
export function applyAction(previous, action, player) {
  if (previous.winner) throw new Error('La partie est terminée.');
  if (!PLAYERS.includes(player)) throw new Error('Joueur inconnu.');
  const state = structuredClone(previous);

  if (action.type === 'resign') {
    finish(state, other(player), `Les ${PLAYER_NAMES[player]} abandonnent.`);
  } else if (action.type === 'draft') {
    if (state.phase !== 'draft') throw new Error('Le recrutement est terminé.');
    if (state.ready[player]) throw new Error('Votre armée est déjà validée.');
    const problem = checkArmy(action.units);
    if (problem) throw new Error(problem);
    state.units.push(...deploy(player, action.units));
    state.ready[player] = true;
    state.log.push(`Les ${PLAYER_NAMES[player]} ont validé leur armée.`);
    if (state.ready[other(player)]) {
      state.phase = 'battle';
      state.log.push(`La bataille commence. Aux ${PLAYER_NAMES[state.turn]} de jouer.`);
    }
  } else if (state.phase !== 'battle') {
    throw new Error('Terminez d’abord le recrutement.');
  } else {
    if (player !== state.turn) throw new Error('Ce n’est pas votre tour.');
    if (action.type === 'end') {
      endTurn(state);
    } else if (action.type === 'buy') {
      buy(state, action, player);
    } else {
      const unit = unitById(state, action.id);
      if (!unit || unit.owner !== player) throw new Error('Unité invalide.');
      if (action.type === 'move') moveUnit(state, unit, action, player);
      else if (action.type === 'attack') attack(state, unit, action.target, player);
      else throw new Error('Action inconnue.');
    }
  }

  state.version += 1;
  state.log = state.log.slice(-30);
  return state;
}

/** Contrôle la forme d'un état reçu du réseau avant de l'afficher. */
export function isValidState(s) {
  const int = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  const objectiveKeys = new Set(OBJECTIVES.map((o) => cellKey(o.x, o.y)));
  return Boolean(
    s && int(s.game, 1, 1e6) && int(s.version, 0, 1e6) && PLAYERS.includes(s.turn) &&
    (s.phase === 'draft' || s.phase === 'battle') &&
    s.ready && typeof s.ready.blue === 'boolean' && typeof s.ready.red === 'boolean' &&
    int(s.turnNumber, 1, TURN_LIMIT + 1) &&
    (s.winner === null || s.winner === 'draw' || PLAYERS.includes(s.winner)) &&
    s.credits && PLAYERS.every((p) => int(s.credits[p], 0, 1e6)) &&
    s.owners && typeof s.owners === 'object' &&
    Object.entries(s.owners).every(([key, p]) => objectiveKeys.has(key) && PLAYERS.includes(p)) &&
    Array.isArray(s.log) && s.log.length <= 40 && s.log.every((l) => typeof l === 'string' && l.length < 300) &&
    Array.isArray(s.units) && s.units.length <= MAX_FIELD * 2 &&
    s.units.every((u) =>
      u && typeof u.id === 'string' && Object.hasOwn(UNITS, u.type) && PLAYERS.includes(u.owner) &&
      int(u.x, 0, WIDTH - 1) && int(u.y, 0, HEIGHT - 1) && int(u.hp, 1, MAX_HP)),
  );
}
