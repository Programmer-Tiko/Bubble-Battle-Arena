import type { IncomingMessage, Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import type {
  ClientEvents, LobbyClientEvents, LobbyServerEvents, MovementInput, Reply, ServerEvents, TeamColor,
} from "@bubble/shared";
import { identityFromCookieHeader, type VerifiedIdentity } from "./jwt.js";
import { Match } from "./rooms/match.js";
import { RoomError, RoomManager, TEAM_COLORS } from "./rooms/room-manager.js";

type AllClientEvents = ClientEvents & LobbyClientEvents;
type AllServerEvents = ServerEvents & LobbyServerEvents;
type GameSocket = Socket<AllClientEvents, AllServerEvents>;

export interface SocketOptions {
  publicKey: string;
  /** Exact origins allowed to open a WebSocket (Cross-Site WebSocket Hijacking protection). */
  allowedOrigins: string[];
  /** How often to look for expired tokens on open connections. */
  expiryCheckMs?: number;
  /** A page refresh briefly closes the connection; only leave the room if it doesn't come back in time. */
  disconnectGraceMs?: number;
  countdownMs?: number;
  resultsMs?: number;
}

const ALL_EVENTS = [
  "lobby:list", "room:create", "room:join", "room:leave", "room:team", "room:ready", "room:start", "room:appearance",
  "join", "move", "bomb", "item",
];

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** Exactly these keys and no others (extra fields are rejected, not ignored). */
const hasKeys = (x: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every(k => Object.hasOwn(x, k)) && Object.keys(x).every(k => required.includes(k) || optional.includes(k));
const seqValid = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** The identity verified during the handshake is stored on the HTTP request of the upgrade. */
interface AuthedRequest extends IncomingMessage { identity?: VerifiedIdentity }

/**
 * Production WebSocket layer: lobby/rooms and gameplay on one Socket.IO server.
 * Every connection is authenticated BEFORE the WebSocket upgrade completes; the identity
 * from the verified JWT is the only identity used. Messages never carry a username or player ID.
 */
export function attachGameSockets(http: HttpServer, options: SocketOptions) {
  const io = new Server<AllClientEvents, AllServerEvents>(http, {
    transports: ["websocket"],
    maxHttpBufferSize: 4096,
    // Runs on the handshake request, before the 101 Switching Protocols response
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (!origin || !options.allowedOrigins.includes(origin)) {
        callback("Origin not allowed", false);
        return;
      }
      const identity = identityFromCookieHeader(req.headers.cookie, options.publicKey);
      if (!identity) {
        callback("Not logged in", false);
        return;
      }
      (req as AuthedRequest).identity = identity;
      callback(null, true);
    },
  });

  const matches = new Map<string, Match>();
  /** Newest connection per account. A newer one replaces the older one ("duplicate login" policy). */
  const sockets = new Map<string, GameSocket>();

  const rooms = new RoomManager({
    countdownMs: options.countdownMs,
    resultsMs: options.resultsMs,
    onRoomChanged: room => { io.to(`room:${room.id}`).emit("room:state", room); },
    onLobbyChanged: summaries => { io.to("lobby").emit("lobby:rooms", summaries); },
    onStartMatch: request => {
      try {
        const match = new Match(request, {
          onSnapshot: snapshot => { io.to(`match:${request.matchId}`).emit("snapshot", snapshot); },
          onFinished: result => {
            io.to(`match:${request.matchId}`).emit("finished", result);
            rooms.finishMatch(request.roomId, request.matchId, result);
            // Keep the finished match briefly so late viewers still get the final snapshot
            setTimeout(() => matches.delete(request.matchId), 60_000).unref();
          },
        });
        matches.set(request.matchId, match);
      } catch (error) {
        console.error("Could not start match", error);
        rooms.finishMatch(request.roomId, request.matchId, { kind: "draw" });
      }
    },
  });

  const identityOf = (socket: GameSocket): VerifiedIdentity => (socket.request as AuthedRequest).identity!;

  /** Puts the socket in the Socket.IO room for the Room Manager room this account is in (or none). */
  const syncRoom = (socket: GameSocket) => {
    const current = rooms.roomOf(identityOf(socket).subject);
    for (const name of socket.rooms) if (name.startsWith("room:") && name !== `room:${current?.id}`) socket.leave(name);
    if (current) {
      socket.join(`room:${current.id}`);
      socket.emit("room:state", current);
    }
  };

  const endSession = (socket: GameSocket, reason: "logout" | "expired" | "replaced") => {
    socket.emit("session:end", { reason });
    socket.disconnect(true);
  };

  // Tokens expire while connections stay open: check them regularly, not just at the handshake
  const expiryTimer = setInterval(() => {
    const now = Date.now() / 1000;
    for (const socket of sockets.values()) if (identityOf(socket).expiresAt <= now) endSession(socket, "expired");
  }, options.expiryCheckMs ?? 30_000);
  expiryTimer.unref();

  io.on("connection", (socket: GameSocket) => {
    const identity = identityOf(socket);
    const { subject } = identity;

    const previous = sockets.get(subject);
    sockets.set(subject, socket);
    if (previous) {
      // Clear the old connection's movement before closing it, so the character doesn't keep walking
      for (const match of matches.values()) match.clearInput(subject);
      endSession(previous, "replaced");
    }
    rooms.reconnected(subject);
    syncRoom(socket);

    // Per-connection state: reset for every new connection, including reconnects
    let match: Match | null = null;
    let lastMove = -1;
    let lastAction = -1;
    let windowStart = Date.now();
    let messages = 0;

    const reply = (callback: unknown, result: Reply<unknown>) => { if (typeof callback === "function") callback(result); };
    const allowed = () => {
      if (identity.expiresAt <= Date.now() / 1000) {
        endSession(socket, "expired");
        return false;
      }
      const now = Date.now();
      if (now - windowStart >= 1000) { windowStart = now; messages = 0; }
      return ++messages <= 90; // at most 90 messages per second per connection
    };

    /** Runs a lobby action: RoomErrors are safe to show, anything else becomes a generic error. */
    const lobbyAction = (callback: unknown, action: () => unknown) => {
      if (!allowed()) { reply(callback, { ok: false, error: "Too many requests" }); return; }
      try {
        const value = action();
        syncRoom(socket);
        reply(callback, { ok: true, value });
      } catch (error) {
        reply(callback, { ok: false, error: error instanceof RoomError ? error.message : "Invalid request" });
      }
    };

    // Unknown event names close the connection
    socket.onAny(event => { if (!ALL_EVENTS.includes(event)) socket.disconnect(true); });

    // ---------- Lobby ----------
    socket.on("lobby:list", callback => lobbyAction(callback, () => {
      socket.join("lobby");
      return rooms.summaries();
    }));

    socket.on("room:create", (request, callback) => lobbyAction(callback, () => {
      if (!isRecord(request) || !hasKeys(request, ["title", "mode", "maxPlayers", "visibility", "bots", "botDifficulty"], ["password"])) {
        throw new RoomError("Invalid room settings");
      }
      return rooms.create(identity, request as never);
    }));

    socket.on("room:join", (request, callback) => lobbyAction(callback, () => {
      if (!isRecord(request) || !hasKeys(request, ["roomId", "role"], ["password"]) || typeof request.roomId !== "string" ||
        (request.role !== "player" && request.role !== "spectator") || (request.password !== undefined && typeof request.password !== "string")) {
        throw new RoomError("Invalid join request");
      }
      return rooms.join(identity, request as never);
    }));

    socket.on("room:leave", callback => lobbyAction(callback, () => { rooms.leave(subject); }));

    socket.on("room:team", (request, callback) => lobbyAction(callback, () => {
      if (!isRecord(request) || !hasKeys(request, ["teamId"]) || !TEAM_COLORS.includes(request.teamId as TeamColor)) throw new RoomError("Invalid team");
      rooms.setTeam(subject, request.teamId as TeamColor);
    }));

    socket.on("room:ready", (request, callback) => lobbyAction(callback, () => {
      if (!isRecord(request) || !hasKeys(request, ["ready"]) || typeof request.ready !== "boolean") throw new RoomError("Invalid ready request");
      rooms.setReady(subject, request.ready);
    }));

    socket.on("room:start", callback => lobbyAction(callback, () => { rooms.start(subject); }));

    socket.on("room:appearance", (request, callback) => lobbyAction(callback, () => {
      if (!isRecord(request) || !hasKeys(request, ["appearanceId"])) throw new RoomError("Invalid character");
      rooms.setAppearance(subject, request.appearanceId);
    }));

    // ---------- Gameplay ----------
    socket.on("join", (request, callback) => {
      if (!allowed() || typeof callback !== "function" || match || !isRecord(request) || !hasKeys(request, ["sessionId", "role"]) ||
        typeof request.sessionId !== "string" || (request.role !== "player" && request.role !== "spectator")) {
        reply(callback, { ok: false, error: "Invalid join" });
        return;
      }
      const found = matches.get(request.sessionId);
      if (!found) { reply(callback, { ok: false, error: "That match isn't running" }); return; }
      // Authorization: players must be in the trusted roster; spectators must be members of the match's room
      const seat = found.seatOf(subject);
      if (request.role === "player" && !seat) { reply(callback, { ok: false, error: "You are not a player in this match" }); return; }
      if (request.role === "spectator" && !seat && rooms.memberRole(found.roomId, subject) === null) {
        reply(callback, { ok: false, error: "Join the room first to watch this match" });
        return;
      }
      match = found;
      socket.join(`match:${found.id}`);
      const asPlayer = request.role === "player" ? seat : null;
      if (asPlayer) found.clearInput(subject); // reconnecting player: start from a stopped character
      reply(callback, { ok: true, value: { playerId: asPlayer?.playerId ?? null, teamId: asPlayer?.teamId ?? null, snapshot: found.snapshot() } });
    });

    socket.on("move", (command, callback) => {
      if (!allowed() || typeof callback !== "function" || !match || !isRecord(command) || !hasKeys(command, ["seq", "input"]) ||
        !seqValid(command.seq) || command.seq <= lastMove || !isRecord(command.input) || !hasKeys(command.input, ["up", "down", "left", "right"]) ||
        Object.values(command.input).some(v => typeof v !== "boolean")) {
        reply(callback, { ok: false, error: "Invalid movement" });
        return;
      }
      lastMove = command.seq;
      const accepted = match.setInput(subject, command.input as unknown as MovementInput);
      reply(callback, accepted ? { ok: true, value: undefined } : { ok: false, error: "Not an active player" });
    });

    const action = (command: unknown, callback: unknown, kind: "bomb" | "item") => {
      if (!allowed() || typeof callback !== "function" || !match || !isRecord(command) ||
        !hasKeys(command, kind === "bomb" ? ["seq"] : ["seq", "slot"]) || !seqValid(command.seq) || command.seq <= lastAction ||
        (kind === "item" && (!Number.isInteger(command.slot) || (command.slot as number) < 0 || (command.slot as number) > 4))) {
        reply(callback, { ok: false, error: "Invalid action" });
        return;
      }
      lastAction = command.seq;
      const accepted = kind === "bomb" ? match.placeBomb(subject) : match.useItem(subject, command.slot as number);
      reply(callback, accepted ? { ok: true, value: undefined } : { ok: false, error: "Action unavailable" });
    };
    socket.on("bomb", (command, callback) => action(command, callback, "bomb"));
    socket.on("item", (command, callback) => action(command, callback, "item"));

    socket.on("disconnect", () => {
      // Only the newest connection of an account speaks for it; a replaced socket changes nothing
      if (sockets.get(subject) !== socket) return;
      sockets.delete(subject);
      match?.clearInput(subject);
      setTimeout(() => { if (!sockets.has(subject)) rooms.disconnected(subject); }, options.disconnectGraceMs ?? 5_000).unref();
    });
  });

  return {
    io,
    rooms,
    matches,
    close: async () => {
      clearInterval(expiryTimer);
      for (const match of matches.values()) match.stop();
      rooms.dispose();
      await new Promise<void>(resolve => io.close(() => resolve()));
    },
  };
}
