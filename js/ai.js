// L'adversaire ordinateur. Il ne triche pas : il ne regarde que ses propres troupes,
// les objectifs qu'il tient et les ennemis qu'il a repérés (même brouillard que le joueur).

import {
  HEIGHT, HQ, MAP, OBJECTIVES, TERRAIN, UNITS, WIDTH,
  buyProblem, cellKey, distance, forecast, other, ownerOf, reachable, spawnCells, visibleCells, visibleUnits,
} from './engine.js?v=6';

const ARMIES = [
  ['inf', 'inf', 'inf', 'recon', 'tank', 'tank'],
  ['inf', 'inf', 'inf', 'inf', 'recon', 'tank', 'arty'],
];
const ASSAULT_TURN = 36; // ensuite, tout le monde marche sur le QG adverse
const WATCH_RADIUS = 8; // infanterie adverse plus proche : on bloque le QG

const value = (unit) => UNITS[unit.type].cost;
const full = (unit) => UNITS[unit.type].hp;
const same = (a, b) => a.x === b.x && a.y === b.y;
const nearest = (from, list) => [...list].sort((a, b) => distance(from, a) - distance(from, b))[0];

/** Coût de marche depuis chaque case jusqu'au but, relief compris. */
function routeCosts(goal, mobility) {
  const costs = new Map([[cellKey(goal.x, goal.y), 0]]);
  const queue = [{ x: goal.x, y: goal.y, cost: 0 }];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const here = queue.shift();
    const entry = TERRAIN[MAP[here.y][here.x]][mobility];
    const step = Number.isFinite(entry) ? entry : 1; // but inaccessible : on s'en approche
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = here.x + dx;
      const y = here.y + dy;
      if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT || !Number.isFinite(TERRAIN[MAP[y][x]][mobility])) continue;
      const cost = here.cost + step;
      const key = cellKey(x, y);
      if (costs.has(key) && costs.get(key) <= cost) continue;
      costs.set(key, cost);
      queue.push({ x, y, cost });
    }
  }
  return ({ x, y }) => costs.get(cellKey(x, y)) ?? 99;
}

/** Ce que l'ordinateur sait de la situation. */
function survey(state, me) {
  const mine = state.units.filter((u) => u.owner === me);
  const foes = visibleUnits(state, me).filter((u) => u.owner !== me);
  const home = HQ[me];
  return {
    state,
    me,
    mine,
    foes,
    home,
    target: HQ[other(me)],
    wanted: OBJECTIVES.filter((o) => ownerOf(state, o.x, o.y) !== me),
    intruders: foes.filter((u) => distance(u, home) <= 6),
    late: state.turnNumber > ASSAULT_TURN,
    garrison: foes.some((u) => u.type === 'inf' && distance(u, home) <= WATCH_RADIUS),
  };
}

const fresh = (u) => !u.moved && !u.attacked;
const holdsEnemyHq = (mind, u) => u.type === 'inf' && same(u, mind.target);
const isGuard = (mind, u) => mind.garrison && same(u, mind.home);
/** Unités qui ne quittent pas leur case : le siège du QG adverse et la garde du sien. */
const posted = (mind, u) => holdsEnemyHq(mind, u) || isGuard(mind, u);
const move = (unit, { x, y }) => ({ type: 'move', id: unit.id, x, y });

/** Une infanterie qui peut atteindre l'un de ces points le fait tout de suite. */
function capture(mind, spots) {
  for (const u of mind.mine.filter((v) => v.type === 'inf' && fresh(v) && !posted(mind, v))) {
    const cells = reachable(mind.state, u);
    const goal = spots.find((s) => cells.some((c) => same(c, s)));
    if (goal) return move(u, goal);
  }
  return null;
}

/** L'unité chargée de revenir bloquer le QG, si personne n'y est. */
function keeper(mind) {
  if (!mind.garrison || mind.state.units.some((u) => same(u, mind.home))) return null;
  const able = mind.mine.filter((u) => u.type !== 'recon' && u.type !== 'arty' && !holdsEnemyHq(mind, u));
  return nearest(mind.home, able) ?? null;
}

