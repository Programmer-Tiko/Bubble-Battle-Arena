import { describe, expect, it } from "vitest";
import { Game } from "@bubble/engine";
import { localIdentity, selfMarker } from "../src/identity";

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
