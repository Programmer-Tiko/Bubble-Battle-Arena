import type { GameSnapshot } from "@bubble/shared";
import { DEFAULT_BOMB_CONFIG } from "@bubble/engine";
import { localIdentity } from "./identity";

/** Presentation values come only from the controlled player's authoritative snapshot. */
export function gameplayHud(snapshot: GameSnapshot, playerId: string) {
  const remaining = Math.max(0, 600 - snapshot.elapsedSeconds);
  const time = `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(Math.floor(remaining % 60)).padStart(2, "0")}`;
  const player = localIdentity(snapshot, playerId)?.player;
  const teams = new Set(snapshot.players.map(p => p.teamId));
  const teamMode = teams.size < snapshot.players.length;
  const mode = teamMode ? "TEAM BATTLE" : "FFA";
  const role = player ? (player.teamId === player.id ? "" : `${player.teamId.toUpperCase()} TEAM`) : "SPECTATOR";
  const active = player && player.status !== "eliminated";
  const inventory = active ? Array.from({ length: 5 }, (_, i) => player.inventory[i] ?? null) : [];
  const passive = active ? { boots: player.boots, capacity: DEFAULT_BOMB_CONFIG.initialCapacity + player.capacityUpgrades, range: 1 + player.rangeUpgrades } : null;
  const effect = player?.status === "eliminated" ? "Eliminated" : active && player.slowSeconds > 0 ? `Slowed ${Math.ceil(player.slowSeconds)}s` : "";
  let result = "";
  if (snapshot.result?.kind === "draw") result = "Draw";
  else if (snapshot.result?.kind === "winner") {
    const winningTeam = snapshot.result.teamId;
    const winner = snapshot.players.find(p => p.id === winningTeam);
    result = player && player.teamId === winningTeam ? "Victory!" : winner ? `Player ${snapshot.players.indexOf(winner) + 1} wins` : `Team ${winningTeam} wins`;
  }
  return { time, mode, role, effect, inventory, passive, result };
}
