import { describe, expect, it } from "vitest";
import { Game } from "@bubble/engine";
import type { GameState } from "@bubble/shared";
import { balloonFlightX, bombAppearance, characterStats, displayItems, fallingSupplies, groundItemScale, PICKUP_SCALE, supplyBalloon, supplyMarkers, tileCenter, visibleBombs, visibleItems } from "../src/visual-model";

describe("authoritative visual projection", () => {
  it("moves the balloon linearly across the arena", () => {
    expect(balloonFlightX(10, 310, .5)).toBe(160);
  });
  it.each(["boots", "capacity", "range", "banana", "slowdown"] as const)("keeps %s pickups the same size when supply lands on an occupied tile", type => {
    const game = new Game(["a"]), state = (game as unknown as { state: GameState }).state;
    const player = state.players[0], size = state.map.tileSize;
    const x = Math.floor(player.x / size), y = Math.floor(player.y / size);
    state.items = [{ id: 100, type, kind: "pickup", active: true, x, y, supplyDroppedAt: 180 }];
    const crowded = displayItems(game.getSnapshot(), 0)[0];
    expect(crowded.crowded).toBe(true);
    expect(groundItemScale(crowded.item.kind, crowded.crowded)).toBe(PICKUP_SCALE);
    player.x += size * 2;
    const normal = displayItems(game.getSnapshot(), 0)[0];
    expect(normal.crowded).toBe(false);
    expect(groundItemScale(normal.item.kind, normal.crowded)).toBe(PICKUP_SCALE);
    expect(groundItemScale("trap", true)).toBe(.5);
  });
  it("keeps a bomb visible above a player and cycles a co-located trap into view", () => {
    const game = new Game(["a"]), state = (game as unknown as { state: GameState }).state;
    const player = state.players[0], size = state.map.tileSize, x = Math.floor(player.x / size), y = Math.floor(player.y / size);
    state.items = [{ id: 100, type: "banana", kind: "trap", active: true, x, y }];
    game.placeBomb("a"); const snapshot = game.getSnapshot(), bomb = visibleBombs(snapshot)[0];
    expect(bomb).toMatchObject(tileCenter(x, y, size));
    expect(bombAppearance(snapshot, bomb, 0)).toMatchObject({ depth: 14, scale: .7 });
    expect(bombAppearance(snapshot, bomb, Math.PI * 225).alpha).toBeGreaterThan(bombAppearance(snapshot, bomb, Math.PI * 675).alpha);
    snapshot.players[0].x += 2 * size;
    expect(bombAppearance(snapshot, bomb, 0)).toEqual({ depth: 6, scale: .87, alpha: 1 });
  });
  it("cycles overlapping item icons at the tile centre while retaining bomb and player visibility", () => {
    const game = new Game(["a"]), state = (game as unknown as { state: GameState }).state;
    const p = state.players[0], x = Math.floor(p.x / state.map.tileSize), y = Math.floor(p.y / state.map.tileSize);
    state.items = [
      { id: 100, type: "boots", kind: "pickup", active: true, x, y },
      { id: 101, type: "banana", kind: "trap", active: true, x, y },
    ];
    game.placeBomb("a"); const snapshot = game.getSnapshot();
    const first = displayItems(snapshot, 0)[0], second = displayItems(snapshot, 650)[0];
    expect(first).toMatchObject({ count: 2, crowded: true, item: { id: 100 } });
    expect(second.item.id).toBe(101);
    expect(first.item.position).toEqual(tileCenter(x, y, state.map.tileSize));
    expect(second.item.position).toEqual(first.item.position);
    expect(visibleBombs(snapshot)[0]).toMatchObject(first.item.position);
  });
  it("never passes bomb fuse information to the normal player or spectator renderer", () => {
    const game = new Game(["a"]); game.placeBomb("a");
    const playerSnapshot = game.getSnapshot(), spectatorSnapshot = structuredClone(playerSnapshot);
    spectatorSnapshot.bombs[0].remainingSeconds = 0.2;
    expect(visibleBombs(playerSnapshot)).toEqual(visibleBombs(spectatorSnapshot));
    expect(Object.keys(visibleBombs(playerSnapshot)[0]).sort()).toEqual(["id", "x", "y"]);
  });
  it.each(["banana", "slowdown"] as const)("centres a placed %s and bomb on the engine-selected tile", type => {
    const game = new Game(["a"], { indestructibleDensity: 0, destructibleDensity: 0 });
    const state = (game as unknown as { state: GameState }).state, p = state.players[0], size = state.map.tileSize;
    p.x = 5 * size + 3; p.y = 6 * size + 27; p.inventory[0] = { type, charges: 1 };
    expect(game.useItem("a", 0)).toBe(true); expect(game.placeBomb("a")).toBe(true);
    const snapshot = game.getSnapshot(), center = tileCenter(5, 6, size);
    expect(visibleBombs(snapshot)[0]).toMatchObject(center);
    expect(visibleItems(snapshot).find(item => item.kind === "trap")?.position).toEqual(center);
    const multiplayerSnapshot = structuredClone(snapshot);
    multiplayerSnapshot.players[0].x += 7; multiplayerSnapshot.players[0].y -= 5;
    expect(visibleBombs(multiplayerSnapshot)).toEqual(visibleBombs(snapshot));
    expect(visibleItems(multiplayerSnapshot)).toEqual(visibleItems(snapshot));
  });
  it("renders individual server-timed drops and reconnects without replay", () => {
    const game = new Game(["a"], { indestructibleDensity: 0, destructibleDensity: 0 }, { speed: 0, timestepSeconds: 1 });
    const state = (game as unknown as { state: GameState }).state;
    state.tick = 178; state.elapsedSeconds = 178; game.step();
    const preview = game.getSnapshot();
    expect(preview.supplyPreview?.scheduledAt).toBe(180);
    expect(supplyMarkers(preview)).toEqual([]); expect(supplyBalloon(preview)).toBeNull();
    game.step(); const flight = game.getSnapshot();
    expect(flight.items.filter(i => i.supplyDroppedAt === 180)).toHaveLength(0);
    expect(flight.balloon?.drops.length).toBeGreaterThanOrEqual(4);
    expect(supplyBalloon(flight)).toEqual({ x: -flight.map.tileSize, y: flight.map.tileSize * 1.15 });
    const drop = flight.balloon!.drops[0];
    const falling = structuredClone(flight); falling.elapsedSeconds = drop.landAt - .2;
    expect(fallingSupplies(falling).some(d => d.id === drop.id)).toBe(true);
    expect(supplyMarkers(falling)).toContainEqual({ id: drop.id, ...tileCenter(drop.x, drop.y, flight.map.tileSize) });
    expect(fallingSupplies(structuredClone(falling))).toEqual(fallingSupplies(falling));
    const reconnect = structuredClone(falling); reconnect.elapsedSeconds = drop.landAt + .1;
    reconnect.balloon!.drops[0].landed = true;
    expect(fallingSupplies(reconnect).some(d => d.id === drop.id)).toBe(false);
    expect(supplyMarkers(reconnect).some(d => d.id === drop.id)).toBe(false);
    reconnect.balloon = null; expect(supplyBalloon(reconnect)).toBeNull();
  });
  it("projects collected passive upgrades into stats and only consumables into slots", () => {
    const game = new Game(["a"], { indestructibleDensity: 0, destructibleDensity: 0 });
    const state = (game as unknown as { state: GameState }).state, p = state.players[0], size = state.map.tileSize;
    state.items = (["boots", "capacity", "range", "banana", "slowdown"] as const).map((type, id) => ({ id: 100 + id, type, kind: "pickup", active: true, x: Math.floor(p.x / size), y: Math.floor(p.y / size) }));
    game.step(); const stats = characterStats(game.getSnapshot().players[0]);
    expect(stats).toMatchObject({ speedPercent: 110, capacity: 2, range: 2 });
    expect(stats.inventory.filter(Boolean).map(slot => slot?.type)).toEqual(["banana", "slowdown"]);
  });
});
