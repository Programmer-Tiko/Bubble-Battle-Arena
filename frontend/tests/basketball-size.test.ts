import { expect, it } from "vitest";
import { basketballSpriteSize } from "../src/character-animation";
it("scales basketball frames uniformly", () => {
  const size = basketballSpriteSize(48);
  expect(size.width / 304).toBeCloseTo(size.height / 323, 10);
});
