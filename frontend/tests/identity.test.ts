import { describe, expect, it } from "vitest";
import { Game } from "@bubble/engine";
import { localIdentity, selfMarker, teammateMarkers, teamColors } from "../src/identity";

const ids = Array.from({ length: 8 }, (_, i) => `player-${i + 1}`);
const ffa = () => new Game(ids, {}, {}, {}, { mode: "ffa" }).getSnapshot();

describe("local player presentation", () => {
  it("uses the assigned ID to identify P1 and P8 in FFA", () => {
    const snapshot = ffa();
    expect(localIdentity(snapshot, ids[0])?.text).toBe("YOU | P1 | FFA");
    expect(localIdentity(snapshot, ids[7])?.text).toBe("YOU | P8 | FFA");
    expect(localIdentity(snapshot, "")).toBeNull();
    expect(localIdentity(snapshot, "missing")).toBeNull();
  });
  it("shows the roster team, preserves trapped identity, and identifies elimination without a character", () => {
    const teams = Object.fromEntries(ids.map((id, i) => [id, ["red", "blue", "green", "yellow"][Math.floor(i / 2)]]));
    const snapshot = new Game(ids, {}, {}, {}, { mode: "team", teams }).getSnapshot();
    snapshot.players[7].status = "trapped";
    expect(localIdentity(snapshot, ids[7])?.text).toBe("YOU | P8 | Team yellow");
    expect(localIdentity(snapshot, ids[7])?.player.status).toBe("trapped");
    snapshot.players[7].status = "eliminated";
    expect(localIdentity(snapshot, ids[7])?.text).toBe("YOU | P8 | Team yellow | Eliminated");
  });
  it("marks only the controlled ID for local and independent online clients, regardless of matching skins", () => {
    const snapshot = ffa();
    snapshot.cosmetics = { players: { [ids[0]]: "basketball-star", [ids[1]]: "basketball-star" }, bombs: {} };
    const a = selfMarker(snapshot, ids[0])!, b = selfMarker(snapshot, ids[1])!;
    expect(a.x).toBe(snapshot.players[0].x);
    expect(b.x).toBe(snapshot.players[1].x);
    expect(a).not.toEqual(b);
    expect(selfMarker(snapshot, "")).toBeNull();
    expect(selfMarker(snapshot, "unknown-bot")).toBeNull();
  });
  it("follows the controlled player and clears on elimination or identity change", () => {
    const snapshot = ffa(), player = snapshot.players[0];
    const first = selfMarker(snapshot, ids[0])!;
    player.x += 20; player.y += 10; player.status = "trapped";
    const moved = selfMarker(snapshot, ids[0])!;
    expect(moved.x - first.x).toBe(20);
    expect(moved.y - first.y).toBe(10);
    player.status = "alive";
    expect(selfMarker(snapshot, ids[0])).toEqual(moved);
    player.status = "eliminated";
    expect(selfMarker(snapshot, ids[0])).toBeNull();
    expect(selfMarker(snapshot, ids[1])?.x).toBe(snapshot.players[1].x);
    expect(selfMarker(snapshot, "")).toBeNull();
  });
  it("positions the triangle above each sprite size and inside map boundaries", () => {
    const snapshot = ffa(), player = snapshot.players[0];
    const chibi = selfMarker(snapshot, ids[0])!;
    snapshot.cosmetics = { players: { [ids[0]]: "basketball-star" }, bombs: {} };
    const basketball = selfMarker(snapshot, ids[0])!;
    expect(basketball.y).toBeLessThan(chibi.y);
    player.x = 0; player.y = 0;
    expect(selfMarker(snapshot, ids[0])).toEqual({ x: 6, y: 1, halfWidth: 5, height: 7 });
  });
});


