import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HEIGHT, HQ, MAP, TURN_LIMIT, WIDTH,
  applyAction, createGame, forecast, isValidState, reachable, targets, unitById,
} from '../js/engine.js';

const unit = (id, type, owner, x, y, hp = 10) =>
  ({ id, type, owner, x, y, hp, moved: false, attacked: false });
const scenario = (units, extra = {}) => ({ ...createGame(), units, ...extra });
const has = (cells, x, y) => cells.some((c) => c.x === x && c.y === y);

test('la carte est rectangulaire, symétrique et les QG sont en place', () => {
  assert.equal(MAP.length, HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    assert.equal(MAP[y].length, WIDTH);
    for (let x = 0; x < WIDTH; x += 1) assert.equal(MAP[y][x], MAP[HEIGHT - 1 - y][WIDTH - 1 - x]);
  }
  for (const { x, y } of Object.values(HQ)) assert.equal(MAP[y][x], 'H');
});

test('la position de départ est équitable et sur des cases praticables', () => {
  const game = createGame();
  assert.ok(isValidState(game));
  assert.equal(game.units.length, 12);
  assert.equal(new Set(game.units.map((u) => `${u.x},${u.y}`)).size, 12);
  for (const u of game.units) assert.ok(!'wm'.includes(MAP[u.y][u.x]), `${u.id} mal placé`);
  // Aucune attaque possible au premier tour.
  for (const u of game.units.filter((u) => u.owner === 'blue')) {
    for (const cell of [{ x: u.x, y: u.y }, ...reachable(game, u)]) {
      const moved = { ...u, ...cell, moved: cell.x !== u.x || cell.y !== u.y };
      assert.equal(targets(game, moved).length, 0);
    }
  }
});

test('les véhicules ne franchissent ni eau ni montagne', () => {
  const state = scenario([unit('t', 'tank', 'blue', 4, 3)]);
  const cells = reachable(state, state.units[0]);
  assert.ok(!has(cells, 4, 2), 'montagne');
  const inf = scenario([unit('i', 'inf', 'blue', 4, 3)]);
  assert.ok(has(reachable(inf, inf.units[0]), 4, 2));
  assert.ok(cells.every((c) => !'wm'.includes(MAP[c.y][c.x])));
});

test('on ne traverse pas un ennemi et on ne s’arrête pas sur un allié', () => {
  const state = scenario([
    unit('i', 'inf', 'blue', 0, 0), unit('a', 'inf', 'blue', 0, 1), unit('e', 'inf', 'red', 1, 0),
  ]);
  const cells = reachable(state, state.units[0]);
  assert.ok(!has(cells, 1, 0) && !has(cells, 0, 1));
  assert.ok(has(cells, 0, 2), 'passage à travers un allié');
});

test('les dégâts dépendent des PV et du terrain, avec riposte au contact', () => {
  const full = scenario([unit('a', 'tank', 'blue', 8, 3), unit('d', 'tank', 'red', 9, 3)]);
  assert.deepEqual(forecast(full.units[0], full.units[1]), { dealt: 5, taken: 3 });
  const after = applyAction(full, { type: 'attack', id: 'a', target: 'd' }, 'blue');
  assert.equal(unitById(after, 'd').hp, 5);
  assert.equal(unitById(after, 'a').hp, 7);
  assert.equal(unitById(full, 'd').hp, 10, 'l’état précédent reste intact');
  assert.throws(() => applyAction(after, { type: 'attack', id: 'a', target: 'd' }, 'blue'));
  assert.throws(() => applyAction(after, { type: 'move', id: 'a', x: 8, y: 4 }, 'blue'));
});

test('l’artillerie tire à distance, sans riposte et pas après un déplacement', () => {
  const state = scenario([unit('g', 'arty', 'blue', 7, 3), unit('d', 'inf', 'red', 9, 3), unit('n', 'inf', 'red', 7, 2)]);
  assert.deepEqual(targets(state, state.units[0]).map((u) => u.id), ['d']);
  assert.equal(forecast(state.units[0], state.units[1]).taken, 0);
  const moved = applyAction(state, { type: 'move', id: 'g', x: 7, y: 4 }, 'blue');
  assert.equal(targets(moved, unitById(moved, 'g')).length, 0);
});

test('seul le joueur actif agit, et le tour passe', () => {
  const game = createGame();
  assert.throws(() => applyAction(game, { type: 'end' }, 'red'));
  assert.throws(() => applyAction(game, { type: 'move', id: 'r0', x: 9, y: 5 }, 'blue'));
  const next = applyAction(game, { type: 'end' }, 'blue');
  assert.equal(next.turn, 'red');
  assert.equal(next.version, 1);
});

test('détruire la dernière unité adverse donne la victoire', () => {
  const state = scenario([unit('a', 'tank', 'blue', 8, 3), unit('d', 'inf', 'red', 9, 3, 1)]);
  const end = applyAction(state, { type: 'attack', id: 'a', target: 'd' }, 'blue');
  assert.equal(end.winner, 'blue');
  assert.throws(() => applyAction(end, { type: 'end' }, 'blue'));
});

test('le QG est pris si l’infanterie y survit un tour adverse', () => {
  const { x, y } = HQ.red;
  let state = scenario([unit('i', 'inf', 'blue', x - 1, y), unit('d', 'tank', 'red', 0, 0)]);
  state = applyAction(state, { type: 'move', id: 'i', x, y }, 'blue');
  state = applyAction(state, { type: 'end' }, 'blue');
  assert.equal(state.winner, null);
  state = applyAction(state, { type: 'end' }, 'red');
  assert.equal(state.winner, 'blue');
});

test('la limite de tours départage aux points de vie', () => {
  const state = scenario(
    [unit('a', 'tank', 'blue', 0, 0, 4), unit('d', 'tank', 'red', 11, 7, 9)],
    { turnNumber: TURN_LIMIT, turn: 'red' },
  );
  const end = applyAction(state, { type: 'end' }, 'red');
  assert.equal(end.winner, 'red');
  assert.ok(isValidState(end));
});

test('les villes soignent et l’abandon est possible hors de son tour', () => {
  const state = scenario([unit('a', 'inf', 'blue', 0, 0), unit('d', 'inf', 'red', 1, 1, 5)]);
  assert.equal(MAP[1][1], 'c');
  assert.equal(unitById(applyAction(state, { type: 'end' }, 'blue'), 'd').hp, 7);
  assert.equal(applyAction(state, { type: 'resign' }, 'red').winner, 'blue');
});

test('un état réseau malformé est rejeté', () => {
  const game = createGame();
  assert.ok(!isValidState(null));
  assert.ok(!isValidState({ ...game, units: [{ ...game.units[0], type: '<img>' }] }));
  assert.ok(!isValidState({ ...game, units: [{ ...game.units[0], x: 99 }] }));
});
