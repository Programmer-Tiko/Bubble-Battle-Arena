import { describe, expect, it } from "vitest";
import type { GameState, MovementInput } from "@bubble/shared";
import { Game } from "../src/index.js";

const idle: MovementInput = { up: false, down: false, left: false, right: false };
function fixture(): { game: Game; state: GameState } {
  const game = new Game(["a", "b"], { seed: 1, indestructibleDensity: 0, destructibleDensity: 0 }, { timestepSeconds: 0.1 });
  // Arrange specific tile layouts and player locations; assertions use public snapshots.
  const state = (game as unknown as { state: GameState }).state;
  state.players[0].x = 5.5 * state.map.tileSize; state.players[0].y = 5.5 * state.map.tileSize;
  state.players[1].x = 6.5 * state.map.tileSize; state.players[1].y = 5.5 * state.map.tileSize;
  return { game, state };
}
function steps(game: Game, count: number): void { for (let i = 0; i < count; i++) game.step(); }

describe("bombs", () => {
  it("lets every player overlapping at placement fully exit, then blocks re-entry", () => {
    const { game, state } = fixture(), size = state.map.tileSize;
    // The second player's centre is outside the bomb tile but its body overlaps.
    state.players[1].x = 6 * size + 5;
    expect(game.placeBomb("a")).toBe(true);
    game.setInput("a", { ...idle, left: true }); game.setInput("b", { ...idle, right: true });
    game.step();
    expect(game.getSnapshot().players[1].x).toBeGreaterThan(6 * size + 10);
    steps(game, 3);
    expect(game.getSnapshot().players[0].x).toBeLessThanOrEqual(5 * size - 10);
    game.setInput("a", { ...idle, right: true }); game.setInput("b", { ...idle, left: true });
    steps(game, 5);
    expect(game.getSnapshot().players[0].x).toBe(5 * size - 10);
    expect(game.getSnapshot().players[1].x).toBe(6 * size + 10);
  });
  it("keeps escape permission through partial overlap even after the centre leaves the tile", () => {
    const { game, state } = fixture(), size = state.map.tileSize;
    game.placeBomb("a"); game.setInput("a", { ...idle, right: true }); steps(game, 2);
    expect(game.getSnapshot().players[0].x).toBe(6 * size + 4);
    game.setInput("a", { ...idle, left: true }); game.step();
    expect(game.getSnapshot().players[0].x).toBe(6 * size - 6);
    game.setInput("a", { ...idle, right: true }); steps(game, 2);
    expect(game.getSnapshot().players[0].x).toBe(6 * size + 14);
    game.setInput("a", { ...idle, left: true }); game.step();
    expect(game.getSnapshot().players[0].x).toBe(6 * size + 10);
  });
  it.each([false, true])("blocks another player with normal or forced movement (slide=%s)", slide => {
    const { game, state } = fixture(), size = state.map.tileSize;
    state.players[1].x = 7.5 * size;
    game.placeBomb("a");
    const left = { ...idle, left: true };
    game.setInput("b", left); if (slide) state.players[1].slide = left;
    steps(game, 6);
    expect(game.getSnapshot().players[1].x).toBe(6 * size + 10);
    if (slide) expect(game.getSnapshot().players[1].slide).toBeNull();
  });
  it("allows an overlapping forced slide to clear the bomb before blocking a return", () => {
    const { game, state } = fixture(), size = state.map.tileSize;
    game.placeBomb("a"); state.players[0].slide = { ...idle, right: true };
    steps(game, 4); expect(game.getSnapshot().players[0].x).toBeGreaterThan(6 * size + 10);
    state.players[0].slide = { ...idle, left: true }; steps(game, 3);
    expect(game.getSnapshot().players[0].x).toBe(6 * size + 10);
    expect(game.getSnapshot().players[0].slide).toBeNull();
  });
  it("clears escape bookkeeping when a bomb is removed", () => {
    const { game, state } = fixture(); game.placeBomb("a");
    const bookkeeping = (game as unknown as { bombEscape: Map<number, Set<string>> }).bombEscape;
    expect(bookkeeping.size).toBe(1);
    state.bombs = []; game.step(); expect(bookkeeping.size).toBe(0);
  });
  it("blocks high-speed and boot-boosted diagonal movement while allowing sliding along the boundary", () => {
    const game = new Game(["a", "b"], { seed: 1, indestructibleDensity: 0, destructibleDensity: 0 }, { speed: 1000, timestepSeconds: .1 });
    const state = (game as unknown as { state: GameState }).state, size = state.map.tileSize;
    state.players[0].x = 5.5 * size; state.players[0].y = 5.5 * size;
    state.players[1].x = 3.5 * size; state.players[1].y = 5.5 * size; state.players[1].boots = 3;
    game.placeBomb("a"); game.setInput("b", { ...idle, right: true, down: true }); game.step();
    const p = game.getSnapshot().players[1];
    expect(p.x).toBe(5 * size - 10); expect(p.y).toBeGreaterThan(5 * size);
  });
  it("restores passage after detonation and keeps escape bookkeeping out of snapshots", () => {
    const { game, state } = fixture(), size = state.map.tileSize;
    state.players[1].x = 7.5 * size;
    game.placeBomb("a");
    expect(Object.keys(game.getSnapshot().bombs[0]).sort()).toEqual(["id", "ownerId", "range", "remainingSeconds", "x", "y"]);
    game.setInput("b", { ...idle, left: true }); steps(game, 6);
    expect(game.getSnapshot().players[1].x).toBe(6 * size + 10);
    game.setInput("b", idle); state.players[1].y = 3.5 * size;
    state.bombs[0].remainingSeconds = .1; game.step();
    expect(game.getSnapshot().bombs).toHaveLength(0);
    steps(game, 3); state.players[1].y = 5.5 * size;
    game.setInput("b", { ...idle, left: true }); game.step();
    expect(game.getSnapshot().players[1].x).toBeLessThan(6 * size + 10);
  });
  it("detonates after three seconds in a five-tile cross", () => {
    const { game } = fixture();
    expect(game.placeBomb("a")).toBe(true);
    expect(game.placeBomb("a")).toBe(false);
    steps(game, 29);
    expect(game.getSnapshot().bombs).toHaveLength(1);
    steps(game, 1);
    const snapshot = game.getSnapshot();
    expect(snapshot.bombs).toHaveLength(0);
    expect(snapshot.explosions.map(e => `${e.x},${e.y}`).sort()).toEqual(["4,5", "5,4", "5,5", "5,6", "6,5"]);
    steps(game, 3);
    expect(game.getSnapshot().explosions).toHaveLength(0);
  });
  it("blocks blasts on indestructible walls and destroys destructible walls without propagating past them", () => {
    const { game, state } = fixture();
    state.map.tiles[5][6].type = "indestructible";
    state.map.tiles[5][4].type = "destructible";
    game.upgradeBomb("a", "range");
    game.placeBomb("a"); steps(game, 30);
    const snapshot = game.getSnapshot();
    expect(snapshot.map.tiles[5][6].type).toBe("indestructible");
    expect(snapshot.map.tiles[5][4].type).toBe("floor");
    expect(snapshot.explosions.some(e => e.x === 6 && e.y === 5)).toBe(false);
    expect(snapshot.explosions.some(e => e.x === 4 && e.y === 5)).toBe(true);
    expect(snapshot.explosions.some(e => e.x === 3 && e.y === 5)).toBe(false);
  });
  it("chains another player's bomb before its fuse expires", () => {
    const { game } = fixture();
    game.placeBomb("a"); steps(game, 10); game.placeBomb("b"); steps(game, 20);
    expect(game.getSnapshot().bombs).toHaveLength(0);
    expect(game.getSnapshot().explosions.some(e => e.x === 7 && e.y === 5)).toBe(true);
  });
  it("applies capacity and range upgrades within configured caps", () => {
    const { game, state } = fixture();
    game.upgradeBomb("a", "capacity"); game.upgradeBomb("a", "range");
    expect(game.placeBomb("a")).toBe(true);
    state.players[0].x += state.map.tileSize;
    expect(game.placeBomb("a")).toBe(true);
    state.players[0].x += state.map.tileSize;
    expect(game.placeBomb("a")).toBe(false);
    expect(game.getSnapshot().bombs.every(b => b.range === 2)).toBe(true);
    game.setInput("a", idle);
  });
  it("traps the owner and another player in the blast and blocks their actions", () => {
    const { game } = fixture();
    game.placeBomb("a"); steps(game, 30);
    const hit = game.getSnapshot();
    expect(hit.players.map(p => p.status)).toEqual(["trapped", "trapped"]);
    expect(game.placeBomb("a")).toBe(false);
    game.setInput("a", { ...idle, right: true });
    steps(game, 1);
    expect(game.getSnapshot().players[0].x).toBe(hit.players[0].x);
  });

});
