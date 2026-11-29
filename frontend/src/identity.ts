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

/** Keep the marker inside the map even when a player is at its edge. */
export function markerPosition(x: number, y: number, width: number, height: number, markerWidth: number, markerHeight: number) {
  return {
    x: Math.max(0, Math.min(width - markerWidth, x - markerWidth / 2)),
    y: Math.max(0, Math.min(height - markerHeight, y - 45)),
  };
}
