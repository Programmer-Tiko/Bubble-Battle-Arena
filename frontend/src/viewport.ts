/** Fit the entire arena into the available space without changing its aspect ratio. */
export function fitArena(availableWidth: number, availableHeight: number, worldWidth: number, worldHeight: number) {
  const scale = Math.max(0, Math.min(availableWidth / worldWidth, availableHeight / worldHeight));
  return { width: worldWidth * scale, height: worldHeight * scale, scale };
}
