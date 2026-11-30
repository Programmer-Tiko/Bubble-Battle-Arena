import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io, type Socket } from "socket.io-client";
import type { GameState, RoomState } from "@bubble/shared";
import type { Game } from "@bubble/engine";
import { afterEach, describe, expect, it } from "vitest";
import { JWT_AUDIENCE, JWT_ISSUER } from "../src/jwt.js";
import { attachGameSockets } from "../src/production-socket.js";

/** A fresh RSA key pair as PEM text, like the auth server creates. */
function pemKeys() {
  return generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}
const keys = pemKeys();
const otherKeys = pemKeys();
const ORIGIN = "http://localhost:8080";

function token(subject: string, username: string, expiresIn = 3600, key = keys.privateKey) {
  return jwt.sign({ username }, key, { algorithm: "RS256", subject, issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn });
}

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

function start(options: { expiryCheckMs?: number } = {}) {
  const http = createServer();
  const server = attachGameSockets(http, { publicKey: keys.publicKey, allowedOrigins: [ORIGIN], countdownMs: 50, resultsMs: 50, disconnectGraceMs: 50, ...options });
  http.listen(0);
  cleanups.push(() => server.close());
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

  const connect = (headers: Record<string, string>) => {
    const socket: Socket = io(url, { transports: ["websocket"], reconnection: false, extraHeaders: headers });
    cleanups.push(() => { socket.disconnect(); });
    return socket;
  };
  /** Resolves "connected" or the handshake error message. */
  const outcome = (socket: Socket) => new Promise<string>(resolve => {
    socket.once("connect", () => resolve("connected"));
    socket.once("connect_error", error => resolve(`rejected: ${error.message}`));
  });
  const user = async (subject: string, username: string) => {
    const socket = connect({ Cookie: `token=${token(subject, username)}`, Origin: ORIGIN });
    expect(await outcome(socket)).toBe("connected");
    return socket;
  };
  return { server, connect, outcome, user };
}

const call = (socket: Socket, event: string, ...args: unknown[]) =>
  new Promise<{ ok: boolean; value?: any; error?: string }>(resolve => socket.emit(event, ...args, resolve));
const next = <T>(socket: Socket, event: string) => new Promise<T>(resolve => socket.once(event, resolve));
const waitFor = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(r => setTimeout(r, 10)); };

const soloRoom = { title: "Solo", mode: "ffa", maxPlayers: 4, visibility: "public", bots: 3, botDifficulty: "easy" };

describe("WebSocket handshake security", () => {
  it("rejects missing, forged, and expired tokens, and other origins, before upgrading", async () => {
    const { connect, outcome } = start();
    expect(await outcome(connect({ Origin: ORIGIN }))).toMatch(/rejected/);
    expect(await outcome(connect({ Cookie: `token=${token("1", "alice", 3600, otherKeys.privateKey)}`, Origin: ORIGIN }))).toMatch(/rejected/);
    expect(await outcome(connect({ Cookie: `token=${token("1", "alice", -10)}`, Origin: ORIGIN }))).toMatch(/rejected/);
    expect(await outcome(connect({ Cookie: `token=${token("1", "alice")}`, Origin: "http://evil.example" }))).toMatch(/rejected/);
    expect(await outcome(connect({ Cookie: `token=${token("1", "alice")}` }))).toMatch(/rejected/); // no Origin at all
    expect(await outcome(connect({ Cookie: `token=${token("1", "alice")}`, Origin: ORIGIN }))).toBe("connected");
  });

  it("ends a connection when its token expires while it is open", async () => {
    const { connect, outcome } = start({ expiryCheckMs: 50 });
    const socket = connect({ Cookie: `token=${token("1", "alice", 1)}`, Origin: ORIGIN });
    expect(await outcome(socket)).toBe("connected");
    expect(await next<{ reason: string }>(socket, "session:end")).toEqual({ reason: "expired" });
  });

  it("replaces an older connection of the same account (duplicate login)", async () => {
    const { user } = start();
    const first = await user("1", "alice");
    const ended = next<{ reason: string }>(first, "session:end");
    await user("1", "alice");
    expect(await ended).toEqual({ reason: "replaced" });
  });
});

