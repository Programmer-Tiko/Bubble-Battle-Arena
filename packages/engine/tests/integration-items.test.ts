import { describe, expect, it, vi } from "vitest";
import type { GameState, GroundItem, MovementInput } from "@bubble/shared";
import { Game } from "../src/index.js";

const idle: MovementInput = { up: false, down: false, left: false, right: false };
const right = { ...idle, right: true };
function fixture() {
  const game = new Game(["a", "b"], { indestructibleDensity: 0, destructibleDensity: 0 }, { speed: 32, timestepSeconds: 0.25 }, { fuseSeconds: 100 });
  const state = (game as unknown as { state: GameState }).state;
  state.items = [];
  state.players[0].x = 5.5 * 32; state.players[0].y = 5.5 * 32;
  state.players[1].x = 10.5 * 32; state.players[1].y = 9.5 * 32;
  return { game, state, a: state.players[0] };
}
function add(state: GameState, type: GroundItem["type"], x = 5, y = 5, kind: GroundItem["kind"] = "pickup") {
  state.items.push({ id: 1000 + state.items.length, type, x, y, kind, active: true });
}
function steps(game: Game, count: number) { for (let i = 0; i < count; i++) game.step(); }

describe("items and inventory", () => {
  it("reveals a box's loot once during overlapping chain reactions and allows collection", () => {
    const { game, state } = fixture();
    const hidden = (game as unknown as { hiddenLoot: Map<number, GroundItem["type"]> }).hiddenLoot;
    state.map.tiles[5][6].type = "destructible";
    hidden.set(5 * state.map.width + 6, "boots");
    state.players[0].x = 2.5 * 32; state.players[0].y = 2.5 * 32;
    state.bombs.push({ id: 90, ownerId: "a", x: 5, y: 5, range: 2, remainingSeconds: .1 });
    state.bombs.push({ id: 91, ownerId: "b", x: 4, y: 5, range: 2, remainingSeconds: 10 });
    game.step();
    const snapshot = game.getSnapshot();
    expect(snapshot.map.tiles[5][6].type).toBe("floor");
    expect(snapshot.items.filter(item => item.x === 6 && item.y === 5).map(item => item.type)).toEqual(["boots"]);
    expect(new Set(snapshot.explosions.map(explosion => explosion.id))).toEqual(new Set([90, 91]));
    state.players[0].x = 6.5 * 32; state.players[0].y = 5.5 * 32;
    state.explosions = [];
    game.step();
    expect(game.getSnapshot().players[0].boots).toBe(1);
    expect(game.getSnapshot().items).toEqual([]);
  });
  it("leaves empty boxes and indestructible walls without drops", () => {
    const { game, state } = fixture();
    state.map.tiles[5][6].type = "destructible";
    state.map.tiles[5][4].type = "indestructible";
    state.bombs.push({ id: 90, ownerId: "a", x: 5, y: 5, range: 1, remainingSeconds: .1 });
    game.step();
    const snapshot = game.getSnapshot();
    expect(snapshot.map.tiles[5][6].type).toBe("floor");
    expect(snapshot.map.tiles[5][4].type).toBe("indestructible");
    expect(snapshot.items).toEqual([]);
  });
  it("never falls back to floor tiles when there are too few boxes", () => {
    const loot = (game: Game) => (game as unknown as { hiddenLoot: Map<number, GroundItem["type"]> }).hiddenLoot;
    const empty = new Game(["a"], { seed: 1, destructibleDensity: 0, indestructibleDensity: 0 });
    expect(loot(empty).size).toBe(0);
    let foundFew = false;
    for (let seed = 0; seed < 100 && !foundFew; seed++) {
      const game = new Game(["a"], { seed, width: 9, height: 9, destructibleDensity: .03, indestructibleDensity: 0 });
      const snapshot = game.getSnapshot(), boxes = snapshot.map.tiles.flat().filter(tile => tile.type === "destructible");
      if (boxes.length > 0 && boxes.length < 12) {
        foundFew = true;
        expect(loot(game).size).toBe(Math.round(boxes.length * .3));
        for (const key of loot(game).keys()) expect(snapshot.map.tiles[Math.floor(key / snapshot.map.width)][key % snapshot.map.width].type).toBe("destructible");
        expect(snapshot.items).toEqual([]);
      }
    }
    expect(foundFew).toBe(true);
  });
  it("places a reproducible, private item budget in distinct destructible boxes", () => {
    const make = (seed: number) => new Game(["a", "b", "c", "d", "e", "f", "g", "h"], { seed });
    const loot = (game: Game) => [...(game as unknown as { hiddenLoot: Map<number, GroundItem["type"]> }).hiddenLoot];
    const game = make(42), snapshot = game.getSnapshot(), hidden = loot(game);
    expect(snapshot.items).toEqual([]);
    expect(loot(make(42))).toEqual(hidden);
    expect(loot(make(43))).not.toEqual(hidden);
    expect(hidden.length).toBe(Math.round(snapshot.map.tiles.flat().filter(tile => tile.type === "destructible").length * .3));
    for (const [key] of hidden) expect(snapshot.map.tiles[Math.floor(key / snapshot.map.width)][key % snapshot.map.width].type).toBe("destructible");
    expect(JSON.stringify(snapshot)).not.toContain("hiddenLoot");
    expect(snapshot.map.tiles.flat().every(tile => Object.keys(tile).sort().join(",") === "type,x,y")).toBe(true);
  });
  it("approximates the requested item weights across seeded matches", () => {
    const counts = { boots: 0, capacity: 0, range: 0, banana: 0, slowdown: 0 };
    let total = 0;
    for (let seed = 0; seed < 120; seed++) {
      const game = new Game(["a", "b", "c", "d", "e", "f", "g", "h"], { seed });
      const hidden = (game as unknown as { hiddenLoot: Map<number, keyof typeof counts> }).hiddenLoot;
      const boxes = game.getSnapshot().map.tiles.flat().filter(tile => tile.type === "destructible").length;
      expect(hidden.size).toBe(Math.round(boxes * .3));
      for (const type of hidden.values()) { counts[type]++; total++; }
    }
    for (const [type, weight] of Object.entries({ boots: .20, capacity: .25, range: .25, banana: .15, slowdown: .15 })) {
      expect(Math.abs(counts[type as keyof typeof counts] / total - weight)).toBeLessThan(.025);
    }
  });
  it("reveals the item assigned by seeded generation when its box is bombed", () => {
    const game = new Game(["a"], { seed: 42 }, { timestepSeconds: .1 });
    const state = (game as unknown as { state: GameState }).state;
    const hidden = (game as unknown as { hiddenLoot: Map<number, GroundItem["type"]> }).hiddenLoot;
    const entry = [...hidden].map(([key, type]) => ({ x: key % state.map.width, y: Math.floor(key / state.map.width), type }))
      .flatMap(box => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ box, x: box.x + dx, y: box.y + dy })))
      .find(candidate => state.map.tiles[candidate.y]?.[candidate.x]?.type === "floor" && !state.players.some(p => Math.floor(p.x / 32) === candidate.box.x && Math.floor(p.y / 32) === candidate.box.y));
    expect(entry).toBeDefined();
    state.bombs.push({ id: 99, ownerId: "a", x: entry!.x, y: entry!.y, range: 1, remainingSeconds: .05 });
    game.step();
    expect(game.getSnapshot().items.filter(item => item.x === entry!.box.x && item.y === entry!.box.y).map(item => item.type)).toEqual([entry!.box.type]);
  });
  it("spreads hidden boots across eight spawn regions over reproducible maps", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const game = new Game(["a", "b", "c", "d", "e", "f", "g", "h"], { seed });
      const snapshot = game.getSnapshot(), width = snapshot.map.width;
      const hidden = (game as unknown as { hiddenLoot: Map<number, GroundItem["type"]> }).hiddenLoot;
      const boots = new Set([...hidden].filter(([, type]) => type === "boots").map(([key]) => key));
      const distances = snapshot.players.map(player => {
        const start = Math.floor(player.y / snapshot.map.tileSize) * width + Math.floor(player.x / snapshot.map.tileSize);
        const queue = [{ key: start, distance: 0 }], seen = new Set([start]);
        for (let i = 0; i < queue.length; i++) {
          const { key, distance } = queue[i];
          if (boots.has(key)) return distance;
          const x = key % width, y = Math.floor(key / width);
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy, next = ny * width + nx;
            const tile = snapshot.map.tiles[ny]?.[nx];
            if (tile && tile.type !== "indestructible" && !seen.has(next)) { seen.add(next); queue.push({ key: next, distance: distance + 1 }); }
          }
        }
        return Infinity;
      });
      expect(Math.max(...distances)).toBeLessThan(Infinity);
      expect(Math.max(...distances) - Math.min(...distances)).toBeLessThanOrEqual(20);
    }
  });
  it("randomizes elimination drop locations while preserving item quantities", () => {
    const random = vi.spyOn(globalThis.crypto, "getRandomValues");
    try {
      const drop = (value: number) => {
        random.mockImplementation(array => { (array as Uint32Array)[0] = value; return array; });
        const { game, state } = fixture();
        state.players[0].boots = 2; state.players[0].inventory[0] = { type: "banana", charges: 2 };
        state.players[0].status = "trapped"; state.players[0].trappedSeconds = .1; game.step();
        return game.getSnapshot().items;
      };
      const a = drop(0), b = drop(0xffffffff);
      expect(a.map(i => [i.type, i.kind]).sort()).toEqual(b.map(i => [i.type, i.kind]).sort());
      expect(a).toHaveLength(4); expect(b).toHaveLength(4);
      expect(a.map(i => [i.x, i.y])).not.toEqual(b.map(i => [i.x, i.y]));
    } finally { random.mockRestore(); }
  });
  it("starts with no visible items and detached snapshots", () => {
    const game = new Game(["a"]);
    const snapshot = game.getSnapshot();
    expect(snapshot.items).toEqual([]);
    snapshot.map.tiles[0][0].type = "floor";
    expect(game.getSnapshot().map.tiles[0][0].type).toBe("indestructible");
  });
  it("stacks boots additively and applies capacity and range pickups", () => {
    const { game, state } = fixture();
    add(state, "boots"); add(state, "boots"); add(state, "capacity"); add(state, "range"); game.step();
    let p = game.getSnapshot().players[0];
    expect([p.boots, p.capacityUpgrades, p.rangeUpgrades]).toEqual([2, 1, 1]);
    game.setInput("a", right); game.step();
    p = game.getSnapshot().players[0]; expect(p.x).toBeCloseTo(176 + 9.6);
    expect(game.placeBomb("a")).toBe(true);
    expect(game.getSnapshot().bombs[0].range).toBe(2);
    state.players[0].x += 32;
    expect(game.placeBomb("a")).toBe(true);
  });
  it("stacks consumables in five slots, consumes charges and rejects invalid use", () => {
    const { game, state } = fixture();
    add(state, "banana"); add(state, "banana"); add(state, "slowdown"); game.step();
    expect(game.getSnapshot().players[0].inventory).toEqual([{ type: "banana", charges: 4 }, { type: "slowdown", charges: 5 }, null, null, null]);
    expect(game.useItem("a", 0)).toBe(true); expect(game.useItem("a", 0)).toBe(false);
    expect(game.getSnapshot().players[0].inventory[0]?.charges).toBe(3);
    expect(() => game.useItem("a", 5)).toThrow();
    state.players[0].status = "trapped"; expect(game.useItem("a", 1)).toBe(false);
  });
  it("arms only after the owner leaves, then can be triggered by the owner", () => {
    const { game, state } = fixture(); add(state, "slowdown"); game.step();
    expect(game.useItem("a", 0)).toBe(true); game.step();
    expect(game.getSnapshot().items[0].active).toBe(false);
    game.setInput("a", right); steps(game, 3);
    expect(game.getSnapshot().items[0].active).toBe(true);
    game.setInput("a", { ...idle, left: true }); steps(game, 2);
    expect(game.getSnapshot().items).toHaveLength(0);
    expect(game.getSnapshot().players[0].slowSeconds).toBe(10);
  });
  it("allows another player to trigger an armed trap and frees an emptied slot", () => {
    const { game, state } = fixture(); add(state, "banana"); game.step();
    state.players[0].inventory[0]!.charges = 1;
    expect(game.useItem("a", 0)).toBe(true);
    expect(game.getSnapshot().players[0].inventory[0]).toBeNull();
    game.setInput("a", right); steps(game, 3);
    state.players[1].x = 5.5 * 32; state.players[1].y = 5.5 * 32;
    game.setInput("b", right); game.step();
    expect(game.getSnapshot().items).toHaveLength(0);
    expect(game.getSnapshot().players[1].slide).toEqual(right);
  });
  it("slows to half base speed for ten seconds, then restores boots speed", () => {
    const { game, state } = fixture(); add(state, "boots"); game.step(); add(state, "slowdown", 5, 5, "hazard"); game.step();
    game.setInput("a", right); const start = game.getSnapshot().players[0].x; game.step();
    expect(game.getSnapshot().players[0].x - start).toBeCloseTo(4);
    steps(game, 39); expect(game.getSnapshot().players[0].slowSeconds).toBe(0);
    const before = game.getSnapshot().players[0].x; game.setInput("a", { ...idle, left: true }); game.step();
    expect(before - game.getSnapshot().players[0].x).toBeCloseTo(8.8);
  });
  it("slides against input until a wall or bomb and can be trapped during a slide", () => {
    const { game, state } = fixture(); state.map.tiles[5][8].type = "destructible";
    game.setInput("a", right); add(state, "banana", 5, 5, "hazard"); game.step();
    game.setInput("a", { ...idle, left: true }); steps(game, 8);
    let p = game.getSnapshot().players[0]; expect(p.x).toBe(8 * 32 - 10); expect(p.slide).toBeNull();
    state.players[0].x = 5.5 * 32; state.players[0].slide = right;
    state.bombs.push({ id: 900, ownerId: "b", x: 7, y: 5, remainingSeconds: 100, range: 1 });
    steps(game, 5); p = game.getSnapshot().players[0]; expect(p.x).toBe(7 * 32 - 10); expect(p.slide).toBeNull();
    state.players[0].slide = right; state.explosions.push({ id: 901, x: 6, y: 5, remainingSeconds: 1 }); game.step();
    expect(game.getSnapshot().players[0].status).toBe("trapped"); expect(game.getSnapshot().players[0].slide).toBeNull();
  });
  it("drops passive upgrades as pickups and each unused charge as a hazard on elimination", () => {
    const { game, state } = fixture(); add(state, "boots"); add(state, "capacity"); add(state, "range"); add(state, "banana"); add(state, "slowdown"); game.step();
    state.players[0].status = "trapped"; state.players[0].trappedSeconds = 0.1; game.step();
    const snapshot = game.getSnapshot();
    expect(snapshot.items.filter(i => i.kind === "pickup").map(i => i.type).sort()).toEqual(["boots", "capacity", "range"]);
    expect(snapshot.items.filter(i => i.kind === "hazard" && i.type === "banana")).toHaveLength(2);
    expect(snapshot.items.filter(i => i.kind === "hazard" && i.type === "slowdown")).toHaveLength(5);
    expect(snapshot.items.every(i => snapshot.map.tiles[i.y][i.x].type === "floor")).toBe(true);
    expect(snapshot.players[0].inventory.every(s => s === null)).toBe(true);
  });
});
