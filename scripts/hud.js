// ════════════════════════════════════════════════════════════════════════
//  Донат-кубы — кнопка на панели BG3 HUD
//  bg3-hud 1.11.0+ даёт api.registerSideButton. Модуля нет — кнопки нет.
// ════════════════════════════════════════════════════════════════════════
import { MODULE_ID, LOG, WARN, setting, dieIcon } from "./config.js";
import { inRoster, count, isArmed, maxDice, dieType, toggle } from "./dice.js";

export function refreshHud() {
  game.modules.get("bg3-hud")?.api?.hud?.requestRender?.();
}

// Скрипты модулей грузятся параллельно, поэтому наш «ready» может сработать
// раньше, чем bg3-hud выставит свой api (у разных клиентов — по-разному).
// Ждём api с повторами, а не проверяем один раз.
const RETRY_MS = 250;
const RETRY_MAX = 40;                 // до 10 секунд

export function registerHudButton(attempt = 0) {
  const mod = game.modules.get("bg3-hud");
  if (!mod?.active) return LOG("bg3-hud не активен — кнопки на панели не будет");
  const register = mod.api?.registerSideButton;
  if (typeof register !== "function") {
    if (!mod.api && attempt < RETRY_MAX) return void setTimeout(() => registerHudButton(attempt + 1), RETRY_MS);
    WARN(`нужен bg3-hud 1.11.0+ (api.registerSideButton); загружен ${mod.api?.VERSION ?? "без api"}`);
    ui.notifications.warn("Донат-кубы: у вас загружен старый bg3-hud (нужен 1.11.0+), кнопки куба на панели не будет. Обновите страницу через Ctrl+Shift+R.");
    return;
  }
  register({
    id: MODULE_ID,
    order: 10,
    render: ({ actor }) => {
      if (!setting("enabled") || !inRoster(actor)) return null;
      const n = count(actor), die = dieType(), armed = isArmed(actor);
      const tooltip = n <= 0
        ? `Донат-куб ${die}: кубов нет (0/${maxDice()})`
        : armed
          ? `Донат-куб ${die} <b>заявлен</b> — прибавится к следующему броску d20 и потратится.<br>Нажмите, чтобы отменить. Кубов: ${n}/${maxDice()}`
          : `Донат-куб ${die}: нажмите <b>до броска</b>, чтобы прибавить его к следующему d20.<br>Кубов: ${n}/${maxDice()}`;
      return { img: dieIcon(die), badge: n, active: armed, cls: `dd-hud-btn ${n <= 0 ? "dd-empty" : ""}`, tooltip };
    },
    onClick: ({ actor }) => toggle(actor)
  });
  LOG(`кнопка на BG3 HUD зарегистрирована (попытка ${attempt + 1})`);
  refreshHud();
}
