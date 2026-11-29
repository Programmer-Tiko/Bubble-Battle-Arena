import { describe, expect, it } from "vitest";
import { Game } from "@bubble/engine";
import { localIdentity, markerPosition } from "../src/identity";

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
  it("clamps the marker at the map edges", () => {
    expect(markerPosition(2, 2, 480, 416, 40, 16)).toEqual({ x: 0, y: 0 });
    expect(markerPosition(479, 415, 480, 416, 40, 16)).toEqual({ x: 440, y: 370 });
  });
});
