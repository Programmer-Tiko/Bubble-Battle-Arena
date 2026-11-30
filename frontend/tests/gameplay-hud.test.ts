import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game } from "@bubble/engine";
import { gameplayHud } from "../src/gameplay-hud";

const ids = ["private-id-a", "private-id-b", "private-id-c", "private-id-d"];
const snapshot = () => new Game(ids, { seed: 42 }, {}, {}, { mode: "ffa" }).getSnapshot();

describe("arcade gameplay HUD", () => {
  it("displays the real ordered inventory, quantities, upgrades and time without IDs", () => {
    const state = snapshot(), player = state.players[0]; state.elapsedSeconds = 65;
    player.boots = 2; player.capacityUpgrades = 3; player.rangeUpgrades = 4;
    player.inventory[0] = { type: "banana", charges: 3 };
    player.inventory[2] = { type: "slowdown", charges: 5 };
    const hud = gameplayHud(state, ids[0]);
    expect(hud).toMatchObject({ time: "08:55", mode: "FFA", role: "", result: "", passive: { boots: 2, capacity: 4, range: 5 } });
    expect(hud.inventory).toEqual([{ type: "banana", charges: 3 }, null, { type: "slowdown", charges: 5 }, null, null]);
    expect(JSON.stringify(hud)).not.toContain("private-id");
    player.slowSeconds = 2.1; expect(gameplayHud(state, ids[0]).effect).toBe("Slowed 3s");
    player.inventory[0]!.charges--; expect(gameplayHud(state, ids[0]).inventory[0]?.charges).toBe(2);
    player.inventory[0] = null; expect(gameplayHud(state, ids[0]).inventory[0]).toBeNull();
  });
  it("uses only the current client's identity and keeps trapped inventory", () => {
    const state = snapshot(); state.players[0].inventory[0] = { type: "banana", charges: 2 };
    state.players[1].inventory[3] = { type: "slowdown", charges: 4 };
    state.players[1].status = "trapped";
    expect(gameplayHud(state, ids[1]).inventory).toEqual([null, null, null, { type: "slowdown", charges: 4 }, null]);
    expect(gameplayHud(state, ids[0]).inventory[0]?.type).toBe("banana");
    expect(gameplayHud(state, "")).toMatchObject({ mode: "FFA", role: "SPECTATOR", passive: null, inventory: [] });
  });
  it("reflects inventory changes after an actual item use", () => {
    const game = new Game(ids, { seed: 42 }, {}, {}, { mode: "ffa" });
    const internal = game as unknown as { state: ReturnType<Game["getSnapshot"]> };
    internal.state.players[0].inventory[1] = { type: "banana", charges: 2 };
    expect(gameplayHud(game.getSnapshot(), ids[0]).inventory[1]?.charges).toBe(2);
    expect(game.useItem(ids[0], 1)).toBe(true);
    expect(gameplayHud(game.getSnapshot(), ids[0]).inventory[1]?.charges).toBe(1);
  });
  it("keeps large upgrade and inventory quantities in the controlled player's HUD", () => {
    const state = snapshot(), player = state.players[0];
    player.boots = 24; player.capacityUpgrades = 12; player.rangeUpgrades = 15;
    player.inventory[0] = { type: "banana", charges: 123 };
    player.inventory[1] = { type: "slowdown", charges: 999 };
    expect(gameplayHud(state, ids[0])).toMatchObject({ passive: { boots: 24, capacity: 13, range: 16 }, inventory: [{ type: "banana", charges: 123 }, { type: "slowdown", charges: 999 }, null, null, null] });
    expect(gameplayHud(structuredClone(state), ids[0])).toEqual(gameplayHud(state, ids[0]));
  });
  it("does not render the old heading or expose development controls by default", () => {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    expect(html).not.toMatch(/<h1\b/i);
    expect(html).toMatch(/<details id="dev-controls" hidden>/);
    expect(html).not.toContain("Local prototype - Move");
  });
  it("handles elimination and match outcomes without raw IDs", () => {
    const state = snapshot(); state.players[0].status = "eliminated";
    expect(gameplayHud(state, ids[0])).toMatchObject({ effect: "Eliminated", passive: null, inventory: [] });
    state.result = { kind: "winner", teamId: ids[1] };
    expect(gameplayHud(state, ids[0]).result).toBe("Player 2 wins");
    expect(gameplayHud(state, ids[1]).result).toBe("Victory!");
    state.result = { kind: "draw" }; expect(gameplayHud(state, "").result).toBe("Draw");
  });
  it("identifies team and team spectator mode", () => {
    const teams = { [ids[0]]: "red", [ids[1]]: "red", [ids[2]]: "blue", [ids[3]]: "blue" };
    const state = new Game(ids, { seed: 4 }, {}, {}, { mode: "team", teams }).getSnapshot();
    state.result = { kind: "winner", teamId: "blue" };
    expect(gameplayHud(state, ids[0])).toMatchObject({ mode: "TEAM BATTLE", role: "RED TEAM", result: "Team blue wins" });
    expect(gameplayHud(state, "")).toMatchObject({ mode: "TEAM BATTLE", role: "SPECTATOR", inventory: [] });
    expect(gameplayHud(state, ids[2]).result).toBe("Victory!");
  });
});
