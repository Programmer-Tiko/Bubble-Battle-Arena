import type { GameSnapshot, PlayerState } from "@bubble/shared";
import { DEFAULT_BOMB_CONFIG } from "@bubble/engine";

/** Gameplay object coordinates are authoritative tile indices, not player positions. */
export const tileCenter = (x: number, y: number, tileSize: number) => ({ x: (x + 0.5) * tileSize, y: (y + 0.5) * tileSize });
/** Linear movement across the entire arena, including both off-screen edges. */
export const balloonFlightX = (start: number, destination: number, progress: number) => start + (destination - start) * progress;
/** The normal renderer receives no fuse value and therefore cannot display a countdown. */
export function visibleBombs(snapshot: GameSnapshot) {
  return snapshot.bombs.map(({ id, x, y }) => ({ id, ...tileCenter(x, y, snapshot.map.tileSize) }));
}
/** Keep a bomb above a player on its tile and cycle visibility over a co-located item. */
export function bombAppearance(snapshot: GameSnapshot, bomb: { x: number; y: number }, now: number) {
  const size = snapshot.map.tileSize, x = Math.floor(bomb.x / size), y = Math.floor(bomb.y / size);
  const player = snapshot.players.some(p => p.status !== "eliminated" && Math.floor(p.x / size) === x && Math.floor(p.y / size) === y);
  const item = snapshot.items.some(i => i.x === x && i.y === y);
  return { depth: player ? 14 : 6, scale: player ? .7 : .87, alpha: player && item ? .7 + .3 * Math.sin(now / 450) : 1 };
}
export function visibleItems(snapshot: GameSnapshot) {
  return snapshot.items.map(item => ({ ...item, position: tileCenter(item.x, item.y, snapshot.map.tileSize) }));
}
/** Pickups retain the same size in flight and on crowded or empty tiles. */
export const PICKUP_SCALE = .84;
export function groundItemScale(kind: GameSnapshot["items"][number]["kind"], crowded: boolean): number {
  return kind === "pickup" || !crowded ? PICKUP_SCALE : .5;
}
/** Cycle stacked icons while keeping every displayed object at its tile centre. */
export function displayItems(snapshot: GameSnapshot, now: number) {
  const items = visibleItems(snapshot), groups = new Map<string, typeof items>();
  for (const item of items) {
    const key = `${item.x},${item.y}`, group = groups.get(key) ?? [];
    group.push(item); groups.set(key, group);
  }
  return [...groups.values()].map(group => {
    const item = group[Math.floor(now / 650) % group.length];
    const overlapsBomb = snapshot.bombs.some(b => b.x === item.x && b.y === item.y);
    const overlapsPlayer = snapshot.players.some(p => p.status !== "eliminated" && Math.floor(p.x / snapshot.map.tileSize) === item.x && Math.floor(p.y / snapshot.map.tileSize) === item.y);
    const count = group.reduce((sum, entry) => sum + (entry.quantity ?? 1), 0);
    return { item, count, crowded: count > 1 || overlapsBomb || overlapsPlayer };
  });
}
/** Project the current server-timed flight without starting a client-side animation. */
export function supplyBalloon(snapshot: GameSnapshot) {
  if (!snapshot.balloon) return null;
  const { tileSize: size, width } = snapshot.map;
  const progress = Math.max(0, Math.min(1, (snapshot.elapsedSeconds - snapshot.balloon.startedAt) / snapshot.balloon.durationSeconds));
  return { x: balloonFlightX(-size, width * size + size, progress), y: size * 1.15 };
}
/** Only drops approaching their individual landing times cast a shadow. */
export function supplyMarkers(snapshot: GameSnapshot) {
  return (snapshot.balloon?.drops ?? []).filter(drop => !drop.landed && snapshot.elapsedSeconds >= drop.landAt - .4 && snapshot.elapsedSeconds < drop.landAt)
    .map(drop => ({ id: drop.id, ...tileCenter(drop.x, drop.y, snapshot.map.tileSize) }));
}
/** Render from authoritative simulation time, including when joining a flight in progress. */
export function fallingSupplies(snapshot: GameSnapshot) {
  const size = snapshot.map.tileSize;
  return (snapshot.balloon?.drops ?? []).filter(drop => !drop.landed && snapshot.elapsedSeconds >= drop.releaseAt && snapshot.elapsedSeconds < drop.landAt).map(drop => {
    const progress = Math.max(0, Math.min(1, (snapshot.elapsedSeconds - drop.releaseAt) / (drop.landAt - drop.releaseAt)));
    const target = tileCenter(drop.x, drop.y, size);
    return { id: drop.id, type: drop.type, x: target.x, y: size * 1.15 + (target.y - size * 1.15) * progress };
  });
}
export function characterStats(player: PlayerState) {
  return { speedPercent: player.slowSeconds > 0 ? 50 : 100 + player.boots * 10, boots: player.boots, capacity: DEFAULT_BOMB_CONFIG.initialCapacity + player.capacityUpgrades, range: 1 + player.rangeUpgrades, inventory: player.inventory };
}
