import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUDGET, HEIGHT, HQ, HQ_SPAWN_RADIUS, HQ_VISION, MAP, MAX_FIELD, MAX_UNITS, OBJECTIVES, TERRAIN, TURN_LIMIT, UNITS, WIDTH,
  applyAction, armyCost, buyProblem, canAct, createGame, deploy, distance, forecast, income,
  isValidState, logFor, reachable, sees, spawnCells, targets, unitById, visibleCells, visibleUnits,
} from '../js/engine.js';

const unit = (id, type, owner, x, y, hp = UNITS[type].hp) =>
  ({ id, type, owner, x, y, hp, moved: false, attacked: false });
const scenario = (units, extra = {}) =>
  ({ ...createGame(), phase: 'battle', ready: { blue: true, red: true }, units, ...extra });
const ARMY = ['inf', 'inf', 'tank', 'tank', 'recon'];
const started = (blue = ARMY, red = ARMY) => {
  const one = applyAction(createGame(), { type: 'draft', units: blue }, 'blue');
  return applyAction(one, { type: 'draft', units: red }, 'red');
};
const has = (cells, x, y) => cells.some((c) => c.x === x && c.y === y);
const end = (state) => applyAction(state, { type: 'end' }, state.turn);

test('la carte est grande, rectangulaire, symétrique et les QG sont en place', () => {
  assert.ok(WIDTH >= 18 && HEIGHT >= 12);
  assert.equal(MAP.length, HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    assert.equal(MAP[y].length, WIDTH, `rangée ${y}`);
    for (let x = 0; x < WIDTH; x += 1) {
      assert.ok(Object.hasOwn(TERRAIN, MAP[y][x]));
      assert.equal(MAP[y][x], MAP[HEIGHT - 1 - y][WIDTH - 1 - x]);
    }
  }
  for (const { x, y } of Object.values(HQ)) assert.equal(MAP[y][x], 'H');
});

test('les deux QG et tous les objectifs sont accessibles à pied comme en véhicule', () => {
  for (const mobility of ['foot', 'wheel']) {
    const seen = new Set([`${HQ.blue.x},${HQ.blue.y}`]);
    const queue = [HQ.blue];
    while (queue.length) {
      const { x, y } = queue.shift();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const tile = MAP[y + dy]?.[x + dx];
        const key = `${x + dx},${y + dy}`;
        if (tile && Number.isFinite(TERRAIN[tile][mobility]) && !seen.has(key)) {
          seen.add(key);
          queue.push({ x: x + dx, y: y + dy });
        }
      }
    }
    for (const spot of [HQ.red, ...OBJECTIVES]) assert.ok(seen.has(`${spot.x},${spot.y}`), `${mobility} ${spot.x},${spot.y}`);
  }
});

test('les objectifs sont équitablement répartis', () => {
  assert.ok(OBJECTIVES.length >= 6);
  const closer = (a, b) => OBJECTIVES.filter((o) => distance(o, HQ[a]) < distance(o, HQ[b])).length;
  assert.equal(closer('blue', 'red'), closer('red', 'blue'));
});

test('le recrutement respecte le budget et la taille d’armée', () => {
  const game = createGame();
  assert.equal(game.phase, 'draft');
  assert.ok(isValidState(game));
  assert.ok(armyCost(ARMY) <= BUDGET);
  const draft = (units) => () => applyAction(game, { type: 'draft', units }, 'blue');
  assert.throws(draft([]), /au moins/);
  assert.throws(draft(['tank', 'tank', 'tank', 'tank', 'tank']), /Budget/);
  assert.throws(draft(Array(MAX_UNITS + 1).fill('inf')), /maximum/);
  assert.throws(draft(['<script>']), /invalide/);
  assert.throws(() => applyAction(game, { type: 'end' }, 'blue'), /recrutement/);
  assert.throws(() => applyAction(game, { type: 'buy', unit: 'inf', x: 1, y: 5 }, 'blue'), /recrutement/);

  const one = applyAction(game, { type: 'draft', units: ARMY }, 'blue');
  assert.equal(one.phase, 'draft');
  assert.throws(() => applyAction(one, { type: 'draft', units: ARMY }, 'blue'), /déjà/);
  const two = applyAction(one, { type: 'draft', units: ['arty', 'arty', 'inf'] }, 'red');
  assert.equal(two.phase, 'battle');
  assert.equal(two.units.filter((u) => u.owner === 'red').length, 3);
  assert.ok(isValidState(two));
});