/** Occuper son propre QG : l'infanterie adverse ne peut alors plus y entrer. */
function garrison(mind) {
  if (!mind.garrison || mind.state.units.some((u) => same(u, mind.home))) return null;
  const ready = mind.mine.filter((u) => u.type !== 'recon' && u.type !== 'arty' && fresh(u) && !holdsEnemyHq(mind, u));
  const guard = [...ready].sort((a, b) => distance(a, mind.home) - distance(b, mind.home))
    .find((u) => reachable(mind.state, u).some((c) => same(c, mind.home)));
  if (guard) return move(guard, mind.home);
  // Personne ne peut revenir : on recrute un défenseur directement sur le QG.
  const type = ['tank', 'inf'].find((t) => !buyProblem(mind.state, mind.me, t));
  const close = mind.intruders.some((u) => u.type === 'inf');
  return type && close ? { type: 'buy', unit: type, x: mind.home.x, y: mind.home.y } : null;
}

function attackScore(mind, unit, foe) {
  const { dealt, taken } = forecast(unit, foe);
  // Part de la valeur de chaque unité perdue dans l'échange.
  let score = (dealt / full(foe)) * value(foe) - (taken / full(unit)) * value(unit) * 0.8;
  if (dealt >= foe.hp) score += value(foe) * 0.6;
  if (taken >= unit.hp) score -= value(unit) * 0.6;
  if (foe.type === 'inf' && same(foe, mind.home)) score += 200; // il va prendre le QG
  else if (mind.intruders.includes(foe)) score += 6;
  return score;
}

/** Meilleure attaque possible, en se déplaçant d'abord si nécessaire. */
function bestAttack(mind, units) {
  let best = null;
  for (const u of units.filter((v) => !v.attacked)) {
    const { minRange, maxRange } = UNITS[u.type];
    if (minRange > 1 && u.moved) continue;
    const canApproach = minRange === 1 && !u.moved && !posted(mind, u);
    const spots = canApproach ? [u, ...reachable(mind.state, u)] : [u];
    for (const spot of spots) {
      const there = { ...u, x: spot.x, y: spot.y };
      for (const foe of mind.foes) {
        const d = distance(there, foe);
        if (d < minRange || d > maxRange) continue;
        const score = attackScore(mind, there, foe);
        if (!best || score > best.score) best = { score, unit: u, spot, foe };
      }
    }
  }
  return best;
}

function strike(mind) {
  const best = bestAttack(mind, mind.mine);
  if (!best || best.score <= -2) return null; // il accepte les échanges serrés
  return same(best.unit, best.spot)
    ? { type: 'attack', id: best.unit.id, target: best.foe.id }
    : move(best.unit, best.spot);
}

/** Renvoie la meilleure case, seulement si elle vaut mieux que rester sur place. */
function improve(mind, unit, rate) {
  let best = null;
  let bestScore = rate(unit) + 0.01;
  for (const cell of reachable(mind.state, unit)) {
    const score = rate(cell);
    if (score > bestScore) [best, bestScore] = [cell, score];
  }
  return best ? move(unit, best) : null;
}

/** Les ennemis repérés qui pourraient atteindre cette case au prochain tour. */
const danger = (mind, cell) =>
  mind.foes.filter((f) => distance(f, cell) <= UNITS[f.type].move + 1).length;

/** Les éclaireurs partent en premier : découvrir le terrain sans s'exposer. */
function scout(mind) {
  const scouts = mind.mine.filter((u) => u.type === 'recon' && fresh(u));
  if (!scouts.length) return null;
  const seen = visibleCells(mind.state, mind.me);
  const unseen = [];
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) if (!seen.has(cellKey(x, y))) unseen.push({ x, y });
  }
  const toTarget = routeCosts(mind.target, 'wheel');
  for (const u of scouts) {
    const opportunity = bestAttack(mind, [u]);
    if (opportunity && opportunity.score > 8) continue; // l'attaque passe avant
    const order = improve(mind, u, (cell) =>
      unseen.filter((c) => distance(c, cell) <= UNITS.recon.vision).length * 0.2
      - toTarget(cell) * 0.3 - danger(mind, cell) * 6);
    if (order) return order;
  }
  return null;
}

