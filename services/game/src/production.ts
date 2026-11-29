import { createPublicKey } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createProductionApp } from "./production-app.js";
import { attachGameSockets } from "./production-socket.js";

// Production entry point (used by Docker). The development server in index.ts is unchanged.
const env = process.env;
const publicKeyPath = env.PUBLIC_KEY_PATH ?? "/keys/public/public.pem";
const frontendDir = env.FRONTEND_DIR ?? fileURLToPath(new URL("../../../frontend/dist", import.meta.url));
const publicDir = env.PUBLIC_DIR ?? fileURLToPath(new URL("../public", import.meta.url));
const allowedOrigins = (env.ALLOWED_ORIGINS ?? "http://localhost:8080").split(",").map(origin => origin.trim());

/** The key file's contents, but only if it is a complete, valid public key. */
function readPublicKey(): string | null {
  if (!existsSync(publicKeyPath)) return null;
  const pem = readFileSync(publicKeyPath, "utf8");
  try {
    createPublicKey(pem);
    return pem;
  } catch {
    return null; // missing or half-written
  }
}

// The auth container writes the public key the first time it starts, so wait for a valid one
let publicKey = readPublicKey();
for (let attempt = 1; publicKey === null; attempt++) {
  if (attempt > 60) throw new Error(`No valid public key at ${publicKeyPath}`);
  console.log(`Waiting for the auth server's public key (attempt ${attempt})`);
  await new Promise(resolve => setTimeout(resolve, 1000));
  publicKey = readPublicKey();
}

const app = createProductionApp({ publicKey, frontendDir, publicDir });
const http = createServer(app);
attachGameSockets(http, { publicKey, allowedOrigins });
const port = Number(env.PORT ?? 3000);
http.listen(port, "0.0.0.0", () => console.log(`Production app listening on port ${port}`));