test('tout déploiement possible est sur des cases libres et sans attaque au premier tour', () => {
  // Armées extrêmes : 8 fantassins, 6 éclaireurs (les plus rapides), 5 artilleries.
  for (const army of [Array(MAX_UNITS).fill('inf'), Array(6).fill('recon'),
    Array(5).fill('arty'), ['tank', 'tank', 'tank', 'recon', 'inf']]) {
    assert.ok(armyCost(army) <= BUDGET, army.join());
    const game = started(army, army);
    assert.equal(new Set(game.units.map((u) => `${u.x},${u.y}`)).size, game.units.length);
    for (const u of game.units) assert.equal(MAP[u.y][u.x], '.', `${u.id} mal placé`);
    for (const u of game.units.filter((v) => v.owner === game.turn)) {
      for (const cell of [{ x: u.x, y: u.y }, ...reachable(game, u)]) {
        const moved = { ...u, ...cell, moved: cell.x !== u.x || cell.y !== u.y };
        assert.equal(targets(game, moved).length, 0, `${u.type} attaque dès le tour 1`);
      }
    }
  }
  // L'artillerie est placée derrière.
  const arty = deploy('blue', ['inf', 'arty']).find((u) => u.type === 'arty');
  assert.equal(arty.x, 0);
  assert.ok(Object.values(UNITS).every((u) => u.cost > 0));
});

test('les véhicules ne franchissent ni eau ni montagne', () => {
  assert.equal(MAP[2][7], 'm');
  assert.equal(MAP[3][8], 'w');
  const state = scenario([unit('t', 'tank', 'blue', 7, 3)]);
  const cells = reachable(state, state.units[0]);
  assert.ok(!has(cells, 7, 2), 'montagne');
  assert.ok(!has(cells, 8, 3), 'eau');
  assert.ok(cells.every((c) => !'wm'.includes(MAP[c.y][c.x])));
  const inf = scenario([unit('i', 'inf', 'blue', 7, 3)]);
  assert.ok(has(reachable(inf, inf.units[0]), 7, 2));
  assert.ok(!has(reachable(inf, inf.units[0]), 8, 3));
});

test('on ne traverse pas un ennemi et on ne s’arrête pas sur un allié', () => {
  const state = scenario([
    unit('i', 'inf', 'blue', 0, 0), unit('a', 'inf', 'blue', 0, 1), unit('e', 'inf', 'red', 1, 0),
  ]);
  const cells = reachable(state, state.units[0]);
  assert.ok(!has(cells, 1, 0) && !has(cells, 0, 1));
  assert.ok(has(cells, 0, 2), 'passage à travers un allié');
});

test('une attaque retire autant de PV que l’attaque, avec riposte au contact', () => {
  const full = scenario([unit('a', 'tank', 'blue', 14, 5), unit('d', 'tank', 'red', 15, 5)]);
  assert.deepEqual(forecast(full.units[0], full.units[1]), { dealt: 7, taken: 7 });
  const after = applyAction(full, { type: 'attack', id: 'a', target: 'd' }, 'blue');
  assert.equal(unitById(after, 'd').hp, 11);
  assert.equal(unitById(after, 'a').hp, 11);
  assert.equal(unitById(full, 'd').hp, 18, 'l’état précédent reste intact');
  assert.throws(() => applyAction(after, { type: 'attack', id: 'a', target: 'd' }, 'blue'));
  assert.throws(() => applyAction(after, { type: 'move', id: 'a', x: 14, y: 6 }, 'blue'));
});

test('ni le terrain ni les blessures ne changent les dégâts', () => {
  for (const [type, spec] of Object.entries(UNITS)) {
    const attacker = unit('a', type, 'blue', 5, 5, 1);
    for (const spot of OBJECTIVES) {
      assert.equal(forecast(attacker, unit('d', 'tank', 'red', spot.x, spot.y)).dealt, spec.attack, type);
    }
  }
});

