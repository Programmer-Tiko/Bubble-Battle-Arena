import type { BombState, GameSnapshot, GameState, MovementInput, ItemType, TrapType, GroundItem } from "@bubble/shared";
import { generateMap, type MapConfig } from "./map.js";
import { seededRandom } from "./random.js";
import { DEFAULT_MOVEMENT_CONFIG, movePlayer, type MovementConfig } from "./movement.js";
import { visitBlast } from "./blast.js";

const IDLE: MovementInput = { up: false, down: false, left: false, right: false };
const freshRandom = () => globalThis.crypto?.getRandomValues
  ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000
  : Math.random();
/** Provisional values until the team agrees on limits and visual duration. */
export interface MatchConfig { mode: "ffa" | "team"; teams?: Record<string, string>; timeLimitSeconds?: number }
export interface ItemConfig { /** @deprecated Initial loot now uses weighted box occupancy. */ initialOtherPerType: number; chargesPerHazard: number }
export const DEFAULT_ITEM_CONFIG: ItemConfig = { initialOtherPerType: 2, chargesPerHazard: 1 };
export interface BombConfig { fuseSeconds: number; explosionSeconds: number; initialCapacity: number; maxCapacity: number; maxRange: number; stopAtDestructible: boolean; repeatedHit: "ignore" | "reset" | "eliminate" }
export const DEFAULT_BOMB_CONFIG: BombConfig = { fuseSeconds: 3, explosionSeconds: 0.3, initialCapacity: 1, maxCapacity: Infinity, maxRange: Infinity, stopAtDestructible: true, repeatedHit: "ignore" };

