import type { ItemType } from "@bubble/shared";
import type { gameplayHud } from "./gameplay-hud";

type Hud = ReturnType<typeof gameplayHud>;
type Icons = Record<ItemType, string>;

/** Stable DOM nodes prevent a snapshot from replacing the HUD at every animation frame. */
export class GameplayHudView {
  private readonly root = document.querySelector<HTMLElement>("#bottom-hud")!;
  private readonly passives = document.querySelector<HTMLElement>("#passive-items")!;
  private readonly slots = document.querySelector<HTMLElement>("#match-inventory")!;
  private previous = "";
  constructor(private readonly icons: Icons) {}
  render(hud: Hud): void {
    const signature = JSON.stringify([hud.passive, hud.inventory, hud.effect]);
    if (signature === this.previous) return;
    this.previous = signature;
    this.root.hidden = !hud.passive;
    this.passives.replaceChildren(); this.slots.replaceChildren();
    if (!hud.passive) return;
    const addPassive = (type: ItemType, label: string, value: string) => {
      const item = document.createElement("span"); item.className = "passive-item";
      item.setAttribute("aria-label", `${label}: ${value}`); item.title = `${label}: ${value}`;
      const image = document.createElement("img"); image.src = this.icons[type]; image.alt = "";
      const count = document.createElement("span"); count.textContent = value;
      item.append(image, count); this.passives.append(item);
    };
    addPassive("boots", "Boots", String(hud.passive.boots));
    addPassive("capacity", "Bomb capacity", String(hud.passive.capacity));
    addPassive("range", "Blast range", String(hud.passive.range));
    if (hud.effect.startsWith("Slowed")) addPassive("slowdown", "Slowed", hud.effect.replace("Slowed ", ""));
    hud.inventory.forEach((slot, i) => {
      const el = document.createElement("div"); el.className = `item-slot${slot ? "" : " empty"}`;
      const description = slot ? `Slot ${i + 1}: ${slot.type}, ${slot.charges} charges` : `Slot ${i + 1}: empty`;
      el.setAttribute("aria-label", description); el.title = description;
      const key = document.createElement("span"); key.className = "slot-key"; key.textContent = String(i + 1); el.append(key);
      if (slot) {
        const img = document.createElement("img"); img.src = this.icons[slot.type]; img.alt = "";
        const count = document.createElement("span"); count.className = "slot-count"; count.textContent = String(slot.charges);
        el.append(img, count);
      }
      this.slots.append(el);
    });
  }
}
