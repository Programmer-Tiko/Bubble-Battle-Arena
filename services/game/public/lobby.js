// Lobby page: list/create/join rooms, teams, character, ready, start.
// All text from the server (room titles, usernames) is shown with textContent, never innerHTML.
(async () => {
  const $ = id => document.getElementById(id);
  const message = $("message");
  const show = (id, visible) => { $(id).hidden = !visible; };
  const cell = text => { const td = document.createElement("td"); td.textContent = text; return td; };
  const modeName = mode => (mode === "team" ? "Team Battle" : "Free-for-All");

  // Who am I? The cookie is HttpOnly, so ask the server.
  const me = await fetch("/api/me").then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (!me) {
    show("login-needed", true);
    return;
  }

  // The browser sends the auth cookie with the handshake; the server verifies it before accepting
  const socket = io({ transports: ["websocket"], reconnection: true });
  let room = null;
  let countdownTimer = null;

  /** Sends a lobby event and shows any error message. Resolves to the reply value or null. */
  const send = (event, ...args) => new Promise(resolve => {
    socket.timeout(5000).emit(event, ...args, (error, reply) => {
      if (error || !reply || !reply.ok) {
        message.textContent = error ? "The server didn't answer" : (reply && reply.error) || "Something went wrong";
        resolve(null);
      } else {
        message.textContent = "";
        resolve(reply.value === undefined ? true : reply.value);
      }
    });
  });

  // ---------- Room list ----------
  function renderRooms(rooms) {
    const body = $("rooms");
    body.replaceChildren();
    show("no-rooms", rooms.length === 0);
    for (const r of rooms) {
      const row = document.createElement("tr");
      row.append(
        cell(r.title + (r.visibility === "private" ? " (private)" : "")),
        cell(modeName(r.mode)),
        cell(`${r.players}/${r.maxPlayers}` + (r.spectators ? ` + ${r.spectators} watching` : "")),
        cell(r.status.replace("_", " ")),
      );
      const actions = document.createElement("td");
      const join = role => async () => {
        const password = r.visibility === "private" ? prompt("Room password") : undefined;
        if (r.visibility === "private" && password === null) return;
        await send("room:join", password === undefined ? { roomId: r.id, role } : { roomId: r.id, role, password });
      };
      const playButton = document.createElement("button");
      playButton.textContent = "Join";
      playButton.disabled = r.players >= r.maxPlayers || (r.status !== "waiting" && r.status !== "countdown");
      playButton.onclick = join("player");
      const watchButton = document.createElement("button");
      watchButton.textContent = "Watch";
      watchButton.className = "secondary";
      watchButton.onclick = join("spectator");
      actions.append(playButton, " ", watchButton);
      row.append(actions);
      body.append(row);
    }
  }

  // ---------- Current room ----------
  function renderRoom() {
    show("room-panel", room !== null);
    show("create-panel", room === null);
    show("list-panel", room === null);
    clearInterval(countdownTimer);
    if (!room) return;

    const mine = room.members.find(m => m.username === me.username);
    $("room-title").textContent = `${room.settings.title} (${modeName(room.settings.mode)})`;

    const status = $("status-line");
    if (room.status === "countdown") {
      const tick = () => { status.textContent = `Starting in ${Math.max(0, Math.ceil((room.countdownEndsAt - Date.now()) / 1000))}s...`; };
      tick();
      countdownTimer = setInterval(tick, 250);
    } else if (room.status === "results") {
      const result = room.lastResult;
      status.textContent = result && result.kind === "winner" ? `Match over! Winner: ${result.teamId}` : "Match over! It's a draw.";
    } else if (room.status === "in_game") {
      status.textContent = "Match in progress...";
    } else {
      const humans = room.members.filter(m => m.role === "player").length;
      const needed = room.settings.maxPlayers - room.settings.bots;
      status.textContent = humans < needed
        ? `Waiting for players: ${humans}/${needed} people (+ ${room.settings.bots} bots)`
        : "Waiting for everyone to be ready";
    }

    const body = $("members");
    body.replaceChildren();
    for (const m of room.members) {
      const row = document.createElement("tr");
      row.append(
        cell(m.username + (m.isHost ? " (host)" : "") + (m.username === me.username ? " (you)" : "") + (m.connected ? "" : " (away)")),
        cell(m.role),
        cell(m.teamId ?? "-"),
        cell(m.appearanceId === "basketball-star" ? "Basketball Star" : "Random Chibi"),
        cell(m.role === "spectator" ? "-" : m.isHost ? "host" : m.ready ? "yes" : "no"),
      );
      body.append(row);
    }
    $("bots-line").textContent = room.settings.bots ? `+ ${room.settings.bots} ${room.settings.botDifficulty} bot(s)` : "";

    const editable = (room.status === "waiting" || room.status === "countdown") && mine && mine.role === "player";
    const team = $("team");
    show("team-label", room.settings.mode === "team" && !!editable);
    if (room.settings.mode === "team") {
      const colors = ["red", "blue", "green", "yellow"].slice(0, room.settings.maxPlayers / 2);
      team.replaceChildren(...colors.map(c => new Option(c, c, false, mine && mine.teamId === c)));
    }
    $("appearance").value = (mine && mine.appearanceId) || "";
    $("appearance").disabled = !editable;
    $("ready").hidden = !editable || !mine || mine.isHost;
    $("ready").textContent = mine && mine.ready ? "Not ready" : "Ready";
    $("start").hidden = !editable || !mine || !mine.isHost;

    // When the match starts, go to the game page and join it
    if (room.status === "in_game" && room.matchId && mine) {
      const role = mine.role === "player" ? "player" : "spectator";
      window.location.href = `/?match=${encodeURIComponent(room.matchId)}&role=${role}`;
    }
  }

  // ---------- Controls ----------
  $("create-form").addEventListener("submit", async event => {
    event.preventDefault();
    const data = new FormData(event.target);
    const request = {
      title: data.get("title"),
      mode: data.get("mode"),
      maxPlayers: Number(data.get("maxPlayers")),
      visibility: data.get("visibility"),
      bots: Number(data.get("bots")),
      botDifficulty: data.get("botDifficulty"),
    };
    if (request.visibility === "private") request.password = data.get("password");
    await send("room:create", request);
  });
  $("team").onchange = () => send("room:team", { teamId: $("team").value });
  $("appearance").onchange = () => send("room:appearance", { appearanceId: $("appearance").value || null });
  $("ready").onclick = () => {
    const mine = room && room.members.find(m => m.username === me.username);
    send("room:ready", { ready: !(mine && mine.ready) });
  };
  $("start").onclick = () => send("room:start");
  $("leave").onclick = async () => {
    if (await send("room:leave")) { room = null; renderRoom(); }
  };

  // ---------- Server events ----------
  socket.on("connect", async () => {
    const rooms = await send("lobby:list");
    if (rooms) renderRooms(rooms);
    renderRoom();
  });
  socket.on("lobby:rooms", renderRooms);
  socket.on("room:state", state => {
    room = state.members.some(m => m.username === me.username) ? state : null;
    renderRoom();
  });
  socket.on("session:end", ({ reason }) => {
    message.textContent = reason === "replaced"
      ? "You opened the game somewhere else, so this page was disconnected."
      : "Your session ended. Please log in again.";
    socket.io.opts.reconnection = false;
  });
  socket.on("connect_error", () => { message.textContent = "Can't connect to the game server. Are you logged in?"; });
})();