test('une cible détruite ne riposte pas, et les PV ne descendent pas sous zéro', () => {
  const tank = unit('a', 'tank', 'blue', 14, 5);
  assert.deepEqual(forecast(tank, unit('d', 'inf', 'red', 15, 5, 2)), { dealt: 2, taken: 0 });
  assert.deepEqual(forecast(unit('b', 'inf', 'blue', 14, 5, 4), unit('d', 'tank', 'red', 15, 5)), { dealt: 3, taken: 4 });
});

test('chaque unité arrive avec tous ses points de vie, et les villes soignent sans dépasser', () => {
  for (const u of started().units) assert.equal(u.hp, UNITS[u.type].hp);
  const state = scenario([unit('a', 'inf', 'blue', 0, 0), unit('d', 'tank', 'red', 2, 1, 17)]);
  assert.equal(unitById(end(state), 'd').hp, 18);
});

test('l’artillerie tire à distance, sans riposte et pas après un déplacement', () => {
  const state = scenario([
    unit('g', 'arty', 'blue', 13, 3), unit('d', 'inf', 'red', 15, 3), unit('n', 'inf', 'red', 13, 2),
    unit('s', 'recon', 'blue', 13, 6), // l’éclaireur repère la cible
  ]);
  assert.deepEqual(targets(state, state.units[0]).map((u) => u.id), ['d']);
  assert.equal(forecast(state.units[0], state.units[1]).taken, 0);
  const moved = applyAction(state, { type: 'move', id: 'g', x: 13, y: 4 }, 'blue');
  assert.equal(targets(moved, unitById(moved, 'g')).length, 0);
});

test('seul le joueur actif agit, et le tour passe', () => {
  const game = started();
  assert.throws(() => applyAction(game, { type: 'end' }, 'red'));
  assert.throws(() => applyAction(game, { type: 'move', id: 'r0', x: 15, y: 6 }, 'blue'));
  const next = end(game);
  assert.equal(next.turn, 'red');
  assert.equal(next.version, 3);
});

test('détruire la dernière unité adverse donne la victoire', () => {
  const state = scenario([unit('a', 'tank', 'blue', 14, 5), unit('d', 'inf', 'red', 15, 5, 1)]);
  const over = applyAction(state, { type: 'attack', id: 'a', target: 'd' }, 'blue');
  assert.equal(over.winner, 'blue');
  assert.throws(() => end(over));
});

test('le QG est pris si l’infanterie y survit un tour adverse', () => {
  const { x, y } = HQ.red;
  let state = scenario([unit('i', 'inf', 'blue', x - 1, y), unit('d', 'tank', 'red', 0, 0)]);
  state = applyAction(state, { type: 'move', id: 'i', x, y }, 'blue');
  state = end(state);
  assert.equal(state.winner, null);
  state = end(state);
  assert.equal(state.winner, 'blue');
});

test('la limite de tours départage aux points de vie', () => {
  const state = scenario(
    [unit('a', 'tank', 'blue', 0, 0, 4), unit('d', 'tank', 'red', 17, 11, 9)],
    { turnNumber: TURN_LIMIT, turn: 'red' },
  );
  const over = end(state);
  assert.equal(over.winner, 'red');
  assert.ok(isValidState(over));
});

test('les villes soignent et l’abandon est possible hors de son tour', () => {
  assert.equal(MAP[1][2], 'c');
  const state = scenario([unit('a', 'inf', 'blue', 0, 0), unit('d', 'inf', 'red', 2, 1, 5)]);
  assert.equal(unitById(end(state), 'd').hp, 7);
  assert.equal(applyAction(state, { type: 'resign' }, 'red').winner, 'blue');
});

