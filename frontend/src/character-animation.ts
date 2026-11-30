import type { MovementInput } from "@bubble/shared";

export type Facing = "down" | "left" | "right" | "up";
export type CharacterMotion = "idle" | "moving" | "placing" | "trapped" | "rescued" | "eliminated";
export const ELIMINATION_DURATION_MS = 1800;

/** A late observer has no transition to replay; repeat snapshots do not restart it. */
export class CharacterTransitions {
  private statuses = new Map<string, "alive" | "trapped" | "eliminated">();
  private starts = new Map<string, number>();
  observe(id: string, status: "alive" | "trapped" | "eliminated", now: number): "trapped" | "rescued" | "eliminated" | undefined {
    const previous = this.statuses.get(id);
    this.statuses.set(id, status);
    if (!previous || previous === status) return undefined;
    if (status === "eliminated") { this.starts.set(id, now); return "eliminated"; }
    if (status === "trapped") return "trapped";
    if (previous === "trapped" && status === "alive") return "rescued";
    return undefined;
  }
  elimination(id: string, now: number): { visible: boolean; alpha: number; progress: number } {
    const started = this.starts.get(id);
    if (started === undefined) return { visible: false, alpha: 0, progress: 1 };
    const progress = Math.max(0, (now - started) / ELIMINATION_DURATION_MS);
    if (progress >= 1) { this.starts.delete(id); return { visible: false, alpha: 0, progress: 1 }; }
    return { visible: true, alpha: progress < .65 ? .6 : .6 * (1 - progress) / .35, progress };
  }
  clear(): void { this.statuses.clear(); this.starts.clear(); }
}
export function facingFromInput(input: MovementInput, previous: Facing = "down"): Facing {
  if (input.left !== input.right) return input.left ? "left" : "right";
  if (input.up !== input.down) return input.up ? "up" : "down";
  return previous;
}

export function basketballFrame(facing: Facing, moving: boolean, placing: boolean, time: number): number {
  const row = { down: 0, left: 1, right: 2, up: 3 }[facing];
  void placing; // Placing a bomb must not interrupt the existing pose.
  return row * 4 + (moving ? 1 + Math.floor(time / 160) % 2 : 0);
}

export function characterMotion(status: "alive" | "trapped" | "eliminated", moving: boolean, placing: boolean): CharacterMotion {
  if (status === "eliminated" || status === "trapped") return status;
  void placing;
  return moving ? "moving" : "idle";
}

type Anchor = Readonly<{ x: number; y: number }>;
/** Approximate hand contact in each of the four dribble phases, in tile units. */
export const BASKETBALL_HAND_ANCHORS: Readonly<Record<Facing, readonly [Anchor, Anchor, Anchor, Anchor]>> = {
  down: [{ x: -.16, y: -.16 }, { x: -.16, y: -.10 }, { x: -.16, y: -.07 }, { x: -.16, y: -.10 }],
  up: [{ x: -.16, y: -.16 }, { x: -.16, y: -.10 }, { x: -.16, y: -.07 }, { x: -.16, y: -.10 }],
  left: [{ x: -.18, y: -.16 }, { x: -.18, y: -.10 }, { x: -.18, y: -.07 }, { x: -.18, y: -.10 }],
  right: [{ x: -.16, y: -.16 }, { x: -.16, y: -.10 }, { x: -.16, y: -.07 }, { x: -.16, y: -.10 }],
};

export const DRIBBLE_PHASE_MS = 160;
export function basketballDribblePhase(time: number): number {
  return Math.floor(Math.max(0, time) / DRIBBLE_PHASE_MS) % 4;
}

/** The ball accelerates toward the floor, then decelerates as it returns to the hand. */
export function basketballProp(facing: Facing, motion: CharacterMotion, time: number): { x: number; y: number; visible: boolean } {
  if (motion === "trapped" || motion === "eliminated") return { x: 0, y: 0, visible: false };
  const anchors = BASKETBALL_HAND_ANCHORS[facing];
  if (motion !== "moving") return { ...anchors[0], visible: true };
  const elapsed = Math.max(0, time) % (DRIBBLE_PHASE_MS * 4);
  const progress = elapsed / (DRIBBLE_PHASE_MS * 4);
  const fall = progress <= .5 ? progress * 2 : (1 - progress) * 2;
  const groundY = .05;
  return { x: anchors[0].x, y: anchors[0].y + (groundY - anchors[0].y) * fall * fall, visible: true };
}

/** Frame dimensions are 304 by 323; retain equal axis scale, including transparent margins. */
export function basketballSpriteSize(tileSize: number): { width: number; height: number } {
  const width = tileSize * 1.5;
  return { width, height: width * 323 / 304 };
}
