// ════════════════════════════════════════════════════════════════════════
//  Донат-кубы — данные для оверлея OBS
//  Клиент ГМа пишет worlds/<мир>/donation-dice/state.json; страница
//  modules/donation-dice/overlay/index.html читает файл раз в пару секунд.
//  Вход в Foundry оверлею не нужен.
// ════════════════════════════════════════════════════════════════════════
import { MODULE_ID, CFG, LOG, WARN, setting, dieIcon } from "./config.js";
import { rosterActors, count, isArmed, maxDice, dieType } from "./dice.js";

let timer = null;
let lastJson = "";
let dirReady = false;

const dir = () => `worlds/${game.world.id}/${CFG.OVERLAY_DIR}`;

export function overlayUrl() {
  const path = foundry.utils.getRoute(`modules/${MODULE_ID}/overlay/index.html`);
  return `${new URL(path, window.location.origin).href}?world=${encodeURIComponent(game.world.id)}`;
}

export function buildState() {
  const log = Array.isArray(setting("log")) ? setting("log") : [];
  const last = [...log].reverse().find(e => e.result === "grant" || e.result === "burn") ?? null;
  return {
    die: dieType(),
    dieImg: dieIcon(dieType()),
    max: maxDice(),
    characters: rosterActors().map(({ actor }) => ({
      id: actor.id, name: actor.name, img: actor.img, count: count(actor), armed: isArmed(actor)
    })),
    last: last ? { t: last.t, donor: last.donor, character: last.character, burned: last.result === "burn" } : null
  };
}

export function scheduleOverlay() {
  if (!game.user?.isGM) return;
  clearTimeout(timer);
  timer = setTimeout(() => write().catch(e => WARN("оверлей", e)), CFG.OVERLAY_DEBOUNCE_MS);
}

async function write() {
  if (!setting("overlayEnabled") || !game.users.activeGM?.isSelf) return;
  const json = JSON.stringify(buildState());
  if (json === lastJson) return;
  const FP = foundry.applications?.apps?.FilePicker?.implementation ?? foundry.applications.apps.FilePicker;
  if (!dirReady) {
    try { await FP.createDirectory("data", dir()); } catch { /* папка уже есть */ }
    dirReady = true;
  }
  const file = new File([json], "state.json", { type: "application/json" });
  await FP.upload("data", dir(), file, {}, { notify: false });
  lastJson = json;
  LOG("оверлей обновлён");
}

export function registerOverlayHooks() {
  Hooks.on("updateActor", (actor, changes) => {
    if (changes?.flags?.[MODULE_ID] || "name" in changes || "img" in changes) scheduleOverlay();
  });
}