test('seule l’infanterie capture un objectif, qui rapporte au début de chaque tour', () => {
  assert.equal(MAP[2][4], 'D');
  const tank = scenario([unit('t', 'tank', 'blue', 3, 2), unit('d', 'tank', 'red', 17, 11)]);
  const parked = applyAction(tank, { type: 'move', id: 't', x: 4, y: 2 }, 'blue');
  assert.deepEqual(parked.owners, {});

  let state = scenario([unit('i', 'inf', 'blue', 3, 2), unit('e', 'inf', 'red', 5, 2)]);
  state = applyAction(state, { type: 'move', id: 'i', x: 4, y: 2 }, 'blue');
  assert.equal(state.owners['4,2'], 'blue');
  assert.equal(income(state, 'blue'), 5);
  assert.equal(state.credits.blue, 0, 'rien avant le tour suivant');
  state = end(state);
  assert.equal(state.credits.red, 0);
  state = end(state);
  assert.equal(state.credits.blue, 5);

  // L'objectif reste acquis quand on le quitte, jusqu'à ce que l'adversaire le reprenne.
  state = applyAction(state, { type: 'move', id: 'i', x: 3, y: 2 }, 'blue');
  assert.equal(state.owners['4,2'], 'blue');
  state = end(state);
  assert.equal(state.credits.blue, 5);
  state = applyAction(state, { type: 'move', id: 'e', x: 4, y: 2 }, 'red');
  assert.equal(state.owners['4,2'], 'red');
  assert.equal(income(state, 'blue'), 0);
  assert.ok(isValidState(state));
});

test('les renforts coûtent des crédits, arrivent près du QG et agissent au tour suivant', () => {
  const base = scenario(
    [unit('a', 'inf', 'blue', 1, 5), unit('d', 'tank', 'red', 17, 11)],
    { credits: { blue: 30, red: 100 } },
  );
  const buy = (state, type, x, y, player = 'blue') =>
    applyAction(state, { type: 'buy', unit: type, x, y }, player);
  const cells = spawnCells(base, 'blue', 'tank');
  assert.ok(cells.every((c) => distance(c, HQ.blue) <= 2));
  assert.ok(!has(cells, 1, 5), 'case occupée');

  assert.throws(() => buy(base, 'inf', 8, 5), /ne peut pas arriver/);
  assert.throws(() => buy(base, 'inf', 1, 5), /ne peut pas arriver/);
  assert.throws(() => buy(base, 'inf', 16, 6, 'red'), /tour/);
  assert.throws(() => buy(base, 'dragon', 2, 5), /inconnue/);
  assert.throws(() => buy({ ...base, credits: { blue: 9, red: 0 } }, 'inf', 2, 5), /insuffisants/);

  const bought = buy(base, 'tank', 2, 5);
  assert.equal(bought.credits.blue, 5);
  const fresh = bought.units.find((u) => u.x === 2 && u.y === 5);
  assert.equal(fresh.type, 'tank');
  assert.ok(!canAct(bought, fresh));
  assert.equal(reachable(bought, fresh).length, 0);
  assert.ok(isValidState(bought));
  const later = end(end(bought));
  assert.ok(canAct(later, unitById(later, fresh.id)));

  // Deux achats dans le même tour : identifiants distincts.
  let twice = buy({ ...base, credits: { blue: 40, red: 0 } }, 'inf', 2, 5);
  twice = buy(twice, 'inf', 0, 4);
  assert.equal(new Set(twice.units.map((u) => u.id)).size, twice.units.length);
});

test('une base avancée tenue permet d’y recevoir des renforts, sauf si l’ennemi l’occupe', () => {
  const base = OBJECTIVES.find((o) => o.tile === 'B' && o.y < HEIGHT / 2);
  const near = (state) => spawnCells(state, 'blue', 'inf').filter((c) => distance(c, base) <= 1);
  const units = [unit('a', 'inf', 'blue', 0, 0), unit('d', 'tank', 'red', 17, 11)];
  const owned = { [`${base.x},${base.y}`]: 'blue' };
  assert.equal(near(scenario(units)).length, 0);
  assert.ok(near(scenario(units, { owners: owned })).length >= 3);
  const occupied = scenario([...units, unit('e', 'tank', 'red', base.x, base.y)], { owners: owned });
  assert.equal(near(occupied).length, 0);
  // Un dépôt ne sert pas de point d'arrivée.
  const depot = OBJECTIVES.find((o) => o.tile === 'D' && o.x === 8);
  const withDepot = scenario(units, { owners: { [`${depot.x},${depot.y}`]: 'blue' } });
  assert.ok(!has(spawnCells(withDepot, 'blue', 'inf'), depot.x + 1, depot.y));
});

