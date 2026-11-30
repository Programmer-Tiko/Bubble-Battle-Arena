import { describe, expect, it } from "vitest";
import { Game } from "../src/index.js";
import type { GameState } from "@bubble/shared";

function fixture(boots = 0, loot = false) {
  const game = new Game(["a"], { seed: 1, indestructibleDensity: 0, destructibleDensity: 0 }, { timestepSeconds: .1 });
  const internal = game as unknown as { state: GameState; hiddenLoot: Map<number, string> };
  const state = internal.state, player = state.players[0], size = state.map.tileSize;
  player.x = 5.5 * size; player.y = 6.5 * size; player.boots = boots;
  state.map.tiles[5][5].type = "destructible";
  if (loot) internal.hiddenLoot.set(5 * state.map.width + 5, "capacity");
  state.bombs.push({ id: 42, ownerId: "a", x: 6, y: 5, range: 1, remainingSeconds: .2 });
  game.setInput("a", { up: true, down: false, left: false, right: false });
  return { game, state, size };
}

describe("movement beside an exploding crate", () => {
  it.each([{ boots: 0, loot: false }, { boots: 100, loot: false }, { boots: 0, loot: true }])("blocks held movement until the destroying blast expires ($boots boots, loot $loot)", ({ boots, loot }) => {
    const { game, state, size } = fixture(boots, loot);
    game.step();
    expect(state.players[0].status).toBe("alive");
    expect(state.map.tiles[5][5].type).toBe("destructible");
    game.step();
    expect(state.map.tiles[5][5].type).toBe("floor");
    expect(state.explosions.filter(e => e.x === 5 && e.y === 5).map(e => e.id)).toEqual([42]);
    expect(state.explosions.some(e => e.x === 5 && e.y === 6)).toBe(false);
    expect(state.players[0].status).toBe("alive");
    if (loot) expect(state.items.some(item => item.type === "capacity" && item.x === 5 && item.y === 5)).toBe(true);
    while (state.explosions.some(e => e.id === 42 && e.x === 5 && e.y === 5)) {
      game.step();
      expect(state.players[0].status).toBe("alive");
      expect(state.players[0].y).toBeGreaterThanOrEqual(6 * size + 10);
    }
    game.step();
    expect(state.players[0].y).toBeLessThan(6 * size + 10);
    expect(state.players[0].status).toBe("alive");
  });
  it("still traps a player directly in the blast", () => {
    const { game, state, size } = fixture();
    state.players[0].x = 6.5 * size; state.players[0].y = 6.5 * size;
    game.setInput("a", { up: false, down: false, left: false, right: false });
    game.step(); game.step();
    expect(state.explosions.some(e => e.id === 42 && e.x === 6 && e.y === 6)).toBe(true);
    expect(state.players[0].status).toBe("trapped");
  });
  it("lets a player whose body overlaps the new blocker move out", () => {
    const { game, state, size } = fixture();
    state.players[0].y = 6 * size + 5;
    game.setInput("a", { up: false, down: false, left: false, right: false });
    game.step(); game.step();
    expect(state.players[0].status).toBe("alive");
    game.setInput("a", { up: false, down: true, left: false, right: false });
    game.step();
    expect(state.players[0].y).toBeGreaterThan(6 * size + 5);
    expect(state.players[0].status).toBe("alive");
  });
  it("does not extend the blocker for a later blast and still applies its damage", () => {
    const { game, state } = fixture(20);
    state.bombs.push({ id: 43, ownerId: "a", x: 4, y: 5, range: 1, remainingSeconds: .4 });
    for (let i = 0; i < 5; i++) game.step();
    expect(state.players[0].status).toBe("alive");
    expect(state.explosions.some(e => e.id === 43 && e.x === 5 && e.y === 5)).toBe(true);
    game.step();
    expect(state.players[0].status).toBe("trapped");
  });
});
