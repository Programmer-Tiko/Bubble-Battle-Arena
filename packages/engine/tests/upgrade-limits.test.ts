import { describe, expect, it } from "vitest";
import type { GameState, ItemType } from "@bubble/shared";
import { Game, movePlayer } from "../src/index.js";

function fixture() {
  const game = new Game(["a", "b"], { seed: 9, indestructibleDensity: 0, destructibleDensity: 0 }, { speed: 0 }, { fuseSeconds: 1000 });
  const state = (game as unknown as { state: GameState }).state;
  const p = state.players[0]; p.x = 5.5 * 32; p.y = 5.5 * 32;
  return { game, state, p };
}
function pickups(state: GameState, type: ItemType, quantity: number) {
  state.items.push({ id: 10000 + state.items.length, type, kind: "pickup", active: true, x: 5, y: 5, quantity });
}

describe("uncapped upgrades and bounded elimination drops", () => {
  it("collects nine capacity and range upgrades and places the corresponding eleven bombs", () => {
    const { game, state } = fixture();
    pickups(state, "capacity", 10); pickups(state, "range", 10); game.step();
    expect(game.getSnapshot().players[0]).toMatchObject({ capacityUpgrades: 10, rangeUpgrades: 10 });
    for (let x = 2; x < 13; x++) { state.players[0].x = (x + .5) * 32; expect(game.placeBomb("a")).toBe(true); }
    state.players[0].x = 13.5 * 32; expect(game.placeBomb("a")).toBe(false);
    expect(game.getSnapshot().bombs).toHaveLength(11);
    expect(game.getSnapshot().bombs.every(b => b.range === 11)).toBe(true);
  });
  it("bounds large explosions at map edges and walls", () => {
    const { game, state } = fixture(); pickups(state, "range", 1000); game.step();
    state.players[0].x = 2.5 * 32; state.players[0].y = 2.5 * 32;
    state.map.tiles[2][5].type = "indestructible";
    expect(game.placeBomb("a")).toBe(true); state.bombs[0].remainingSeconds = .001; game.step();
    expect(state.explosions.some(e => e.x === 4 && e.y === 2)).toBe(true);
    expect(state.explosions.some(e => e.x >= 5 && e.y === 2)).toBe(false);
    expect(state.explosions.every(e => e.x >= 0 && e.y >= 0 && e.x < state.map.width && e.y < state.map.height)).toBe(true);
    expect(state.explosions.length).toBeLessThan(2 * (state.map.width + state.map.height));
  });
  it("keeps an explicitly configured cap and leaves excess stacked pickups", () => {
    const game = new Game(["a"], { seed: 9, indestructibleDensity: 0, destructibleDensity: 0 }, { speed: 0 }, { maxCapacity: 3, maxRange: 2 });
    const state = (game as unknown as { state: GameState }).state;
    state.players[0].x = 5.5 * 32; state.players[0].y = 5.5 * 32;
    pickups(state, "capacity", 5); pickups(state, "range", 5); game.step();
    expect(state.players[0]).toMatchObject({ capacityUpgrades: 2, rangeUpgrades: 1 });
    expect(state.items.find(i => i.type === "capacity")?.quantity).toBe(3);
    expect(state.items.find(i => i.type === "range")?.quantity).toBe(4);
  });
  it("stacks boots and triple-digit consumables, spends one charge, and keeps five slots", () => {
    const { game, state } = fixture(); pickups(state, "boots", 30); pickups(state, "banana", 60); pickups(state, "slowdown", 25); game.step();
    expect(state.players[0].boots).toBe(30);
    expect(state.players[0].inventory).toEqual([{ type: "banana", charges: 120 }, { type: "slowdown", charges: 125 }, null, null, null]);
    expect(game.useItem("a", 0)).toBe(true); expect(state.players[0].inventory[0]?.charges).toBe(119);
    expect(() => game.useItem("a", 5)).toThrow();
  });
  it("stops extreme movement at walls and bombs", () => {
    const { state, p } = fixture(); const input = { up: false, down: false, left: false, right: true };
    state.map.tiles[5][8].type = "destructible";
    const wall = movePlayer(p, input, state.map, { speed: 100000, timestepSeconds: 1, playerRadius: 10 });
    expect(wall.x).toBe(8 * 32 - 10);
    state.map.tiles[5][8].type = "floor";
    const bomb = movePlayer(p, input, state.map, { speed: 100000, timestepSeconds: 1, playerRadius: 10 }, [{ x: 7, y: 5 }]);
    expect(bomb.x).toBe(7 * 32 - 10);
  });
  it("preserves huge eliminated quantities with bounded item objects", () => {
    const { game, state } = fixture();
    for (const tile of state.map.tiles.flat()) if (tile.type === "floor" && !(tile.x === 10 && tile.y === 10)) tile.type = "indestructible";
    const p = state.players[0]; p.boots = 1000000; p.capacityUpgrades = 1000000; p.rangeUpgrades = 1000000;
    p.inventory[0] = { type: "banana", charges: 1000000 }; p.inventory[1] = { type: "slowdown", charges: 1000000 };
    p.status = "trapped"; p.trappedSeconds = .001; game.step();
    expect(state.items).toHaveLength(5);
    for (const type of ["boots", "capacity", "range", "banana", "slowdown"] as const) expect(state.items.find(i => i.type === type)?.quantity).toBe(1000000);
    expect(state.items.every(i => state.map.tiles[i.y][i.x].type === "floor")).toBe(true);
    expect(state.players[0].inventory).toEqual([null, null, null, null, null]);
  });
});