test('le nombre d’unités sur le terrain est plafonné', () => {
  const army = Array.from({ length: MAX_FIELD }, (_, i) => unit(`b${i}`, 'inf', 'blue', i, 0));
  const state = scenario([...army, unit('d', 'tank', 'red', 17, 11)], { credits: { blue: 100, red: 0 } });
  assert.match(buyProblem(state, 'blue', 'inf'), /maximum/);
});

test('un état réseau malformé est rejeté', () => {
  const game = started();
  assert.ok(!isValidState(null));
  assert.ok(!isValidState({ ...game, phase: 'autre' }));
  assert.ok(!isValidState({ ...game, rules: undefined }), 'partie aux anciennes règles');
  assert.ok(!isValidState({ ...game, units: [{ ...game.units[0], hp: 99 }] }));
  assert.ok(!isValidState({ ...game, units: [{ ...game.units[0], type: '<img>' }] }));
  assert.ok(!isValidState({ ...game, units: [{ ...game.units[0], x: 99 }] }));
  assert.ok(!isValidState({ ...game, credits: { blue: -5, red: 0 } }));
  assert.ok(!isValidState({ ...game, owners: { '0,0': 'blue' } }));
  assert.ok(!isValidState({ ...game, owners: { '4,2': 'vert' } }));
  const { credits, ...old } = game;
  assert.ok(!isValidState(old), 'état d’une ancienne version');
});

// ---- Brouillard de guerre ----

const ids = (units) => units.map((u) => u.id).sort();

test('un ennemi n’est connu que s’il est dans le champ de vision', () => {
  const foe = (x) => unit('e', 'inf', 'red', x, 0);
  const spotted = (type, x) =>
    ids(visibleUnits(scenario([unit('a', type, 'blue', 5, 0), foe(x)]), 'blue')).includes('e');
  for (const [type, spec] of Object.entries(UNITS)) {
    assert.ok(spotted(type, 5 + spec.vision), `${type} à ${spec.vision}`);
    assert.ok(!spotted(type, 5 + spec.vision + 1), `${type} à ${spec.vision + 1}`);
  }
  const others = ['inf', 'tank', 'arty'].map((t) => UNITS[t].vision);
  assert.ok(UNITS.recon.vision >= 2 * Math.max(...others), 'l’éclaireur voit bien plus loin');
});

test('le QG et les bases tenues surveillent leurs abords, et tout renfort arrive en vue', () => {
  assert.ok(HQ_VISION >= HQ_SPAWN_RADIUS);
  const far = unit('a', 'inf', 'blue', 17, 0);
  const state = scenario([far, unit('e', 'tank', 'red', 2, 5), unit('f', 'tank', 'red', 3, 5)]);
  assert.deepEqual(ids(visibleUnits(state, 'blue')), ['a', 'e']);
  for (const o of OBJECTIVES.filter((spot) => spot.tile === 'B')) {
    assert.ok(TERRAIN.B.vision >= TERRAIN.B.spawnRadius);
    const held = { ...state, owners: { [`${o.x},${o.y}`]: 'blue' } };
    assert.ok(sees(held, 'blue', { x: o.x + 1, y: o.y }));
    for (const type of Object.keys(UNITS)) {
      const seen = visibleCells(held, 'blue');
      assert.ok(spawnCells(held, 'blue', type).every((c) => seen.has(`${c.x},${c.y}`)));
    }
  }
});

test('en fin de partie tout est dévoilé', () => {
  const state = scenario([unit('a', 'arty', 'blue', 0, 0), unit('e', 'tank', 'red', 17, 11)]);
  assert.equal(visibleUnits(state, 'blue').length, 1);
  const over = applyAction(state, { type: 'resign' }, 'red');
  assert.equal(visibleUnits(over, 'blue').length, 2);
});

test('l’artillerie a besoin d’un éclaireur pour tirer', () => {
  const blind = scenario([unit('g', 'arty', 'blue', 13, 3), unit('d', 'inf', 'red', 16, 3)]);
  assert.equal(targets(blind, blind.units[0]).length, 0);
  assert.throws(() => applyAction(blind, { type: 'attack', id: 'g', target: 'd' }, 'blue'), /impossible/);
  const spotter = scenario([...blind.units, unit('s', 'recon', 'blue', 13, 7)]);
  assert.deepEqual(ids(targets(spotter, spotter.units[0])), ['d']);
});