/** One headless match. Player-player collision is intentionally unresolved. */
export class Game {
  private state: GameState;
  private inputs = new Map<string, MovementInput>();
  private movement: MovementConfig;
  private bombConfig: BombConfig;
  private itemConfig: ItemConfig;
  private upgrades = new Map<string, { capacity: number; range: number }>();
  private nextBombId = 0;
  private bombEscape = new Map<number, Set<string>>();
  // Former crate tiles remain solid only while the blasts that destroyed them persist.
  private crateBlastBlockers = new Map<number, Set<number>>();
  private nextItemId = 0;
  private hiddenLoot = new Map<number, ItemType>();
  private supplyRandom: () => number;
  private nextSupplyIndex = 0;
  private pendingSupply: { x: number; y: number }[] | null = null;
  private hitExplosions = new Map<number, Set<string>>();
  private match?: MatchConfig;
  constructor(playerIds: string[], mapConfig: Partial<MapConfig> = {}, movementConfig: Partial<MovementConfig> = {}, bombConfig: Partial<BombConfig> = {}, match?: MatchConfig, itemConfig: Partial<ItemConfig> = {}) {
    if (playerIds.length < 1 || playerIds.length > 8 || new Set(playerIds).size !== playerIds.length || playerIds.some(id => !id)) {
      throw new RangeError("Expected 1?8 distinct, nonempty player IDs");
    }
    if (match) {
      if (match.mode !== "ffa" && match.mode !== "team") throw new RangeError("Unknown match mode");
      if (playerIds.length < 4 || (match.mode === "team" && playerIds.length % 2 !== 0)) throw new RangeError("Invalid match roster");
      if (match.timeLimitSeconds !== undefined && (!Number.isFinite(match.timeLimitSeconds) || match.timeLimitSeconds <= 0 || match.timeLimitSeconds > 600)) throw new RangeError("Invalid match duration");
      if (match.mode === "team") {
        const teams = playerIds.map(id => match.teams?.[id]);
        if (teams.some(team => typeof team !== "string" || !team)) throw new RangeError("Each player needs a team");
        const counts = new Map<string, number>();
        for (const team of teams as string[]) counts.set(team, (counts.get(team) ?? 0) + 1);
        if ([...counts.values()].some(count => count !== 2)) throw new RangeError("Teams require two players");
      }
      this.match = { ...match, teams: match.teams && { ...match.teams } };
    }
    // Explicit seeds retain reproducible simulations; ordinary matches need fresh,
    // private randomness rather than the fixed default map seed.
    this.supplyRandom = mapConfig.seed === undefined ? freshRandom : seededRandom(mapConfig.seed ^ 0x5a17b411);
    const { map, spawns } = generateMap({ ...mapConfig, playerCount: playerIds.length });
    this.movement = { ...DEFAULT_MOVEMENT_CONFIG, ...movementConfig };
    if (!Number.isFinite(this.movement.speed) || this.movement.speed < 0 || !Number.isFinite(this.movement.timestepSeconds) || this.movement.timestepSeconds <= 0 ||
        !Number.isFinite(this.movement.playerRadius) || this.movement.playerRadius <= 0 || this.movement.playerRadius * 2 >= map.tileSize) {
      throw new RangeError("Invalid movement configuration");
    }
    this.itemConfig = { ...DEFAULT_ITEM_CONFIG, ...itemConfig };
    if (!Number.isInteger(this.itemConfig.initialOtherPerType) || this.itemConfig.initialOtherPerType < 0 || !Number.isInteger(this.itemConfig.chargesPerHazard) || this.itemConfig.chargesPerHazard < 1) throw new RangeError("Invalid item configuration");
    this.bombConfig = { ...DEFAULT_BOMB_CONFIG, ...bombConfig };
    const b = this.bombConfig;
    if (!Number.isFinite(b.fuseSeconds) || b.fuseSeconds <= 0 || !Number.isFinite(b.explosionSeconds) || b.explosionSeconds <= 0 ||
        !Number.isInteger(b.initialCapacity) || b.initialCapacity < 1 || !(Number.isInteger(b.maxCapacity) || b.maxCapacity === Infinity) || b.maxCapacity < b.initialCapacity ||
        !(Number.isInteger(b.maxRange) || b.maxRange === Infinity) || b.maxRange < 1 || typeof b.stopAtDestructible !== "boolean" || !["ignore", "reset", "eliminate"].includes(b.repeatedHit)) throw new RangeError("Invalid bomb configuration");
    for (const id of playerIds) this.upgrades.set(id, { capacity: b.initialCapacity, range: 1 });
    this.state = { tick: 0, elapsedSeconds: 0, result: null, map, bombs: [], explosions: [], players: playerIds.map((id, i) => ({ id, teamId: match?.mode === "team" ? match.teams![id] : id, x: (spawns[i].x + 0.5) * map.tileSize, y: (spawns[i].y + 0.5) * map.tileSize, status: "alive", trappedSeconds: 0, boots: 0, capacityUpgrades: 0, rangeUpgrades: 0, inventory: Array(5).fill(null), slowSeconds: 0, slide: null, direction: { ...IDLE } })), items: [], balloon: null, supplyPreview: null };
    // Use a separate stream so initial placement cannot alter balloon drops.
    const itemRandom = seededRandom((mapConfig.seed === undefined ? Math.floor(freshRandom() * 0x100000000) : mapConfig.seed) ^ 0x317e6a21);
    const available = map.tiles.flat().filter(t => t.type === "destructible");
    const count = Math.round(available.length * .3);
    const types: ItemType[] = Array.from({ length: count }, () => {
      const roll = itemRandom();
      return roll < .20 ? "boots" : roll < .45 ? "capacity" : roll < .70 ? "range" : roll < .85 ? "banana" : "slowdown";
    });
    // Keep a small number of boots for spatial balancing when the sample is sparse.
    const minimumBoots = Math.min(4, Math.ceil(count * .2));
    let bootsNeeded = minimumBoots - types.filter(type => type === "boots").length;
    for (let i = 0; i < types.length && bootsNeeded > 0; i++) if (types[i] !== "boots") { types[i] = "boots"; bootsNeeded--; }
    // Shuffling candidates makes tie-breaking and the remaining box selection seeded.
    for (let i = available.length - 1; i > 0; i--) { const j = Math.floor(itemRandom() * (i + 1)); [available[i], available[j]] = [available[j], available[i]]; }
    // Estimate distances after boxes are cleared, but never through permanent walls.
    const cell = (x: number, y: number) => y * map.width + x;
    const distances = spawns.map(spawn => {
      const dist = new Int32Array(map.width * map.height).fill(-1), queue = [cell(spawn.x, spawn.y)];
      dist[queue[0]] = 0;
      for (let q = 0; q < queue.length; q++) {
        const at = queue[q], x = at % map.width, y = Math.floor(at / map.width);
        for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
          const nx = x + dx, ny = y + dy, next = cell(nx, ny);
          const tile = map.tiles[ny]?.[nx];
          if (tile && tile.type !== "indestructible" && dist[next] < 0) { dist[next] = dist[at] + 1; queue.push(next); }
        }
      }
      return dist;
    });
    const candidates = [...available];
    const bootTiles = candidates.slice(0, Math.min(4, types.filter(type => type === "boots").length));
    const score = () => {
      let worst = 0, closest = Infinity, total = 0;
      for (const dist of distances) {
        let nearest = Infinity;
        for (const t of bootTiles) { const d = dist[cell(t.x, t.y)]; if (d >= 0) nearest = Math.min(nearest, d); }
        if (!Number.isFinite(nearest)) nearest = map.width * map.height;
        worst = Math.max(worst, nearest); closest = Math.min(closest, nearest); total += nearest;
      }
      return [2 * worst + (worst - closest), total];
    };
    // Coordinate descent is bounded and keeps equal-score random tie order.
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < bootTiles.length; i++) {
      let best = bootTiles[i], [bestWorst, bestTotal] = score();
      for (const candidate of candidates) {
        if (bootTiles.some((t, j) => j !== i && t === candidate)) continue;
        bootTiles[i] = candidate;
        const [worst, total] = score();
        if (worst < bestWorst || (worst === bestWorst && total < bestTotal)) { best = candidate; bestWorst = worst; bestTotal = total; }
      }
      bootTiles[i] = best;
    }
    for (const t of bootTiles) {
      available.splice(available.indexOf(t), 1); this.hiddenLoot.set(cell(t.x, t.y), "boots");
    }
    let balancedBoots = bootTiles.length;
    for (const type of types) {
      if (type === "boots" && balancedBoots > 0) { balancedBoots--; continue; }
      const t = available.pop()!;
      this.hiddenLoot.set(cell(t.x, t.y), type);
    }
  }
  setInput(playerId: string, input: MovementInput): void {
    if (!this.state.players.some(p => p.id === playerId)) throw new RangeError("Unknown player");
    if ([input.up, input.down, input.left, input.right].some(value => typeof value !== "boolean")) throw new TypeError("Invalid movement input");
    this.inputs.set(playerId, { ...input });
  }
  private addItem(type: ItemType, x: number, y: number, kind: GroundItem["kind"], ownerId?: string, quantity = 1): void {
    this.state.items.push({ id: this.nextItemId++, type, x, y, kind, ownerId, active: kind !== "trap", ...(quantity > 1 ? { quantity } : {}) });
  }
  /** Select floor tiles uniformly without replacement, regardless of occupants or danger. */
  private selectSupplyTiles(): { x: number; y: number }[] {
    const tiles = this.state.map.tiles.flat().filter(tile => tile.type === "floor");
    const count = Math.min(4 + Math.floor(this.supplyRandom() * 3), tiles.length);
    for (let i = 0; i < count; i++) {
      const j = i + Math.floor(this.supplyRandom() * (tiles.length - i));
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    return tiles.slice(0, count).map(({ x, y }) => ({ x, y }));
  }
  private announceSupply(scheduledAt: number): void {
    this.pendingSupply = this.selectSupplyTiles();
    this.state.supplyPreview = { announcedAt: this.state.elapsedSeconds, scheduledAt, tiles: this.pendingSupply.map(tile => ({ ...tile })) };
  }
  private spawnSupply(startedAt: number): void {
    const durationSeconds = 20;
    const tiles = this.pendingSupply ?? this.selectSupplyTiles();
    const types: ItemType[] = ["boots", "capacity", "range", "banana", "slowdown"];
    const chosen = tiles.map(() => types[Math.floor(this.supplyRandom() * types.length)]);
    if (chosen.length > 1 && chosen.every(type => type === chosen[0])) {
      const first = types.indexOf(chosen[0]);
      chosen[chosen.length - 1] = types[(first + 1 + Math.floor(this.supplyRandom() * (types.length - 1))) % types.length];
    }
    const sorted = tiles.map((tile, index) => ({ ...tile, type: chosen[index], order: index }))
      .sort((a, b) => a.x - b.x || a.order - b.order);
    const drops = sorted.map((tile, index) => {
      const sameColumn = sorted.filter(other => other.x === tile.x);
      const position = sameColumn.indexOf(tile);
      // Match the linear flight from one tile outside each edge to the tile centre.
      // Closely spaced same-column releases stay visually near their real targets.
      const offset = (position - (sameColumn.length - 1) / 2) * .12;
      const releaseAt = startedAt + durationSeconds * (tile.x + 1.5) / (this.state.map.width + 2) + offset;
      return { id: this.nextItemId++, type: tile.type, x: tile.x, y: tile.y, releaseAt, landAt: releaseAt + .9, landed: false };
    });
    this.state.balloon = { startedAt, durationSeconds, drops };
    this.pendingSupply = null;
    this.state.supplyPreview = null;
  }
  /** Place one inventory charge on the current tile. Slots are zero-based. */
  useItem(playerId: string, slot: number): boolean {
    const p = this.state.players.find(p => p.id === playerId);
    if (!p) throw new RangeError("Unknown player");
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) throw new RangeError("Invalid slot");
    const item = p.inventory[slot];
    if (p.status !== "alive" || this.state.result || !item) return false;
    const x = Math.floor(p.x / this.state.map.tileSize), y = Math.floor(p.y / this.state.map.tileSize);
    if (this.state.items.some(i => i.x === x && i.y === y)) return false;
    this.addItem(item.type, x, y, "trap", p.id);
    if (--item.charges === 0) p.inventory[slot] = null;
    return true;
  }
  private collect(p: GameState["players"][number], item: GroundItem): boolean {
    const quantity = item.quantity ?? 1;
    if (item.type === "boots") p.boots += quantity;
    else if (item.type === "capacity" || item.type === "range") {
      const stats = this.upgrades.get(p.id)!;
      const capacity = item.type === "capacity";
      const available = capacity ? this.bombConfig.maxCapacity - stats.capacity : this.bombConfig.maxRange - stats.range;
      const collected = Math.min(quantity, available);
      if (collected <= 0) return false;
      if (capacity) { stats.capacity += collected; p.capacityUpgrades += collected; }
      else { stats.range += collected; p.rangeUpgrades += collected; }
      if (collected < quantity) { item.quantity = quantity - collected; return false; }
    }
    else {
      const index = p.inventory.findIndex(s => s?.type === item.type);
      const empty = p.inventory.findIndex(s => s === null);
      const target = index >= 0 ? index : empty;
      if (target < 0) return false;
      const type = item.type as TrapType;
      if (!p.inventory[target]) p.inventory[target] = { type, charges: 0 };
      p.inventory[target]!.charges += quantity * (type === "banana" ? 2 : 5);
    }
    return true;
  }
  private dropItems(p: GameState["players"][number]): void {
    const groups: { type: ItemType; kind: GroundItem["kind"]; count: number }[] = [];
    for (const [type, count] of [["boots", p.boots], ["capacity", p.capacityUpgrades], ["range", p.rangeUpgrades]] as const)
      if (count) groups.push({ type, kind: "pickup", count });
    for (const slot of p.inventory) if (slot) groups.push({ type: slot.type, kind: "hazard", count: Math.ceil(slot.charges / this.itemConfig.chargesPerHazard) });
    const size = this.state.map.tileSize;
    const floors = this.state.map.tiles.flat().filter(t => t.type === "floor");
    const free = floors.filter(t => !this.state.bombs.some(b => b.x === t.x && b.y === t.y) && !this.state.items.some(i => i.x === t.x && i.y === t.y) && !this.state.players.some(other => other.status !== "eliminated" && Math.floor(other.x / size) === t.x && Math.floor(other.y / size) === t.y));
    const tiles = free.length ? free : floors;
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = Math.floor(freshRandom() * (i + 1)); [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    // Preserve round-robin placement while bounding objects by tiles and item groups.
    let offset = 0;
    for (const group of groups) {
      if (!tiles.length) break;
      const base = Math.floor(group.count / tiles.length), extra = group.count % tiles.length;
      for (let i = 0; i < tiles.length; i++) {
        const quantity = base + (i < extra ? 1 : 0);
        if (quantity) { const tile = tiles[(offset + i) % tiles.length]; this.addItem(group.type, tile.x, tile.y, group.kind, undefined, quantity); }
      }
      offset = (offset + extra) % tiles.length;
    }
    p.boots = p.capacityUpgrades = p.rangeUpgrades = 0; p.inventory = Array(5).fill(null);
  }
  /** Upgrade hooks for the later item system. */
  upgradeBomb(playerId: string, kind: "capacity" | "range"): void {
    const stats = this.upgrades.get(playerId);
    if (!stats) throw new RangeError("Unknown player");
    if (kind === "capacity") stats.capacity = Math.min(this.bombConfig.maxCapacity, stats.capacity + 1);
    else if (kind === "range") stats.range = Math.min(this.bombConfig.maxRange, stats.range + 1);
    else throw new TypeError("Unknown upgrade");
  }
  placeBomb(playerId: string): boolean {
    const player = this.state.players.find(p => p.id === playerId);
    const stats = this.upgrades.get(playerId);
    if (!player || !stats) throw new RangeError("Unknown player");
    if (player.status !== "alive" || this.state.result) return false;
    const x = Math.floor(player.x / this.state.map.tileSize), y = Math.floor(player.y / this.state.map.tileSize);
    if (this.state.map.tiles[y]?.[x]?.type !== "floor") return false;
    if (this.state.bombs.some(b => b.x === x && b.y === y) || this.state.bombs.filter(b => b.ownerId === playerId).length >= stats.capacity) return false;
    const bomb = { id: this.nextBombId++, ownerId: playerId, x, y, remainingSeconds: this.bombConfig.fuseSeconds, range: stats.range };
    this.state.bombs.push(bomb);
    this.bombEscape.set(bomb.id, new Set(this.state.players.filter(p => this.overlapsBomb(p, bomb)).map(p => p.id)));
    return true;
  }
  private overlapsBomb(player: { x: number; y: number }, bomb: { x: number; y: number }): boolean {
    const size = this.state.map.tileSize, r = this.movement.playerRadius;
    return player.x + r > bomb.x * size && player.x - r < (bomb.x + 1) * size &&
      player.y + r > bomb.y * size && player.y - r < (bomb.y + 1) * size;
  }
  private detonate(initial: BombState, destroyed: Map<number, Set<number>>): void {
    const queue = [initial];
    const pending = new Set([initial.id]);
    for (let i = 0; i < queue.length; i++) {
      const bomb = queue[i];
      this.state.bombs = this.state.bombs.filter(b => b.id !== bomb.id);
      this.bombEscape.delete(bomb.id);
      const blast = (x: number, y: number): boolean => {
        const tile = this.state.map.tiles[y]?.[x];
        if (!tile || tile.type === "indestructible") return false;
        this.state.explosions.push({ id: bomb.id, x, y, remainingSeconds: this.bombConfig.explosionSeconds });
        const chained = this.state.bombs.find(b => b.x === x && b.y === y);
        if (chained && !pending.has(chained.id)) { pending.add(chained.id); queue.push(chained); }
        if (tile.type === "destructible") {
          const key = y * this.state.map.width + x;
          const blasts = destroyed.get(key) ?? new Set<number>();
          blasts.add(bomb.id); destroyed.set(key, blasts);
          return !this.bombConfig.stopAtDestructible;
        }
        return true;
      };
      visitBlast(bomb.x, bomb.y, bomb.range, blast);
    }
  }
  /** Advance exactly one configured fixed timestep. */
  step(): void {
    if (this.state.result) return;
    for (const id of this.bombEscape.keys()) if (!this.state.bombs.some(b => b.id === id)) this.bombEscape.delete(id);
    const crateObstacles = [...this.crateBlastBlockers.keys()].map(key => ({ x: key % this.state.map.width, y: Math.floor(key / this.state.map.width) }));
    const before = this.state.players.map(p => ({ ...p }));
    this.state.players = this.state.players.map(p => {
      if (p.status !== "alive") return p;
      const input = p.slide ?? this.inputs.get(p.id) ?? IDLE;
      if (!p.slide && (Number(input.right) !== Number(input.left) || Number(input.down) !== Number(input.up))) p.direction = { ...input };
      const speed = this.movement.speed * (p.slowSeconds > 0 ? 0.5 : 1 + p.boots * 0.1);
      for (const b of this.state.bombs) if (!this.overlapsBomb(p, b)) this.bombEscape.get(b.id)?.delete(p.id);
      const obstacles = [...this.state.bombs.filter(b => !this.bombEscape.get(b.id)?.has(p.id)), ...crateObstacles];
      const moved = movePlayer(p, input, this.state.map, { ...this.movement, speed }, obstacles);
      for (const b of this.state.bombs) if (!this.overlapsBomb(moved, b)) this.bombEscape.get(b.id)?.delete(p.id);
      if (p.slide && Math.hypot(moved.x-p.x, moved.y-p.y) + 1e-8 < speed * this.movement.timestepSeconds) moved.slide = null;
      return moved;
    });
    const dt = this.movement.timestepSeconds;
    this.state.explosions = this.state.explosions.filter(e => (e.remainingSeconds -= dt) > 1e-9);
    for (const [key, ids] of this.crateBlastBlockers) {
      const x = key % this.state.map.width, y = Math.floor(key / this.state.map.width);
      if (!this.state.explosions.some(e => e.x === x && e.y === y && ids.has(e.id))) this.crateBlastBlockers.delete(key);
    }
    for (const bomb of this.state.bombs) bomb.remainingSeconds -= dt;
    // All expired bombs and their chains see the same terrain at the start of
    // this tick's detonation phase. Commit destruction and loot only afterwards.
    const destroyed = new Map<number, Set<number>>();
    for (const bomb of [...this.state.bombs]) {
      if (bomb.remainingSeconds <= 1e-9 && this.state.bombs.some(b => b.id === bomb.id)) this.detonate(bomb, destroyed);
    }
    for (const [key, ids] of destroyed) {
      const x = key % this.state.map.width, y = Math.floor(key / this.state.map.width);
      this.crateBlastBlockers.set(key, ids);
      this.state.map.tiles[y][x].type = "floor";
      const loot = this.hiddenLoot.get(key);
      if (loot) { this.hiddenLoot.delete(key); this.addItem(loot, x, y, "pickup"); }
    }
    for (const player of this.state.players) {
      if (player.status === "trapped") {
        player.trappedSeconds = Math.max(0, player.trappedSeconds - dt);
        if (player.trappedSeconds <= 1e-9) player.status = "eliminated";
      }
      const x = Math.floor(player.x / this.state.map.tileSize), y = Math.floor(player.y / this.state.map.tileSize);
      for (const explosion of this.state.explosions) {
        if (explosion.x !== x || explosion.y !== y) continue;
        const hits = this.hitExplosions.get(explosion.id) ?? new Set<string>();
        this.hitExplosions.set(explosion.id, hits);
        if (hits.has(player.id)) continue;
        hits.add(player.id);
        if (player.status === "alive") { player.status = "trapped"; player.trappedSeconds = 10; }
        else if (player.status === "trapped" && this.bombConfig.repeatedHit === "reset") player.trappedSeconds = 10;
        else if (player.status === "trapped" && this.bombConfig.repeatedHit === "eliminate") player.status = "eliminated";
      }
    }
    for (const p of this.state.players) {
      if (p.slowSeconds > 0) p.slowSeconds = Math.max(0, p.slowSeconds - dt);
      if (p.status !== "alive") p.slide = null;
      const x = Math.floor(p.x / this.state.map.tileSize), y = Math.floor(p.y / this.state.map.tileSize);
      for (const item of [...this.state.items]) {
        if (item.kind === "trap" && !item.active && item.ownerId === p.id && (item.x !== x || item.y !== y)) item.active = true;
      }
    }
    for (const p of this.state.players) {
      if (p.status !== "alive") continue;
      const x = Math.floor(p.x / this.state.map.tileSize), y = Math.floor(p.y / this.state.map.tileSize);
      for (const item of [...this.state.items]) {
        if (item.x !== x || item.y !== y || !item.active) continue;
        if (item.kind === "pickup") { if (!this.collect(p, item)) continue; }
        else if (item.type === "slowdown") p.slowSeconds = 10;
        else if (item.type === "banana") {
          const input = p.slide ?? this.inputs.get(p.id) ?? IDLE;
          p.slide = (Number(input.right) !== Number(input.left) || Number(input.down) !== Number(input.up)) ? { ...input } : { ...p.direction };
          if (!p.slide.up && !p.slide.down && !p.slide.left && !p.slide.right) p.slide = null;
        }
        this.state.items = this.state.items.filter(i => i.id !== item.id);
      }
    }
    const activeExplosions = new Set(this.state.explosions.map(e => e.id));
    for (const id of this.hitExplosions.keys()) if (!activeExplosions.has(id)) this.hitExplosions.delete(id);
    // Resolve contact using the whole movement segment; enemy contact takes priority.
    const radius = this.movement.playerRadius * 2;
    for (const target of this.state.players.filter(p => p.status === "trapped")) {
      const contacts = this.state.players.filter((p, i) => {
        if (p.id === target.id || p.status !== "alive") return false;
        const start = before[i];
        // X and then Y match the collision resolution path.
        const horizontal = Math.abs(start.y - target.y) < radius && Math.min(start.x, p.x) < target.x + radius && Math.max(start.x, p.x) > target.x - radius;
        const vertical = Math.abs(p.x - target.x) < radius && Math.min(start.y, p.y) < target.y + radius && Math.max(start.y, p.y) > target.y - radius;
        return horizontal || vertical;
      });
      if (contacts.some(p => p.teamId !== target.teamId)) target.status = "eliminated";
      else if (contacts.some(p => p.teamId === target.teamId)) { target.status = "alive"; target.trappedSeconds = 0; }
    }
    for (const p of this.state.players) if (p.status === "eliminated" && before.find(old => old.id === p.id)?.status !== "eliminated") this.dropItems(p);
    this.state.tick++;
    this.state.elapsedSeconds = this.state.tick * dt;
    if (this.match) {
      const survivors = this.state.players.filter(p => p.status !== "eliminated");
      const counts = new Map<string, number>();
      for (const player of survivors) counts.set(player.teamId, (counts.get(player.teamId) ?? 0) + 1);
      if (counts.size <= 1) this.state.result = counts.size ? { kind: "winner", teamId: counts.keys().next().value! } : { kind: "draw" };
      else if (this.state.elapsedSeconds + 1e-9 >= (this.match.timeLimitSeconds ?? 600)) {
        const maximum = Math.max(...counts.values());
        const winners = [...counts].filter(([, count]) => count === maximum);
        this.state.result = winners.length === 1 ? { kind: "winner", teamId: winners[0][0] } : { kind: "draw" };
      }
    }
    const schedule = [180, 360, 540];
    if (this.state.result) { this.pendingSupply = null; this.state.supplyPreview = null; this.state.balloon = null; }
    while (!this.state.result && this.nextSupplyIndex < schedule.length) {
      const scheduledAt = schedule[this.nextSupplyIndex];
      if (!this.state.supplyPreview && this.state.elapsedSeconds + 1e-9 >= scheduledAt - 1) this.announceSupply(scheduledAt);
      if (this.state.elapsedSeconds + 1e-9 < scheduledAt) break;
      this.spawnSupply(scheduledAt); this.nextSupplyIndex++;
    }
    const balloon = this.state.balloon;
    if (balloon && !this.state.result) {
      for (const drop of balloon.drops) if (!drop.landed && this.state.elapsedSeconds + 1e-9 >= drop.landAt) {
        drop.landed = true;
        this.state.items.push({ id: drop.id, type: drop.type, x: drop.x, y: drop.y, kind: "pickup", active: true, supplyDroppedAt: balloon.startedAt });
      }
      if (this.state.elapsedSeconds + 1e-9 >= balloon.startedAt + balloon.durationSeconds) this.state.balloon = null;
    }
  }
  /** Return a detached authoritative copy; hidden loot is kept outside game state. */
  getSnapshot(): GameSnapshot { return structuredClone(this.state); }
}
