import Phaser from "phaser";
import type { GameSnapshot, MovementInput } from "@bubble/shared";
import { LocalGameAdapter, type GameAdapter } from "./adapter";
import { NetworkGameAdapter } from "./network";
import { SessionDebug } from "./session-debug";
import { selfMarker, teammateMarkers } from "./identity";
import { ArenaRenderer } from "./arena-renderer";
import { fitArena } from "./viewport";
import { gameplayHud } from "./gameplay-hud";
import { GameplayHudView } from "./gameplay-hud-view";
import basketballSheet from "./assets/basketball-star-dribble-v2.png?url";
import basketballExpressions from "./assets/basketball-expressions.png?url";
import "./style.css";



let adapter: GameAdapter = new LocalGameAdapter();
let network: NetworkGameAdapter | undefined;
document.querySelector<HTMLElement>("#dev-controls")!.hidden = !import.meta.env.DEV;
const hudTime = document.querySelector<HTMLElement>("#match-time")!;
const hudMode = document.querySelector<HTMLElement>("#match-mode")!;
const hudRole = document.querySelector<HTMLElement>("#match-role")!;
const hudResult = document.querySelector<HTMLElement>("#match-result")!;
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
    sessionField.value = body.sessionId; notice.textContent = network?.connected ? "Session created. Join to switch." : "Session created. Share its ID, then join.";
  } catch (error) { notice.textContent = `Create failed: ${String(error)}`; }
};
document.querySelector<HTMLButtonElement>("#join-session")!.onclick = async () => {
  const generation = ++joinGeneration, requestedSession = sessionField.value.trim();
  try {
    notice.textContent = "Connecting...";
    const next = await NetworkGameAdapter.connect(server, requestedSession, roleField.value === "spectator" ? "spectator" : "player");
    if (generation !== joinGeneration) { next.close(); return; }
    network?.close(); network = next; adapter = next; bindDebug(next.sessionId); (document.activeElement as HTMLElement | null)?.blur(); notice.textContent = "";
  } catch (error) { if (generation === joinGeneration) notice.textContent = `Join failed: ${String(error)}`; }
};
document.querySelector<HTMLButtonElement>("#local-mode")!.onclick = () => { joinGeneration++; network?.close(); network = undefined; bindDebug(null); adapter = new LocalGameAdapter(); notice.textContent = ""; };

// Production: the lobby sends players here as /?match=<id>&role=player|spectator. Join that match automatically.
const matchParams = new URLSearchParams(window.location.search);
const lobbyMatch = matchParams.get("match");
let returningToLobby = false;
if (lobbyMatch) {
  notice.textContent = "Joining match...";
  NetworkGameAdapter.connect(server, lobbyMatch, matchParams.get("role") === "spectator" ? "spectator" : "player")
    .then(next => { network = next; adapter = next; notice.textContent = ""; })
    .catch(error => { notice.textContent = `Could not join the match: ${error instanceof Error ? error.message : String(error)}. Go back to the lobby.`; });
}

class ArenaScene extends Phaser.Scene {
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private graphics!: Phaser.GameObjects.Graphics;
  private arena!: ArenaRenderer;
  private hudView!: GameplayHudView;
  private cameraMap = "";
  private labels: Phaser.GameObjects.Text[] = [];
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
    const icon = (name: string) => (this.textures.get(`item-${name}`).getSourceImage() as HTMLCanvasElement).toDataURL();
    this.hudView = new GameplayHudView({ boots: icon("boots"), capacity: icon("capacity"), range: icon("range"), banana: icon("banana"), slowdown: icon("slowdown") });
    this.graphics = this.add.graphics().setDepth(25);
    this.updateCamera(adapter.snapshot());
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
    this.updateCamera(snapshot);
    const hud = gameplayHud(snapshot, lobbyMatch && !network ? "" : adapter.playerId);
    hudTime.textContent = hud.time;
    hudMode.textContent = hud.mode;
    hudRole.textContent = hud.effect === "Eliminated" ? "ELIMINATED" : hud.role;
    hudRole.hidden = !hudRole.textContent;
    hudResult.textContent = network && !network.connected ? "Connection lost" : hud.result;
    hudResult.hidden = !hudResult.textContent;
    this.hudView.render(hud);
    if (lobbyMatch && snapshot.result && network && !returningToLobby) {
      returningToLobby = true;
      notice.textContent = "Match over! Returning to the lobby...";
      setTimeout(() => { window.location.href = "/lobby"; }, 5000);
    }
    this.renderSnapshot(snapshot);
  }
  private updateCamera(snapshot: GameSnapshot): void {
    const width = snapshot.map.width * snapshot.map.tileSize, height = snapshot.map.height * snapshot.map.tileSize;
    const key = `${width}x${height}`;
    if (key === this.cameraMap) return;
    this.cameraMap = key;
    this.cameras.main.setZoom(Math.min(896 / width, 576 / height)).centerOn(width / 2, height / 2);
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
    const playerId = lobbyMatch && !network ? "" : adapter.playerId;
    const marker = selfMarker(snapshot, playerId);
    if (marker) {
      const { x, y, halfWidth, height } = marker;
      this.graphics.fillStyle(0x006fe6);
      this.graphics.fillTriangle(x - halfWidth, y, x + halfWidth, y, x, y + height);
      this.graphics.lineStyle(1, 0xffffff);
      this.graphics.strokeTriangle(x - halfWidth, y, x + halfWidth, y, x, y + height);
    }
    for (const { x, y, halfWidth, height, color } of teammateMarkers(snapshot, playerId)) {
      const centerY = y + height / 2;
      this.graphics.fillStyle(color);
      this.graphics.fillPoints([{ x, y }, { x: x + halfWidth, y: centerY }, { x, y: y + height }, { x: x - halfWidth, y: centerY }], true);
      this.graphics.lineStyle(1, 0xffffff);
      this.graphics.strokePoints([{ x, y }, { x: x + halfWidth, y: centerY }, { x, y: y + height }, { x: x - halfWidth, y: centerY }], true);
    }
    for (const player of snapshot.players) {
      if (player.status === "trapped") this.label(player.x + map.tileSize * .62, player.y - map.tileSize * .95, `${Math.ceil(player.trappedSeconds)}s`);
    }
  }
}

const gameElement = document.querySelector<HTMLElement>("#game")!;
function resizeArena(): void {
  const parent = gameElement.parentElement!;
  const style = getComputedStyle(parent);
  const availableWidth = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const bottom = document.querySelector<HTMLElement>("#bottom-hud")!;
  const bottomSpace = bottom.hidden ? 0 : bottom.offsetHeight + parseFloat(getComputedStyle(bottom).marginTop);
  const availableHeight = window.innerHeight - gameElement.getBoundingClientRect().top - bottomSpace - 8;
  const size = fitArena(availableWidth, availableHeight, 896, 576);
  gameElement.style.width = `${size.width}px`;
  gameElement.style.height = `${size.height}px`;
}
window.addEventListener("resize", resizeArena);
new ResizeObserver(resizeArena).observe(document.querySelector("#match-hud")!);
new ResizeObserver(resizeArena).observe(document.querySelector("#bottom-hud")!);
new ResizeObserver(resizeArena).observe(document.querySelector("#dev-controls")!);
new ResizeObserver(resizeArena).observe(notice);
new MutationObserver(resizeArena).observe(document.body, { childList: true });
resizeArena();

new Phaser.Game({
  type: Phaser.AUTO, parent: "game", width: 896, height: 576, backgroundColor: "#132633",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH }, scene: ArenaScene,
});