test('un ennemi caché ne bloque pas les cases proposées, un ennemi repéré si', () => {
  // Le char voit à 2 cases ; l'ennemi est à 4.
  const hidden = scenario([unit('t', 'tank', 'blue', 12, 11), unit('e', 'inf', 'red', 16, 11)]);
  assert.ok(has(reachable(hidden, hidden.units[0]), 16, 11), 'la case ne trahit pas sa présence');
  const seen = scenario([...hidden.units, unit('s', 'recon', 'blue', 12, 10)]);
  assert.ok(!has(reachable(seen, seen.units[0]), 16, 11));
});

test('embuscade : l’unité s’arrête devant l’ennemi caché et ne peut plus agir', () => {
  const state = scenario([unit('t', 'tank', 'blue', 12, 11), unit('e', 'inf', 'red', 16, 11)]);
  const after = applyAction(state, { type: 'move', id: 't', x: 17, y: 11 }, 'blue');
  const tank = unitById(after, 't');
  assert.equal(tank.y, 11);
  assert.equal(tank.x, 15);
  assert.ok(tank.moved && tank.attacked);
  assert.equal(targets(after, tank).length, 0);
  assert.ok(logFor(after, 'blue').some((l) => l.startsWith('Embuscade')));
});

test('après une embuscade on ne finit jamais sur un allié', () => {
  // L'artillerie (vue 1) est à 2 cases de l'ennemi : il reste caché derrière elle.
  const state = scenario([
    unit('t', 'tank', 'blue', 11, 11), unit('a', 'arty', 'blue', 13, 11), unit('e', 'inf', 'red', 15, 11),
  ]);
  const after = applyAction(state, { type: 'move', id: 't', x: 16, y: 11 }, 'blue');
  const tank = unitById(after, 't');
  assert.deepEqual([tank.x, tank.y], [14, 11]);
  assert.equal(new Set(after.units.map((u) => `${u.x},${u.y}`)).size, after.units.length);
});

test('le journal ne révèle pas ce que l’adversaire ne voit pas', () => {
  const base = scenario(
    [unit('i', 'inf', 'blue', 3, 2), unit('d', 'tank', 'red', 17, 11)],
    { credits: { blue: 20, red: 0 } },
  );
  let state = applyAction(base, { type: 'move', id: 'i', x: 4, y: 2 }, 'blue');
  state = applyAction(state, { type: 'buy', unit: 'inf', x: 1, y: 5 }, 'blue');
  state = end(end(state));
  const mine = logFor(state, 'blue').join(' | ');
  const theirs = logFor(state, 'red').join(' | ');
  assert.match(mine, /capturent/);
  assert.match(mine, /Renfort/);
  assert.match(mine, /recevez 5/);
  assert.doesNotMatch(theirs, /capturent|Renfort|crédits/);

  // Un objectif perdu est signalé à son ancien propriétaire, sans dire qui est là.
  const lost = scenario(
    [unit('e', 'inf', 'red', 5, 2), unit('d', 'tank', 'blue', 17, 11)],
    { turn: 'red', owners: { '4,2': 'blue' } },
  );
  const taken = applyAction(lost, { type: 'move', id: 'e', x: 4, y: 2 }, 'red');
  assert.ok(logFor(taken, 'blue').includes('Vous avez perdu un objectif : dépôt.'));
  assert.doesNotMatch(logFor(taken, 'blue').join(), /capturent/);
});

test('un tir venu du brouillard n’indique pas qui a tiré', () => {
  const state = scenario([
    unit('g', 'arty', 'blue', 13, 3), unit('s', 'recon', 'blue', 13, 7), unit('d', 'tank', 'red', 16, 3),
  ]);
  const after = applyAction(state, { type: 'attack', id: 'g', target: 'd' }, 'blue');
  assert.match(logFor(after, 'red').at(-1), /hors de vue : votre char perd/);
  assert.doesNotMatch(logFor(after, 'red').join(), /Artillerie/);
  assert.match(logFor(after, 'blue').at(-1), /Artillerie \(Bleus\) frappe/);
  assert.ok(isValidState(after));
});
