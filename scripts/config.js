// ════════════════════════════════════════════════════════════════════════
//  Донат-кубы — константы и общие помощники
// ════════════════════════════════════════════════════════════════════════

export const MODULE_ID = "donation-dice";
export const VERSION = "1.0.11";

export const CFG = {
  DICE: ["d4", "d6", "d8", "d10", "d12", "d20"],
  // Метка куба в формуле броска — по ней модуль узнаёт свой куб в готовом броске.
  FLAVOR: "донат",

  // Категории бросков d20 (ключ → подпись в настройках).
  ROLL_TYPES: {
    attack:        "Броски атаки",
    save:          "Спасброски",
    concentration: "Спасброски концентрации",
    check:         "Проверки характеристик",
    skill:         "Проверки навыков",
    tool:          "Проверки инструментов",
    initiative:    "Инициатива",
    death:         "Спасброски от смерти"
  },
  ROLL_TYPES_DEFAULT: {
    attack: true, save: true, concentration: true, check: true,
    skill: true, tool: true, initiative: false, death: false
  },

  // ── DonationAlerts ────────────────────────────────────────────────────
  DA: {
    // «Токен виджета»: тот же сокет, что слушает виджет оповещений в OBS.
    WIDGET_WS: "wss://socket.donationalerts.com/socket.io/?EIO={eio}&transport=websocket",
    WIDGET_TYPES: ["minor", "alert_widget"],   // типы слушателя для события add-user
    WIDGET_EIO: [3, 4],                 // версии протокола engine.io, пробуются по очереди
    // Официальный API (OAuth-приложение + Centrifugo). Выключен: API не пускает браузер (CORS).
    OAUTH_ENABLED: false,
    OAUTH_AUTHORIZE: "https://www.donationalerts.com/oauth/authorize",
    OAUTH_SCOPES: "oauth-user-show oauth-donation-subscribe",
    API: "https://www.donationalerts.com/api/v1",
    CENTRIFUGO_WS: "wss://centrifugo.donationalerts.com/connection/websocket",
    RECONNECT_MIN_MS: 2000,
    RECONNECT_MAX_MS: 30000,
    PING_MS: 25000
  },

  PROCESSED_KEEP: 200,                  // сколько id донатов помнить (защита от повторов)
  PENDING_TTL_MS: 10 * 60 * 1000,       // сколько ждать подтверждения броска после окна
  OVERLAY_DEBOUNCE_MS: 300,
  OVERLAY_DIR: "donation-dice",         // worlds/<мир>/donation-dice/state.json
  LOG_KEEP: 30                          // последних событий в журнале
};

export const LOG  = (...a) => console.log(`${MODULE_ID} |`, ...a);
export const WARN = (...a) => console.warn(`${MODULE_ID} |`, ...a);
export const ERR  = (...a) => console.error(`${MODULE_ID} |`, ...a);

export const esc = (s) => Handlebars.escapeExpression(String(s ?? ""));

export function setting(key) {
  try { return game.settings.get(MODULE_ID, key); }
  catch { return undefined; }
}

export function dieIcon(die) {
  const custom = String(setting("dieImage") ?? "").trim();
  if (custom) return custom;
  return `modules/${MODULE_ID}/icons/${CFG.DICE.includes(die) ? die : "d4"}.svg`;
}
