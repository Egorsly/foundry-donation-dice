// ════════════════════════════════════════════════════════════════════════
//  Донат-кубы — разбор доната: порог → персонаж в тексте → выдача куба
//  Выполняется на клиенте ГМа, у которого подключён DonationAlerts.
// ════════════════════════════════════════════════════════════════════════
import { MODULE_ID, CFG, LOG, WARN, ERR, esc, setting } from "./config.js";
import { findCharacter, grant, say, dieType } from "./dice.js";
import { scheduleOverlay } from "./overlay.js";

let chain = Promise.resolve();

/**
 * d: { id, username, amount, currency, message, test }
 * amount — сумма в основной валюте стримера (если DonationAlerts её прислал).
 */
export function handleDonation(d) {
  chain = chain.then(() => process(d)).catch(e => ERR("обработка доната", e));
  return chain;
}

async function process(d) {
  if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return null;
  if (!setting("enabled")) { LOG("модуль выключен, донат пропущен", d); return null; }

  // защита от повторов (переподключение сокета, два клиента ГМа)
  if (d.id != null) {
    const seen = Array.isArray(setting("processed")) ? [...setting("processed")] : [];
    const key = String(d.id);
    if (seen.includes(key)) { LOG("повтор доната, пропуск", key); return null; }
    // Вход записан отдельно от результата. Не повторять сомнительную выдачу.
    seen.push(key);
    await game.settings.set(MODULE_ID, "processed", seen.slice(-CFG.PROCESSED_KEEP));
  }

  const amount = Number(d.amount) || 0;
  const min = Number(setting("minAmount")) || 0;
  const entry = {
    t: Date.now(), id: d.id ?? null, donor: String(d.username ?? "").trim() || "Аноним",
    amount, currency: d.currency ?? "", message: String(d.message ?? ""), test: !!d.test,
    result: "", character: ""
  };
  LOG("донат", entry);

  if (amount < min) {
    entry.result = "low";
    return record(entry);
  }

  const actor = findCharacter(entry.message);
  if (!actor) {
    entry.result = "nochar";
    if (setting("gmNotes")) {
      await say(`Донат от <b>${esc(entry.donor)}</b> на ${amount} ${esc(entry.currency)} — персонаж в сообщении не указан, куб не выдан.<br><i>${esc(entry.message) || "(без текста)"}</i>`, { tone: "note", whisperGM: true });
    }
    return record(entry);
  }

  let res;
  try { res = await grant(actor, { donor: entry.donor }); }
  catch (error) {
    entry.result="review";
    entry.character=actor.name;
    await record(entry);
    ERR("Проверьте начисление кубика",error);
    ui.notifications.error("Донат-кубы: сверьте выдачу для " + actor.name + ". Повтор автоматически заблокирован.");
    return entry;
  }
  entry.character = actor.name;
  entry.result = res.ok ? "grant" : "burn";
  entry.die = dieType();
  return record(entry);
}

async function record(entry) {
  try {
    const log = Array.isArray(setting("log")) ? [...setting("log")] : [];
    log.push(entry);
    await game.settings.set(MODULE_ID, "log", log.slice(-CFG.LOG_KEEP));
  } catch (e) { WARN("журнал", e); }
  scheduleOverlay();
  return entry;
}

/** Тестовый донат без DonationAlerts (кнопка в настройках, api.simulate). */
export function simulate({ username = "Тестовый зритель", amount = null, message = "" } = {}) {
  if (!game.user.isGM) { ui.notifications.warn("Только ГМ"); return null; }
  return handleDonation({
    id: `test-${Date.now()}`, username,
    amount: amount ?? (Number(setting("minAmount")) || 0),
    currency: "RUB", message, test: true
  });
}
