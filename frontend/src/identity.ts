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
