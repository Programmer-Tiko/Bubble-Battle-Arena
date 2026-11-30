import type { GameSnapshot } from "@bubble/shared";

/** Resolve identity only from the server-assigned ID and the current authoritative roster. */
export function localIdentity(snapshot: GameSnapshot, playerId: string) {
  if (!playerId) return null;
  const index = snapshot.players.findIndex(player => player.id === playerId);
  if (index < 0) return null;
  const player = snapshot.players[index];
  const team = player.teamId === player.id ? "FFA" : `Team ${player.teamId}`;
  return { player, number: index + 1, text: `YOU | P${index + 1} | ${team}${player.status === "eliminated" ? " | Eliminated" : ""}` };
}

/** World-space triangle for the controlled, currently rendered character. */
export function selfMarker(snapshot: GameSnapshot, playerId: string) {
  const identity = localIdentity(snapshot, playerId);
  if (!identity || identity.player.status === "eliminated") return null;
  const { player } = identity, size = snapshot.map.tileSize;
  // Match ArenaRenderer's sprite dimensions and origins, including transparent margins.
  const basketball = snapshot.cosmetics?.players[player.id] === "basketball-star";
  const spriteHeight = basketball ? size * 1.5 * 323 / 304 : size * 1.3;
  const originY = basketball ? .90 : .85;
  const halfWidth = 5, height = 7;
  return {
    x: Math.max(halfWidth + 1, Math.min(snapshot.map.width * size - halfWidth - 1, player.x)),
    y: Math.max(1, player.y - spriteHeight * originY - height - 3),
    halfWidth, height,
  };
}

/** The renderer's team palette, shared by ground rings and teammate markers. */
export const teamColors: Record<string, number> = { red: 0xe983a1, blue: 0x6394d1, green: 0x60b7a2, yellow: 0xdec36c };

/** Find active teammates using only the authoritative roster and team assignments. */
export function teammateMarkers(snapshot: GameSnapshot, playerId: string) {
  const local = localIdentity(snapshot, playerId)?.player;
  if (!local) return [];
  return snapshot.players.flatMap(player => {
    if (player.id === local.id || player.teamId !== local.teamId || player.status === "eliminated") return [];
    const color = teamColors[player.teamId];
    const position = selfMarker(snapshot, player.id);
    return color === undefined || !position ? [] : [{ ...position, playerId: player.id, color }];
  });
}
