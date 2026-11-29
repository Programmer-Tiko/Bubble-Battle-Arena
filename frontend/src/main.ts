import Phaser from "phaser";
import type { GameSnapshot, MovementInput } from "@bubble/shared";
import { LocalGameAdapter, type GameAdapter } from "./adapter";
import { NetworkGameAdapter } from "./network";
import { SessionDebug } from "./session-debug";
import { localIdentity, markerPosition } from "./identity";
import { ArenaRenderer } from "./arena-renderer";
import { cameraCenter, minimapPoint } from "./viewport";
import basketballSheet from "./assets/basketball-star-dribble-v2.png?url";
import basketballExpressions from "./assets/basketball-expressions.png?url";
import "./style.css";



let adapter: GameAdapter = new LocalGameAdapter();
let network: NetworkGameAdapter | undefined;
if (!import.meta.env.DEV) document.querySelector<HTMLElement>("#dev-controls")!.hidden = true;
const status = document.querySelector<HTMLElement>("#status")!;
const notice = document.querySelector<HTMLElement>("#notice")!;
const sessionField = document.querySelector<HTMLInputElement>("#session")!;
const modeField = document.querySelector<HTMLSelectElement>("#mode")!;
const countField = document.querySelector<HTMLSelectElement>("#players")!;
const botsField = document.querySelector<HTMLSelectElement>("#bots")!;
const difficultyField = document.querySelector<HTMLSelectElement>("#difficulty")!;
const debugToggle = document.querySelector<HTMLInputElement>("#bot-debug")!;
const debugBot = document.querySelector<HTMLSelectElement>("#debug-bot")!;
const debugStatus = document.querySelector<HTMLElement>("#debug-status")!;
interface BotDebug { playerId: string; position: { x: number; y: number } | null; state: string; reason: string; path: { x: number; y: number; time: number }[]; destination: { x: number; y: number } | null; danger: { x: number; y: number; start: number; end: number }[]; tick: number }
const botDebug = new SessionDebug<BotDebug>();
let debugPending = false, debugElapsed = 0;
let debugRequest: AbortController | undefined;
let joinGeneration = 0;
function bindDebug(sessionId: string | null): void {
  debugRequest?.abort(); debugRequest = undefined; debugPending = false;
  botDebug.bind(sessionId); debugStatus.textContent = "";
}
const roleField = document.querySelector<HTMLSelectElement>("#role")!;
// Development: the local dev server. Production: the same site that served this page (through nginx).
const server = import.meta.env.DEV ? (import.meta.env.VITE_GAME_SERVER ?? "http://127.0.0.1:3001") : window.location.origin;
document.querySelector<HTMLButtonElement>("#create-session")!.onclick = async () => {
  try {
    const response = await fetch(`${server}/dev/sessions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: modeField.value, players: Number(countField.value), bots: Number(botsField.value), difficulty: difficultyField.value }) });
    const body = await response.json(); if (!response.ok) throw new Error(body.error);
    sessionField.value = body.sessionId; notice.textContent = network?.connected ? `Session created: ${body.sessionId}. Still viewing ${network.sessionId}; join to switch.` : "Session created. Share its ID, then join.";
  } catch (error) { notice.textContent = `Create failed: ${String(error)}`; }
};
document.querySelector<HTMLButtonElement>("#join-session")!.onclick = async () => {
  const generation = ++joinGeneration, requestedSession = sessionField.value.trim();
  try {
    notice.textContent = "Connecting...";
    const next = await NetworkGameAdapter.connect(server, requestedSession, roleField.value === "spectator" ? "spectator" : "player");
    if (generation !== joinGeneration) { next.close(); return; }
    network?.close(); network = next; adapter = next; bindDebug(next.sessionId); (document.activeElement as HTMLElement | null)?.blur(); notice.textContent = `Joined session ${next.sessionId}.`;
  } catch (error) { if (generation === joinGeneration) notice.textContent = `Join failed: ${String(error)}`; }
};
document.querySelector<HTMLButtonElement>("#local-mode")!.onclick = () => { joinGeneration++; network?.close(); network = undefined; bindDebug(null); adapter = new LocalGameAdapter(); notice.textContent = "Local mode selected."; };

// Production: the lobby sends players here as /?match=<id>&role=player|spectator. Join that match automatically.
const matchParams = new URLSearchParams(window.location.search);
const lobbyMatch = matchParams.get("match");
let returningToLobby = false;
if (lobbyMatch) {
  notice.textContent = "Joining match...";
  NetworkGameAdapter.connect(server, lobbyMatch, matchParams.get("role") === "spectator" ? "spectator" : "player")
    .then(next => { network = next; adapter = next; notice.textContent = "Joined the match. Good luck!"; })
    .catch(error => { notice.textContent = `Could not join the match: ${error instanceof Error ? error.message : String(error)}. Go back to the lobby.`; });
}

class ArenaScene extends Phaser.Scene {
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private graphics!: Phaser.GameObjects.Graphics;
  private arena!: ArenaRenderer;
  private spectatorCenter = { x: 240, y: 208 };
  private cameraIdentity = "";
  private terrain = document.createElement("canvas");
  private mapCache = "";
  private hud!: Phaser.GameObjects.Text;
  private labels: Phaser.GameObjects.Text[] = [];
  private youMarker!: Phaser.GameObjects.Text;
  private labelCount = 0;
  private label(x: number, y: number, text: string): void {
    const label = this.labels[this.labelCount] ?? this.add.text(0, 0, "", { fontSize: "11px", color: "#ffffff", backgroundColor: "#132633" }).setDepth(30);
    this.labels[this.labelCount++] = label; label.setPosition(x, y).setText(text).setVisible(true);
  }

  constructor() { super("arena"); }
  preload(): void {
    this.load.spritesheet("basketball-star", basketballSheet, { frameWidth: 304, frameHeight: 323 });
    this.load.spritesheet("basketball-expressions", basketballExpressions, { frameWidth: 887, frameHeight: 887 });
  }
  create(): void {
    if (!this.input.keyboard) throw new Error("Keyboard input is unavailable");
    this.keys = this.input.keyboard.addKeys("W,A,S,D,UP,DOWN,LEFT,RIGHT,SPACE,ONE,TWO,THREE,FOUR,FIVE") as Record<string, Phaser.Input.Keyboard.Key>;
    this.input.keyboard.addCapture(["UP", "DOWN", "LEFT", "RIGHT"]);
    this.arena = new ArenaRenderer(this);
    this.graphics = this.add.graphics().setDepth(25);
    this.hud = this.add.text(5, 5, "", { fontSize: "13px", color: "#ffffff", backgroundColor: "#132633" }).setScrollFactor(0).setDepth(40);
    this.youMarker = this.add.text(0, 0, "YOU v", { fontSize: "13px", fontStyle: "bold", color: "#132633", backgroundColor: "#fff36b", padding: { x: 3, y: 1 } }).setDepth(41).setVisible(false);
    const { map } = adapter.snapshot();
    this.cameras.main.setZoom(2).setBounds(0, 0, map.width * map.tileSize, map.height * map.tileSize);
    this.renderSnapshot(adapter.snapshot());
  }
  update(_time: number, delta: number): void {
    debugElapsed += delta;
    if (network && !network.connected && botDebug.ticket()) bindDebug(null);
    if (import.meta.env.DEV && network?.connected && debugToggle.checked && !debugPending && debugElapsed >= 300) {
      debugElapsed = 0; debugPending = true;
      const active = network, ticket = botDebug.ticket()!, request = debugRequest = new AbortController();
      fetch(`${server}/dev/sessions/${encodeURIComponent(ticket.sessionId)}/bot-debug`, { signal: request.signal }).then(r => {
        if (!r.ok) throw new Error("Start server with BOT_DEBUG=1");
        return r.json() as Promise<BotDebug[]>;
      }).then(data => { if (active === network && active.connected && debugToggle.checked && botDebug.accept(ticket, data)) debugStatus.textContent = ""; }).catch(() => { if (!request.signal.aborted && active === network && active.connected && debugToggle.checked && botDebug.accept(ticket, [])) debugStatus.textContent = "Debug unavailable; start server with BOT_DEBUG=1"; }).finally(() => { if (debugRequest === request) { debugRequest = undefined; debugPending = false; } });
    }
    if (!debugToggle.checked || !network?.connected) { debugRequest?.abort(); debugRequest = undefined; debugPending = false; botDebug.clear(); debugStatus.textContent = ""; }
    const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLSelectElement;
    const input: MovementInput = {
      up: !typing && (this.keys.W.isDown || this.keys.UP.isDown),
      down: !typing && (this.keys.S.isDown || this.keys.DOWN.isDown),
      left: !typing && (this.keys.A.isDown || this.keys.LEFT.isDown),
      right: !typing && (this.keys.D.isDown || this.keys.RIGHT.isDown),
    };
    if (!typing && Phaser.Input.Keyboard.JustDown(this.keys.SPACE)) adapter.placeBomb();
    ["ONE", "TWO", "THREE", "FOUR", "FIVE"].forEach((key, index) => { if (!typing && Phaser.Input.Keyboard.JustDown(this.keys[key])) adapter.useItem(index); });
    adapter.setInput(input);
    adapter.advance(delta);
    const snapshot = adapter.snapshot();
    const player = snapshot.players.find(p => p.id === adapter.playerId);
    const cameraIdentity = network?.sessionId ?? "local";
    if (this.cameraIdentity !== cameraIdentity) {
      this.cameraIdentity = cameraIdentity; this.mapCache = "";
      this.spectatorCenter = { x: snapshot.map.width * snapshot.map.tileSize / 2, y: snapshot.map.height * snapshot.map.tileSize / 2 };
      this.cameras.main.setBounds(0, 0, snapshot.map.width * snapshot.map.tileSize, snapshot.map.height * snapshot.map.tileSize);
    }
    if (player && player.status !== "eliminated") this.spectatorCenter = cameraCenter(snapshot.map, player.x, player.y);
    else this.spectatorCenter = cameraCenter(snapshot.map, this.spectatorCenter.x + (Number(input.right) - Number(input.left)) * delta * .25, this.spectatorCenter.y + (Number(input.down) - Number(input.up)) * delta * .25);
    this.cameras.main.centerOn(this.spectatorCenter.x, this.spectatorCenter.y);
    const minimap = document.querySelector<HTMLCanvasElement>("#minimap")!, ctx = minimap.getContext("2d")!;
    const signature = `${snapshot.map.width}x${snapshot.map.height}:` + snapshot.map.tiles.map(row => row.map(tile => tile.type[0]).join("")).join("");
    if (signature !== this.mapCache) {
      this.mapCache = signature; this.terrain.width = minimap.width; this.terrain.height = minimap.height;
      const terrain = this.terrain.getContext("2d")!;
      for (const row of snapshot.map.tiles) for (const tile of row) {
        terrain.fillStyle = tile.type === "floor" ? "#dcece0" : tile.type === "destructible" ? "#b77a52" : "#526d77";
        terrain.fillRect(tile.x * minimap.width / snapshot.map.width, tile.y * minimap.height / snapshot.map.height, Math.ceil(minimap.width / snapshot.map.width), Math.ceil(minimap.height / snapshot.map.height));
      }
    }
    ctx.clearRect(0, 0, minimap.width, minimap.height); ctx.drawImage(this.terrain, 0, 0);
    for (const other of snapshot.players) if (other.status !== "eliminated") {
      const point = minimapPoint(snapshot.map, other.x, other.y, minimap.width, minimap.height);
      ctx.fillStyle = other.id === adapter.playerId && adapter.playerId ? "#fff36b" : "#dd5268";
      ctx.beginPath(); ctx.arc(point.x, point.y, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    const remaining = Math.max(0, 600 - snapshot.elapsedSeconds);
    const result = snapshot.result ? (snapshot.result.kind === "draw" ? "Draw" : `Winner: ${snapshot.result.teamId}`) : "";
    if (lobbyMatch && snapshot.result && network && !returningToLobby) {
      returningToLobby = true;
      notice.textContent = "Match over! Returning to the lobby...";
      setTimeout(() => { window.location.href = "/lobby"; }, 5000);
    }
    status.textContent = `${network ? `${network.status} | Session ${network.sessionId}` : "Local mode"} | ${network && !network.playerId ? "Spectator" : player?.status === "eliminated" ? "Spectator (eliminated)" : `Player ${adapter.playerId} / ${player?.teamId ?? ""}`} | ${Math.floor(remaining / 60)}:${String(Math.floor(remaining % 60)).padStart(2, "0")} ${player ? `| Speed: ${player.slowSeconds > 0 ? 50 : 100 + player.boots * 10}% (boots ${player.boots}) ${player.slowSeconds > 0 ? `| Slowed: ${player.slowSeconds.toFixed(1)}s` : ""}` : ""} ${result}`;
    this.renderSnapshot(snapshot);
  }
  private renderSnapshot(snapshot: GameSnapshot): void {
    const { map } = snapshot;
    this.graphics.clear();
    this.labels.forEach(label => label.setVisible(false)); this.labelCount = 0;
    this.arena.render(snapshot, this.time.now);
    const debug = botDebug.data[Number(debugBot.value)];
    if (debugToggle.checked && debug) {
      debugStatus.textContent = `${debug.state}: ${debug.reason}${debug.destination ? ` â†’ (${debug.destination.x}, ${debug.destination.y})` : ""}`;
      for (const danger of debug.danger) {
        if (danger.end <= 0 || danger.start > 5) continue;
        this.graphics.fillStyle(0xff3b32, 0.27);
        this.graphics.fillRect(danger.x * map.tileSize + 2, danger.y * map.tileSize + 2, map.tileSize - 4, map.tileSize - 4);
        this.label(danger.x * map.tileSize + 3, danger.y * map.tileSize + 3, `${Math.max(0, danger.start).toFixed(1)}s`);
      }
      this.graphics.lineStyle(3, 0xffee4f, 0.9);
      if (debug.position) {
        this.graphics.strokeCircle(debug.position.x, debug.position.y, 14);
        let prev = debug.position;
        for (const point of debug.path) { const next = { x: (point.x + 0.5) * map.tileSize, y: (point.y + 0.5) * map.tileSize }; this.graphics.lineBetween(prev.x, prev.y, next.x, next.y); prev = next; }
        if (debug.destination) this.graphics.strokeRect(debug.destination.x * map.tileSize + 5, debug.destination.y * map.tileSize + 5, map.tileSize - 10, map.tileSize - 10);
      }
    }
    const identity = lobbyMatch && !network ? null : localIdentity(snapshot, adapter.playerId);
    const local = identity?.player;
    this.hud.setText(identity ? `${identity.text}\n${local!.inventory.map((slot, i) => `${i + 1}: ${slot ? `${slot.type} x${slot.charges}` : "-"}`).join("  ")}` : "Spectator");
    this.youMarker.setVisible(false);
    for (const player of snapshot.players) {
      if (player.status === "eliminated") continue;
      if (identity && player.id === identity.player.id) {
        this.graphics.lineStyle(5, 0x132633);
        this.graphics.strokeEllipse(player.x, player.y - 15, 42, 55);
        this.graphics.lineStyle(3, 0xfff36b);
        this.graphics.strokeEllipse(player.x, player.y - 15, 42, 55);
        const position = markerPosition(player.x, player.y - 24, map.width * map.tileSize, map.height * map.tileSize, this.youMarker.width, this.youMarker.height);
        this.youMarker.setPosition(position.x, position.y).setVisible(true);
      }
      const number = snapshot.players.findIndex(p => p.id === player.id) + 1;
      this.label(player.x - 7, player.y - 46, player.status === "trapped" ? `${number}: ${Math.ceil(player.trappedSeconds)}s` : String(number));
    }
  }
}

new Phaser.Game({
  type: Phaser.AUTO, parent: "game", width: 960, height: 832, backgroundColor: "#132633",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH }, scene: ArenaScene,
});
