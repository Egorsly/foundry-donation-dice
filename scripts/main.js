// ════════════════════════════════════════════════════════════════════════
//  Донат-кубы (DonationAlerts) — точка входа
// ════════════════════════════════════════════════════════════════════════
import { MODULE_ID, VERSION, CFG, LOG, setting } from "./config.js";
import { registerSettings, DonationDiceConfig } from "./settings.js";
import * as D from "./dice.js";
import { da } from "./da.js";
import { handleDonation, simulate } from "./donations.js";
import { registerOverlayHooks, scheduleOverlay, overlayUrl, buildState } from "./overlay.js";
import { registerHudButton, refreshHud } from "./hud.js";

Hooks.once("init", () => {
  LOG(`старт v${VERSION}`);
  registerSettings();
  D.registerRollHooks();
  registerOverlayHooks();
  foundry.applications.handlebars.loadTemplates([`modules/${MODULE_ID}/templates/config.hbs`]);
});

Hooks.once("ready", () => {
  const api = {
    VERSION, CFG,
    count: D.count,                    // (actor) → число кубов
    isArmed: D.isArmed,                // (actor) → заявлен ли куб
    toggle: D.toggle,                  // (actor, state?) — заявить / снять
    grant: D.grant,                    // (actor, { donor, silent }) — выдать куб (ГМ)
    setCount: D.setCount,              // (actor, n)
    findCharacter: D.findCharacter,    // (текст) → актор из списка или null
    simulate,                          // ({ username, amount, message }) — тестовый донат (ГМ)
    handleDonation,
    da,                                // da.start(), da.stop(), da.status
    overlay: { url: overlayUrl, state: buildState, refresh: scheduleOverlay },
    openConfig: () => new DonationDiceConfig().render(true)
  };
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = api;
  globalThis.DonationDice = api;

  registerHudButton();
  refreshHud();

  if (game.user.isGM) {
    da.start();
    scheduleOverlay();
  }
  if (game.system.id !== "dnd5e" || !game.system.version.startsWith("6.1.")) ui.notifications.warn("Донат-кубы рассчитаны на систему dnd5e 6.1.x");
  LOG("готов", api);
});

// Кнопка в шапке окна настроек модулей не нужна — меню есть в «Настройки → Донат-кубы».
// Для ГМа дублируем быстрый вход кнопкой на панели токенов.
Hooks.on("getSceneControlButtons", (controls) => {
  if (!game.user?.isGM) return;
  const token = controls.tokens;
  if (!token) return;
  const tool = {
    name: "donationDice", title: "Донат-кубы: настройки", icon: "fas fa-hand-holding-dollar",
    button: true, onChange: () => new DonationDiceConfig().render(true)
  };
  tool.order = Object.keys(token.tools).length;
  token.tools[tool.name] = tool;
});
