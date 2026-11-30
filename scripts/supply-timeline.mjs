// Local-only inspection: npm run build && node scripts/supply-timeline.mjs
// Runs the real engine in a separate process; it does not change the server or expose an endpoint.
import { Game } from "../packages/engine/dist/index.js";

const game = new Game(["local-test"], { seed: 2026 }, { speed: 0 });
const state = game.state;
state.tick = 5399; state.elapsedSeconds = state.tick / 30;
const released = new Set(), landed = new Set();
console.log("Simulating the authoritative 180-second supply event at 30 ticks/second.");
const timer = setInterval(() => {
  game.step(); const snapshot = game.getSnapshot(), balloon = snapshot.balloon;
  if (!balloon) { clearInterval(timer); console.log("Flight complete."); return; }
  for (const drop of balloon.drops) {
    if (!released.has(drop.id) && snapshot.elapsedSeconds >= drop.releaseAt) {
      released.add(drop.id); console.log(`${snapshot.elapsedSeconds.toFixed(2)}s release #${drop.id} ${drop.type} at (${drop.x}, ${drop.y})`);
    }
    if (drop.landed && !landed.has(drop.id)) {
      landed.add(drop.id); console.log(`${snapshot.elapsedSeconds.toFixed(2)}s land    #${drop.id} ${drop.type} at (${drop.x}, ${drop.y})`);
    }
  }
}, 1000 / 30);
