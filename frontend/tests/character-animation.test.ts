import { describe, expect, it } from "vitest";
import { basketballDribblePhase, basketballFrame, basketballProp, BASKETBALL_HAND_ANCHORS, characterMotion, CharacterTransitions, ELIMINATION_DURATION_MS, facingFromInput } from "../src/character-animation";

describe("basketball animation", () => {
  const idle = { up: false, down: false, left: false, right: false };
  it("retains the last facing while idle and selects four separate rows", () => {
    expect(facingFromInput(idle, "left")).toBe("left");
    expect(facingFromInput({ ...idle, right: true })).toBe("right");
    expect(["down", "left", "right", "up"].map(d => basketballFrame(d as "down" | "left" | "right" | "up", false, false, 0))).toEqual([0, 4, 8, 12]);
    expect(basketballFrame("left", true, false, 160)).toBe(6);
    expect(basketballFrame("up", false, true, 0)).toBe(12);
    expect(basketballFrame("left", true, true, 160)).toBe(basketballFrame("left", true, false, 160));
  });
  it("prioritizes trap and elimination over placement and stops the dribble", () => {
    expect(characterMotion("trapped", true, true)).toBe("trapped");
    expect(characterMotion("eliminated", true, true)).toBe("eliminated");
    expect(characterMotion("alive", true, true)).toBe("moving");
    expect(characterMotion("alive", false, true)).toBe("idle");
    expect(basketballProp("left", "trapped", 0).visible).toBe(false);
    expect(basketballProp("left", "moving", 0).x).toBeLessThan(0);
    expect(basketballProp("right", "moving", 320).y).toBeGreaterThan(basketballProp("right", "moving", 0).y);
  });
  it("holds the ball still in idle and does not change pose when a bomb is placed", () => {
    for (const facing of ["down", "left", "right", "up"] as const) {
      expect(basketballProp(facing, "idle", 0)).toEqual(basketballProp(facing, "idle", 160));
      expect(basketballFrame(facing, false, true, 160)).toBe(basketballFrame(facing, false, false, 160));
      expect(basketballFrame(facing, true, true, 160)).toBe(basketballFrame(facing, true, false, 160));
      const hand = basketballProp(facing, "moving", 0), floor = basketballProp(facing, "moving", 320);
      expect(floor.y).toBeGreaterThan(hand.y);
      expect(floor.y + .23 / 2).toBeCloseTo(.165);
      expect(basketballProp(facing, "moving", 640)).toEqual(hand);
      expect(basketballProp(facing, "moving", 160).y).toBeGreaterThan(hand.y);
      expect(basketballProp(facing, "moving", 160).y).toBeLessThan(floor.y);
      expect(basketballProp(facing, "moving", 480).y).toBeCloseTo(basketballProp(facing, "moving", 160).y);
      expect(hand.x).toBe(BASKETBALL_HAND_ANCHORS[facing][0].x);
      expect(hand.y).toBe(BASKETBALL_HAND_ANCHORS[facing][0].y);
      expect([0, 160, 320, 480].map(basketballDribblePhase)).toEqual([0, 1, 2, 3]);
    }
  });
  it("observes trap and rescue, runs elimination once, and expires before two seconds", () => {
    const transitions = new CharacterTransitions();
    expect(transitions.observe("p", "alive", 0)).toBeUndefined();
    expect(transitions.observe("p", "trapped", 100)).toBe("trapped");
    expect(transitions.observe("p", "trapped", 200)).toBeUndefined();
    expect(transitions.observe("p", "alive", 300)).toBe("rescued");
    expect(transitions.observe("p", "eliminated", 400)).toBe("eliminated");
    expect(transitions.observe("p", "eliminated", 1000)).toBeUndefined();
    expect(transitions.elimination("p", 400 + ELIMINATION_DURATION_MS - 1).visible).toBe(true);
    expect(transitions.elimination("p", 400 + ELIMINATION_DURATION_MS).visible).toBe(false);
    expect(transitions.elimination("p", 2400).visible).toBe(false);
    expect(ELIMINATION_DURATION_MS).toBeLessThanOrEqual(2000);
  });
  it("does not replay an elimination for a late observer", () => {
    const transitions = new CharacterTransitions();
    expect(transitions.observe("p", "eliminated", 50)).toBeUndefined();
    expect(transitions.elimination("p", 51).visible).toBe(false);
  });
});