/** But de chaque unité qui n'a rien de mieux à faire. */
function goalFor(mind, unit, claimed) {
  const raider = nearest(unit, mind.intruders);
  if (raider && distance(unit, raider) <= 9) return raider;
  if (unit.type === 'inf') {
    const open = mind.late ? [] : mind.wanted.filter((o) => !claimed.has(o));
    const goal = nearest(unit, open);
    if (goal) claimed.add(goal);
    return goal ?? mind.target;
  }
  const foe = nearest(unit, mind.foes);
  if (foe) return foe;
  if (unit.type === 'arty') {
    const escort = nearest(unit, mind.mine.filter((u) => u.type === 'tank' || u.type === 'recon'));
    if (escort) return escort;
  }
  if (mind.late) return mind.target;
  return nearest(unit, mind.wanted) ?? mind.target;
}

function advance(mind) {
  const claimed = new Set();
  const returning = keeper(mind);
  for (const u of mind.mine) {
    if (!fresh(u) || u.type === 'recon' || posted(mind, u)) continue;
    const goal = u === returning ? mind.home : goalFor(mind, u, claimed);
    const cost = routeCosts(goal, UNITS[u.type].mobility);
    const gunner = u.type === 'arty' && mind.foes.includes(goal);
    const order = improve(mind, u, (cell) => {
      // L'artillerie se poste à 3 cases ; les autres vont au contact.
      const progress = gunner ? -Math.abs(distance(cell, goal) - 3) * 2 : -cost(cell);
      const risk = u.type === 'arty' ? danger(mind, cell) * 2 : 0;
      // Une unité blessée apprécie de se reposer en ville.
      const rest = u.hp < full(u) && MAP[cell.y][cell.x] === 'c' ? 1.5 : 0;
      return progress + rest - risk;
    });
    if (order) return order;
  }
  return null;
}

function reinforce(mind) {
  const count = (type) => mind.mine.filter((u) => u.type === type).length;
  let type = 'tank';
  if (count('recon') < 1) type = 'recon';
  else if (count('inf') < 3) type = 'inf';
  else if (count('arty') + 1 < count('tank')) type = 'arty';
  // Armée trop réduite ou QG menacé : on prend ce qu'on peut payer tout de suite.
  if (buyProblem(mind.state, mind.me, type) && (mind.mine.length < 4 || mind.intruders.length)) type = 'inf';
  if (buyProblem(mind.state, mind.me, type)) return null; // on économise
  const goal = nearest(mind.home, mind.intruders) ?? nearest(mind.home, mind.wanted) ?? mind.target;
  const cost = routeCosts(goal, UNITS[type].mobility);
  const [spot] = spawnCells(mind.state, mind.me, type).sort((a, b) => cost(a) - cost(b));
  return { type: 'buy', unit: type, x: spot.x, y: spot.y };
}

/**
 * La prochaine action de l'ordinateur (une à la fois), ou null s'il n'a rien à décider.
 * Chaque action consomme quelque chose : le tour se termine toujours.
 */
export function aiAction(state, me, random = Math.random) {
  if (state.winner) return null;
  if (state.phase === 'draft') {
    return state.ready[me] ? null : { type: 'draft', units: [...ARMIES[Math.floor(random() * ARMIES.length)]] };
  }
  if (state.turn !== me) return null;
  const mind = survey(state, me);
  return capture(mind, [mind.target]) ?? garrison(mind) ?? capture(mind, mind.wanted) ?? scout(mind)
    ?? strike(mind) ?? advance(mind) ?? reinforce(mind) ?? { type: 'end' };
}
