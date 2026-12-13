// ════════════════════════════════════════════════════════════════════════
//  Донат-кубы — состояние (флаги актора), выдача, заявка и трата куба
//  flags.donation-dice.count — сколько кубов у персонажа
//  flags.donation-dice.armed — куб заявлен на следующий бросок d20
// ════════════════════════════════════════════════════════════════════════
import { MODULE_ID, CFG, LOG, WARN, ERR, esc, setting, dieIcon } from "./config.js";

// ── список персонажей ───────────────────────────────────────────────────

/** [{ id, aliases }] — персонажи, которым можно дарить кубы. */
export function roster() {
  const list = setting("characters");
  return Array.isArray(list) ? list.filter(c => c?.id) : [];
}

export function rosterActors() {
  return roster()
    .map(c => ({ actor: game.actors.get(c.id), aliases: String(c.aliases ?? "") }))
    .filter(c => c.actor);
}

/** Актор (или его синтетическая копия на токене) → запись в списке. */
export function inRoster(actor) {
  if (!actor) return false;
  const id = actor.isToken ? (actor.baseActor?.id ?? actor.id) : actor.id;
  return roster().some(c => c.id === id);
}

// ── чтение ──────────────────────────────────────────────────────────────

export const maxDice = () => Math.max(1, Math.floor(Number(setting("maxDice")) || 1));
export const dieType = () => (CFG.DICE.includes(setting("die")) ? setting("die") : "d4");

export function count(actor) {
  const n = Math.floor(Number(actor?.getFlag(MODULE_ID, "count")) || 0);
  return Math.max(0, n);
}

export function isArmed(actor) {
  return !!actor?.getFlag(MODULE_ID, "armed") && count(actor) > 0;
}

// ── запись (очередь на актора — параллельные изменения не теряются) ─────

const queues = new Map();
function enqueue(actor, fn) {
  const key = actor.uuid;
  const next = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
  queues.set(key, next.catch(() => {}));
  return next;
}

export function setCount(actor, n) {
  return enqueue(actor, async () => {
    const value = Math.max(0, Math.floor(Number(n) || 0));
    const data = { [`flags.${MODULE_ID}.count`]: value };
    if (value === 0) data[`flags.${MODULE_ID}.armed`] = false;
    await actor.update(data);
    return value;
  });
}

/** Заявить / снять заявку. state не задан — переключить. */
export function toggle(actor, state) {
  return enqueue(actor, async () => {
    if (!actor?.isOwner) { ui.notifications.warn("Нет прав на этого персонажа"); return false; }
    const n = count(actor);
    if (n <= 0) { ui.notifications.info(`У ${actor.name} нет донат-кубов`); return false; }
    const next = state ?? !isArmed(actor);
    await actor.update({ [`flags.${MODULE_ID}.armed`]: !!next });
    LOG(`${actor.name}: куб ${next ? "заявлен" : "снят"}`);
    return !!next;
  });
}

/**
 * Выдать куб (клиент ГМа). Вернёт { ok, burned, count, max }.
 * donor — имя зрителя для сообщения в чат (можно не указывать).
 */
export function grant(actor, { donor = null, silent = false } = {}) {
  return enqueue(actor, async () => {
    const max = maxDice();
    const have = count(actor);
    const die = dieType();
    if (have >= max) {
      LOG(`${actor.name}: уже ${have}/${max}, куб сгорел`);
      if (!silent) await say(`${donorText(donor)} дарит куб <b>${die}</b> персонажу <b>${esc(actor.name)}</b>, но у него уже максимум (${have}/${max}) — куб сгорает.`, { tone: "burn" });
      return { ok: false, burned: true, count: have, max };
    }
    await actor.update({ [`flags.${MODULE_ID}.count`]: have + 1 });
    LOG(`${actor.name}: +1 куб → ${have + 1}/${max}`);
    if (!silent) await say(`${donorText(donor)} дарит персонажу <b>${esc(actor.name)}</b> куб <b>${die}</b>! Теперь кубов: ${have + 1}/${max}.`, { tone: "grant" });
    return { ok: true, burned: false, count: have + 1, max };
  });
}

function donorText(donor) {
  const name = String(donor ?? "").trim();
  return name ? `Зритель <b>${esc(name)}</b>` : "Зритель";
}

function consume(actor) {
  return enqueue(actor, async () => {
    const have = count(actor);
    if (have <= 0) return;
    await actor.update({ [`flags.${MODULE_ID}.count`]: have - 1, [`flags.${MODULE_ID}.armed`]: false });
    LOG(`${actor.name}: куб потрачен, осталось ${have - 1}`);
    await say(`<b>${esc(actor.name)}</b> использует донат-куб <b>${dieType()}</b>. Осталось кубов: ${have - 1}.`, { tone: "use", actor });
  });
}

// ── чат ─────────────────────────────────────────────────────────────────

export async function say(html, { tone = "grant", whisperGM = false, actor = null } = {}) {
  if (!whisperGM && !setting("chatPublic")) return;
  try {
    await ChatMessage.create({
      content: `<div class="dd-card dd-${tone}"><img src="${esc(dieIcon(dieType()))}" alt=""><div>${html}</div></div>`,
      speaker: actor ? ChatMessage.getSpeaker({ actor }) : { alias: "Донат-кубы" },
      whisper: whisperGM ? ChatMessage.getWhisperRecipients("GM").map(u => u.id) : []
    });
  } catch (e) { ERR("сообщение в чат", e); }
}

// ── поиск персонажа в тексте доната ─────────────────────────────────────

