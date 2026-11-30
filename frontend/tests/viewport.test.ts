import { describe, expect, it } from "vitest";
import { fitArena } from "../src/viewport";

describe("full arena viewport", () => {
  it.each([[1920, 1080], [1366, 768], [1280, 720]])("fits the full map at %ix%i with room for the HUD", (width, height) => {
    const availableHeight = height - 180;
    const fit = fitArena(width - 32, availableHeight, 896, 576);
    expect(fit.width).toBeLessThanOrEqual(width - 32);
    expect(fit.height).toBeLessThanOrEqual(availableHeight);
    expect(fit.width / fit.height).toBeCloseTo(28 / 18);
    expect(fit.width / 896).toBeCloseTo(fit.height / 576);
    // The same transform applies to tile centers, players, and items.
    expect((27.5 * 32) * fit.scale).toBeLessThan(fit.width);
    expect((17.5 * 32) * fit.scale).toBeLessThan(fit.height);
  });
  it("recomputes uniform scale on resize, including width constrained layouts", () => {
    const wide = fitArena(1200, 600, 896, 576), narrow = fitArena(500, 600, 896, 576);
    expect(wide.height).toBe(600);
    expect(narrow.width).toBe(500);
    expect(narrow.scale).toBeLessThan(wide.scale);
    expect(narrow.width / narrow.height).toBeCloseTo(28 / 18);
  });
});
