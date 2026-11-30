import { describe, expect, it, vi } from "vitest";
import { Game } from "@bubble/engine";
import { BotController } from "@bubble/bot";
import type { GameSnapshot } from "@bubble/shared";
import { Match } from "../src/rooms/match.js";

const idle = { up: false, down: false, left: false, right: false };
const callbacks = { onSnapshot: () => {}, onFinished: () => {} };
const request = { roomId: "r", matchId: "m", mode: "ffa" as const,
  players: [{ subject: "human", username: "human", teamId: null, appearanceId: null }],
  bots: Array.from({ length: 3 }, () => ({ teamId: null, difficulty: "normal" as const })) };
type Internals = { game: Game; bots: { playerId: string; controller: BotController }[]; current: GameSnapshot };
const internals = (match: Match) => match as unknown as Internals;
const command = (placeBomb = false) => ({ input: idle, placeBomb, state: "WAIT" as const, reason: "test" });

describe("production match Bot snapshot ownership", () => {
  it("includes human actions and refreshes after a Bot places a bomb", () => {
    const match = new Match(request, callbacks, { autoTick: false });
    const { game, bots } = internals(match), observed: GameSnapshot[] = [];
    const copies = vi.spyOn(game, "getSnapshot");
    vi.spyOn(bots[0].controller, "update").mockImplementation(view => { observed.push(view); return command(true); });
    vi.spyOn(bots[1].controller, "update").mockImplementation(view => { observed.push(view); return command(); });
    vi.spyOn(bots[2].controller, "update").mockImplementation(view => { observed.push(view); return command(); });
    expect(match.placeBomb("human")).toBe(true);
    match.tick();
    expect(observed[0].bombs.map(b => b.ownerId)).toEqual([match.seatOf("human")!.playerId]);
    expect(observed[1].bombs.map(b => b.ownerId)).toEqual([match.seatOf("human")!.playerId, bots[0].playerId]);
    expect(observed[2]).toBe(observed[1]);
    expect(copies).toHaveBeenCalledTimes(3); // first view, refreshed view, published snapshot
    observed[0].map.tiles[1][1].type = "indestructible";
    expect(game.getSnapshot().map.tiles[1][1].type).not.toBe("indestructible");
  });
  it("reuses a detached view when decisions do not change the engine and isolates published snapshots and matches", () => {
    const match = new Match(request, callbacks, { autoTick: false });
    const other = new Match(request, callbacks, { autoTick: false });
    const { game, bots } = internals(match), observed: GameSnapshot[] = [];
    const copies = vi.spyOn(game, "getSnapshot");
    for (const bot of bots) vi.spyOn(bot.controller, "update").mockImplementation(view => { observed.push(view); return command(); });
    const before = match.snapshot(), saved = structuredClone(before), otherBefore = structuredClone(other.snapshot());
    match.tick();
    expect(observed[0]).toBe(observed[1]);
    expect(copies).toHaveBeenCalledTimes(2);
    expect(before).toEqual(saved);
    expect(other.snapshot()).toEqual(otherBefore);
    observed[0].players[0].x = -999;
    expect(match.snapshot().players[0].x).not.toBe(-999);
    expect(other.snapshot()).toEqual(otherBefore);
  });
  it("matches the original per-Bot snapshot algorithm on a seeded multi-Bot simulation", () => {
    const ids = ["bot-a", "bot-b", "bot-c", "bot-d"];
    const optimized = new Match({ ...request, players: [], bots: ids.map(() => ({ teamId: null, difficulty: "normal" as const })) }, callbacks, { autoTick: false });
    const makeGame = () => new Game(ids, { seed: 20261129 }, {}, {}, { mode: "ffa" });
    const actual = internals(optimized), reference = makeGame();
    actual.game = makeGame(); actual.current = actual.game.getSnapshot();
    actual.bots = ids.map((playerId, index) => ({ playerId, controller: new BotController(playerId, index, "normal") }));
    const baselineBots = ids.map((playerId, index) => ({ playerId, controller: new BotController(playerId, index, "normal") }));
    for (let tick = 0; tick < 90 && !optimized.isFinished; tick++) {
      for (let i = 0; i < baselineBots.length; i++) {
        const bot = baselineBots[i], decision = bot.controller.update(reference.getSnapshot(), tick % baselineBots.length === i);
        reference.setInput(bot.playerId, decision.input);
        if (decision.placeBomb) reference.placeBomb(bot.playerId);
      }
      reference.step(); optimized.tick();
      const { cosmetics: _cosmetics, ...snapshot } = optimized.snapshot();
      expect(snapshot).toEqual(reference.getSnapshot());
    }
  });
});