const norm = (s) => String(s ?? "").toLowerCase().replace(/ё/g, "е");
const words = (s) => norm(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const VOWEL_END = /[аяоеыиуюйь]$/u;

/** Слово из сообщения совпадает с ключом с учётом падежа: «Эльзе», «Гриму». */
function wordMatches(word, key) {
  if (word === key) return true;
  if (key.length < 4) return false;
  const stem = VOWEL_END.test(key) ? key.slice(0, -1) : key;
  return word.startsWith(stem) && word.length <= key.length + 2;
}

function keysFor(actor, aliases) {
  const own = String(aliases ?? "").split(",").map(s => words(s).join(" ")).filter(Boolean);
  if (own.length) return own;
  const full = words(actor.name);
  const keys = [full.join(" ")];
  if (full.length > 1 && full[0].length >= 3) keys.push(full[0]);
  return keys.filter(Boolean);
}

/** Первый упомянутый в сообщении персонаж из списка, либо null. */
export function findCharacter(message) {
  const msgWords = words(message);
  if (!msgWords.length) return null;
  let best = null;
  for (const { actor, aliases } of rosterActors()) {
    for (const key of keysFor(actor, aliases)) {
      const kw = key.split(" ");
      for (let i = 0; i + kw.length <= msgWords.length; i++) {
        if (!kw.every((k, j) => wordMatches(msgWords[i + j], k))) continue;
        if (!best || i < best.pos || (i === best.pos && key.length > best.key.length)) best = { actor, pos: i, key };
        break;
      }
    }
  }
  return best?.actor ?? null;
}

// ── броски d20 ──────────────────────────────────────────────────────────
// dnd5e 6.1.x: BasicRoll.build зовёт хуки dnd5e.preRoll<Имя> по списку
// config.hookNames, последним — общий dnd5e.preRoll. После окна броска —
// dnd5e.postRollConfiguration (rolls пуст, если окно закрыли).

const pending = new WeakMap();       // config броска → актор
const initPending = new Map();       // actor.uuid → время (инициатива)

function rollTypes() {
  return { ...CFG.ROLL_TYPES_DEFAULT, ...(setting("rollTypes") ?? {}) };
}

function categoryOf(config) {
  const names = new Set(Array.from(config.hookNames ?? [], n => String(n).toLowerCase()));
  if (names.has("initiativedialog")) return null;        // инициатива — отдельным хуком ниже
  if (names.has("attack")) return "attack";
  if (names.has("deathsave")) return "death";
  if (names.has("concentration")) return "concentration";
  if (names.has("savingthrow")) return "save";
  if (names.has("skill")) return "skill";
  if (names.has("tool")) return "tool";
  if (names.has("abilitycheck")) return "check";
  return null;                                           // урон, кость хитов и прочее
}

function actorOf(config, message) {
  const s = config.subject;
  if (s instanceof Actor) return s;
  if (s?.actor instanceof Actor) return s.actor;         // активность атаки
  const speaker = message?.data?.speaker;
  return speaker ? ChatMessage.getSpeakerActor(speaker) : null;
}

const hasMarker = (roll) => (roll?.dice ?? []).some(d => (d.options?.flavor ?? d.flavor) === CFG.FLAVOR);

function onPreRoll(config, dialog, message) {
  try {
    if (!setting("enabled")) return;
    const category = categoryOf(config);
    if (!category || !rollTypes()[category]) return;
    const actor = actorOf(config, message);
    if (!actor?.isOwner || !isArmed(actor)) return;
    config.rolls ??= [];
    if (!config.rolls.length) config.rolls.push({ parts: [], data: {}, options: {} });
    const roll = config.rolls[0];
    roll.parts ??= [];
    roll.parts.push(`1${dieType()}[${CFG.FLAVOR}]`);
    pending.set(config, actor);
    LOG(`${actor.name}: куб ${dieType()} добавлен к броску (${category})`);
  } catch (e) { ERR("preRoll", e); }
}

function onPostConfig(rolls, config) {
  try {
    const actor = pending.get(config);
    if (!actor) return;
    pending.delete(config);
    if (!rolls?.length) { LOG(`${actor.name}: бросок отменён, куб остаётся заявленным`); return; }
    if (!rolls.some(hasMarker)) { LOG(`${actor.name}: куба нет в формуле, не тратим`); return; }
    consume(actor).catch(e => ERR("трата куба", e));
  } catch (e) { ERR("postRollConfiguration", e); }
}

// Инициатива без окна идёт мимо BasicRoll.build: бросок уже собран, дописываем кость.
function onPreInitiative(actor, roll) {
  try {
    if (!setting("enabled") || !rollTypes().initiative) return;
    if (!actor?.isOwner || !isArmed(actor) || !roll || hasMarker(roll)) return;
    const T = foundry.dice.terms;
    roll.terms.push(
      new T.OperatorTerm({ operator: "+" }),
      new T.Die({ number: 1, faces: Number(dieType().slice(1)), options: { flavor: CFG.FLAVOR } })
    );
    roll.resetFormula();
    initPending.set(actor.uuid, Date.now());
    LOG(`${actor.name}: куб ${dieType()} добавлен к инициативе`);
  } catch (e) { ERR("preRollInitiative", e); }
}

function onInitiative(actor, combatants) {
  try {
    const at = initPending.get(actor?.uuid);
    if (!at) return;
    initPending.delete(actor.uuid);
    if (Date.now() - at > CFG.PENDING_TTL_MS) return;
    if (!(combatants ?? []).some(c => c?.initiative != null)) return;
    consume(actor).catch(e => ERR("трата куба", e));
  } catch (e) { ERR("rollInitiative", e); }
}

export function registerRollHooks() {
  Hooks.on("dnd5e.preRoll", onPreRoll);
  Hooks.on("dnd5e.postRollConfiguration", onPostConfig);
  Hooks.on("dnd5e.preRollInitiative", onPreInitiative);
  Hooks.on("dnd5e.rollInitiative", onInitiative);
}