describe("lobby and match over WebSockets", () => {
  it("uses the verified identity, never one sent in a message", async () => {
    const { user } = start();
    const alice = await user("1", "alice");
    const forged = await call(alice, "room:create", { ...soloRoom, username: "admin" });
    expect(forged).toMatchObject({ ok: false });
    const room = await call(alice, "room:create", soloRoom);
    expect(room.value.members[0]).toMatchObject({ username: "alice", isHost: true });
  });

  it("runs a full match: create, start, join as player, move, and receive snapshots", async () => {
    const { user, server } = start();
    const alice = await user("1", "alice");
    await call(alice, "lobby:list");
    const created = await call(alice, "room:create", soloRoom);
    const roomId = created.value.id;

    const inGame = new Promise<RoomState>(resolve => alice.on("room:state", (s: RoomState) => { if (s.status === "in_game") resolve(s); }));
    expect(await call(alice, "room:start")).toMatchObject({ ok: true });
    const state = await inGame;
    expect(state.matchId).toBeTruthy();
    await waitFor(() => server.matches.has(state.matchId!));

    // The game page connects again (new socket) and joins the match as a player
    const game = await user("1", "alice");
    const joined = await call(game, "join", { sessionId: state.matchId, role: "player" });
    expect(joined.ok).toBe(true);
    expect(joined.value.playerId).toBeTruthy();
    expect(joined.value.snapshot.players).toHaveLength(4);
    expect([joined.value.snapshot.map.width, joined.value.snapshot.map.height]).toEqual([28, 18]);
    const snapshot = await next<{ tick: number }>(game, "snapshot");
    expect(snapshot.tick).toBeGreaterThan(0);
    expect(await call(game, "move", { seq: 0, input: { up: true, down: false, left: false, right: false } })).toMatchObject({ ok: true });
    expect(await call(game, "move", { seq: 0, input: { up: true, down: false, left: false, right: false } })).toMatchObject({ ok: false }); // replayed seq
    expect(await call(game, "move", { seq: 1, input: { up: true, down: false, left: false, right: false }, playerId: "x" })).toMatchObject({ ok: false }); // extra field

    // Someone who is not in the roster can't play, and can't watch without joining the room
    const bob = await user("2", "bob");
    expect(await call(bob, "join", { sessionId: state.matchId, role: "player" })).toMatchObject({ ok: false });
    const spectate = await user("2", "bob");
    expect(await call(spectate, "join", { sessionId: state.matchId, role: "spectator" })).toMatchObject({ ok: false });
    expect(await call(spectate, "room:join", { roomId, role: "spectator" })).toMatchObject({ ok: true });
    const watching = await call(spectate, "join", { sessionId: state.matchId, role: "spectator" });
    expect(watching).toMatchObject({ ok: true, value: { playerId: null } });
    expect(await call(spectate, "bomb", { seq: 0 })).toMatchObject({ ok: false }); // spectators can't act
  });

  it("gives a late spectator and reconnecting player the same in-progress supply state", async () => {
    const { user, server } = start();
    const host = await user("supply-host", "host");
    const created = await call(host, "room:create", soloRoom);
    const started = new Promise<RoomState>(resolve => host.on("room:state", s => { if (s.status === "in_game") resolve(s); }));
    await call(host, "room:start"); const room = await started;
    await waitFor(() => server.matches.has(room.matchId!));
    const match = server.matches.get(room.matchId!)!; match.stop();
    const game = (match as unknown as { game: Game }).game;
    const state = (game as unknown as { state: GameState }).state;
    state.tick = 5399; state.elapsedSeconds = state.tick / 30; match.tick();
    const drops = state.balloon!.drops;
    const midway = (drops[1].landAt + drops[2].landAt) / 2;
    state.tick = Math.floor(midway * 30) - 1; state.elapsedSeconds = state.tick / 30; match.tick();
    const original = match.snapshot();
    expect(original.balloon?.drops.some(drop => drop.landed)).toBe(true);
    expect(original.balloon?.drops.some(drop => !drop.landed)).toBe(true);
    const observer = await user("supply-viewer", "viewer");
    expect(await call(observer, "room:join", { roomId: created.value.id, role: "spectator" })).toMatchObject({ ok: true });
    const viewing = await call(observer, "join", { sessionId: room.matchId, role: "spectator" });
    expect(viewing.value.snapshot).toEqual(original);
    const reconnect = await user("supply-host", "host");
    const rejoined = await call(reconnect, "join", { sessionId: room.matchId, role: "player" });
    expect(rejoined.value.snapshot).toEqual(original);
    expect(rejoined.value.snapshot.balloon.drops).toEqual(viewing.value.snapshot.balloon.drops);
  });

  it("rejects unknown events by disconnecting", async () => {
    const { user } = start();
    const alice = await user("1", "alice");
    const closed = next(alice, "disconnect");
    alice.emit("admin:give-me-everything", {});
    await closed;
    expect(alice.connected).toBe(false);
  });
});