describe("client-relative teammate markers", () => {
  const teams = Object.fromEntries(ids.map((id, i) => [id, ["red", "blue", "green", "yellow"][Math.floor(i / 2)]]));
  const teamMatch = () => new Game(ids, {}, {}, {}, { mode: "team", teams }).getSnapshot();

  it.each(["red", "blue", "green", "yellow"])('marks the %s teammate with the shared team color', team => {
    const snapshot = teamMatch();
    const index = ["red", "blue", "green", "yellow"].indexOf(team) * 2;
    const markers = teammateMarkers(snapshot, ids[index]);
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({ playerId: ids[index + 1], color: teamColors[team], ...selfMarker(snapshot, ids[index + 1]) });
    expect(selfMarker(snapshot, ids[index])).not.toBeNull();
  });

  it("uses client identity rather than appearance or player type and excludes enemies", () => {
    const snapshot = teamMatch();
    snapshot.cosmetics = { players: { [ids[0]]: "basketball-star", [ids[1]]: "basketball-star" }, bombs: {} };
    expect(teammateMarkers(snapshot, ids[0]).map(m => m.playerId)).toEqual([ids[1]]);
    expect(teammateMarkers(snapshot, ids[1]).map(m => m.playerId)).toEqual([ids[0]]);
    expect(teammateMarkers(snapshot, ids[2]).map(m => m.playerId)).toEqual([ids[3]]);
  });

  it("treats a bot teammate like a human teammate", () => {
    const snapshot = teamMatch();
    snapshot.players[1].id = "bot-1";
    expect(teammateMarkers(snapshot, ids[0]).map(m => m.playerId)).toEqual(["bot-1"]);
    expect(teammateMarkers(snapshot, "bot-1").map(m => m.playerId)).toEqual([ids[0]]);
  });

  it("suppresses FFA and spectators, and follows trapped teammates", () => {
    expect(teammateMarkers(ffa(), ids[0])).toEqual([]);
    const snapshot = teamMatch();
    expect(teammateMarkers(snapshot, "")).toEqual([]);
    expect(teammateMarkers(snapshot, "unknown")).toEqual([]);
    snapshot.players[1].status = "trapped";
    const first = teammateMarkers(snapshot, ids[0])[0];
    snapshot.players[1].x += 12; snapshot.players[1].y += 8;
    expect(teammateMarkers(snapshot, ids[0])[0]).toMatchObject({ x: first.x + 12, y: first.y + 8 });
    snapshot.players[1].status = "eliminated";
    expect(teammateMarkers(snapshot, ids[0])).toEqual([]);

  });

  it.each([[0, "red"], [2, "blue"]] as const)("keeps %s's %s teammate marker after elimination", (index, team) => {
    const snapshot = teamMatch();
    const viewer = snapshot.players[index], teammate = snapshot.players[index + 1];
    viewer.status = "eliminated";
    expect(selfMarker(snapshot, viewer.id)).toBeNull();
    expect(teammateMarkers(snapshot, viewer.id)).toMatchObject([{ playerId: teammate.id, color: teamColors[team] }]);
    teammate.status = "trapped";
    expect(teammateMarkers(snapshot, viewer.id)).toMatchObject([{ playerId: teammate.id, color: teamColors[team] }]);
    teammate.status = "eliminated";
    expect(teammateMarkers(snapshot, viewer.id)).toEqual([]);
  });

  it("preserves the eliminated viewer's perspective for human and bot teammates", () => {
    const snapshot = teamMatch();
    snapshot.players[1].id = "bot-1";
    snapshot.players[0].status = "eliminated";
    expect(teammateMarkers(snapshot, ids[0]).map(m => m.playerId)).toEqual(["bot-1"]);
    snapshot.players[0].status = "alive";
    snapshot.players[1].status = "eliminated";
    expect(teammateMarkers(snapshot, "bot-1").map(m => m.playerId)).toEqual([ids[0]]);
  });

  it("keeps eliminated FFA players and neutral spectators marker-free", () => {
    const snapshot = ffa();
    snapshot.players[0].status = "eliminated";
    expect(selfMarker(snapshot, ids[0])).toBeNull();
    expect(teammateMarkers(snapshot, ids[0])).toEqual([]);
    const team = teamMatch();
    expect(selfMarker(team, "")).toBeNull();
    expect(teammateMarkers(team, "")).toEqual([]);
  });

});
