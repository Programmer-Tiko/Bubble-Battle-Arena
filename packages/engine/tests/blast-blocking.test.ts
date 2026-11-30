import { describe, expect, it } from "vitest";
import { Game } from "../src/index.js";
import type { GameState } from "@bubble/shared";

function setup(loot = false) {
  const game = new Game(["a", "b"], { seed: 1, indestructibleDensity: 0, destructibleDensity: 0 }, { timestepSeconds: 0.1 });
  const internal = game as unknown as { state: GameState; hiddenLoot: Map<number, string> };
  const state = internal.state;
  state.players[0].x = 2.5 * state.map.tileSize; state.players[0].y = 2.5 * state.map.tileSize;
  state.players[1].x = 8.5 * state.map.tileSize; state.players[1].y = 5.5 * state.map.tileSize;
  state.map.tiles[5][7].type = "destructible";
  if (loot) internal.hiddenLoot.set(5 * state.map.width + 7, "boots");
  return { game, state };
}
const bomb = (id: number, x: number, y: number, remainingSeconds = 0.1, range = 12) => ({ id, ownerId: "a", x, y, remainingSeconds, range });
const hit = (state: GameState, x: number, y: number) => state.explosions.some(e => e.x === x && e.y === y);

describe("blast blocking across a tick", () => {
  it.each([false, true])("stops a long single blast at a crate (hidden loot: %s)", loot => {
    const { game, state } = setup(loot); state.bombs.push(bomb(1, 4, 5)); game.step();
    expect(hit(state, 7, 5)).toBe(true); expect(hit(state, 8, 5)).toBe(false);
    expect(state.players[1].status).toBe("alive");
    expect(state.items.some(i => i.x === 7 && i.y === 5)).toBe(loot);
  });
  it.each([false, true])("keeps the crate solid for simultaneous bombs regardless of order (%s)", reverse => {
    const { game, state } = setup();
    const bombs = [bomb(1, 7, 3, .1, 2), bomb(2, 4, 5)];
    state.bombs.push(...(reverse ? bombs.reverse() : bombs)); game.step();
    expect(hit(state, 7, 5)).toBe(true); expect(hit(state, 8, 5)).toBe(false);
    expect(state.players[1].status).toBe("alive");
  });
  it("keeps crates solid throughout a chain reaction", () => {
    const { game, state } = setup();
    state.bombs.push(bomb(1, 7, 3, .1, 3), bomb(2, 4, 5, 2), bomb(3, 4, 3, 2, 3)); game.step();
    expect(state.bombs).toHaveLength(0); expect(hit(state, 8, 5)).toBe(false); expect(state.players[1].status).toBe("alive");
  });
  it("allows a later blast through the destroyed crate", () => {
    const { game, state } = setup(); state.bombs.push(bomb(1, 7, 3, .1, 2), bomb(2, 4, 5, .2));
    game.step(); expect(state.players[1].status).toBe("alive"); game.step();
    expect(hit(state, 8, 5)).toBe(true); expect(state.players[1].status).toBe("trapped");
  });
  it("stops at stone and map boundaries", () => {
    const { game, state } = setup(); state.map.tiles[5][7].type = "indestructible"; state.bombs.push(bomb(1, 4, 5)); game.step();
    expect(hit(state, 7, 5)).toBe(false); expect(hit(state, 8, 5)).toBe(false);
    expect(state.explosions.every(e => e.x >= 0 && e.x < state.map.width && e.y >= 0 && e.y < state.map.height)).toBe(true);
    expect(state.players[1].status).toBe("alive");
  });
});
