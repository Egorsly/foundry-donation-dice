// ════════════════════════════════════════════════════════════════════════
//  Донат-кубы — настройки и окно настроек (только ГМ)
// ════════════════════════════════════════════════════════════════════════
import { MODULE_ID, CFG, LOG, ERR, setting, dieIcon } from "./config.js";
import { roster, count, setCount, maxDice } from "./dice.js";
import { da } from "./da.js";
import { simulate } from "./donations.js";
import { scheduleOverlay, overlayUrl } from "./overlay.js";
import { refreshHud } from "./hud.js";

const changed = () => { refreshHud(); scheduleOverlay(); };

export function registerSettings() {
  const reg = (key, data) => game.settings.register(MODULE_ID, key, { config: false, ...data });
  const world = (key, type, def, onChange = changed) => reg(key, { scope: "world", type, default: def, onChange });
  const client = (key, type, def) => reg(key, { scope: "client", type, default: def });

  world("enabled", Boolean, true);
  world("minAmount", Number, 100);
  world("die", String, "d4");
  world("maxDice", Number, 3);
  world("dieImage", String, "");
  world("rollTypes", Object, { ...CFG.ROLL_TYPES_DEFAULT });
  world("characters", Array, []);
  world("chatPublic", Boolean, true);
  world("gmNotes", Boolean, true);
  world("overlayEnabled", Boolean, true);
  world("processed", Array, [], () => {});
  world("log", Array, [], () => {});

  // подключение — в браузере ГМа, игрокам токены не рассылаются
  client("daMode", String, "widget");
  client("widgetToken", String, "");
  client("oauthClientId", String, "");
  client("oauthToken", String, "");

  game.settings.registerMenu(MODULE_ID, "config", {
    name: "Донат-кубы",
    label: "Открыть настройки",
    hint: "Сумма, куб, персонажи, подключение DonationAlerts, оверлей для OBS.",
    icon: "fas fa-dice-d20",
    type: DonationDiceConfig,
    restricted: true
  });
}

const RESULT_TEXT = {
  grant: "куб выдан", burn: "куб сгорел (максимум)", nochar: "персонаж не указан", low: "ниже порога"
};

export class DonationDiceConfig extends foundry.appv1.api.FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: `${MODULE_ID}-config`,
      title: "Донат-кубы — настройки",
      template: `modules/${MODULE_ID}/templates/config.hbs`,
      classes: ["donation-dice-config"],
      width: 620,
      height: "auto",
      closeOnSubmit: false,
      submitOnChange: false,
      tabs: [{ navSelector: ".tabs", contentSelector: ".dd-body", initial: "main" }]
    });
  }

  getData() {
    const picked = new Map(roster().map(c => [c.id, c]));
    const characters = game.actors
      .filter(a => a.type === "character")
      .map(a => ({
        id: a.id, name: a.name, img: a.img,
        on: picked.has(a.id), aliases: picked.get(a.id)?.aliases ?? "",
        count: count(a), player: a.hasPlayerOwner
      }))
      .sort((a, b) => (b.on - a.on) || (b.player - a.player) || a.name.localeCompare(b.name, "ru"));
    const types = { ...CFG.ROLL_TYPES_DEFAULT, ...(setting("rollTypes") ?? {}) };
    const log = (Array.isArray(setting("log")) ? [...setting("log")] : []).reverse().map(e => ({
      ...e,
      time: new Date(e.t).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }),
      resultText: RESULT_TEXT[e.result] ?? e.result
    }));
    return {
      enabled: setting("enabled"),
      minAmount: setting("minAmount"),
      maxDice: maxDice(),
      dieImage: setting("dieImage"),
      dieIcon: dieIcon(setting("die")),
      dice: CFG.DICE.map(d => ({ id: d, selected: d === setting("die") })),
      rollTypes: Object.entries(CFG.ROLL_TYPES).map(([id, label]) => ({ id, label, on: !!types[id] })),
      chatPublic: setting("chatPublic"),
      gmNotes: setting("gmNotes"),
      characters,
      daModeWidget: setting("daMode") !== "oauth",
      widgetToken: setting("widgetToken"),
      oauthClientId: setting("oauthClientId"),
      hasOauthToken: !!setting("oauthToken"),
      redirectUri: da.redirectUri,
      daStatus: da.statusText,
      daStatusClass: da.status,
      overlayEnabled: setting("overlayEnabled"),
      overlayUrl: overlayUrl(),
      log,
      hasBg3: !!game.modules.get("bg3-hud")?.active
    };
  }

  activateListeners(html) {
    super.activateListeners(html);
    this._offStatus?.();
    this._offStatus = da.onStatus(() => {
      const el = this.element?.find?.(".dd-status")[0];
      if (!el) return;
      el.textContent = da.statusText;
      el.className = `dd-status dd-st-${da.status}`;
    });
    html.find("[data-dd]").on("click", (ev) => this._onButton(ev).catch(e => ERR("настройки", e)));
    this._bindOverlayBuilder(html);
  }

  /** Вкладка OBS: галочки → готовая ссылка оверлея. */
  _bindOverlayBuilder(html) {
    const box = html.find(".dd-ob")[0];
    if (!box) return;
    const f = (name) => box.querySelector(`[data-ob="${name}"]`);
    const build = () => {
      const single = !!f("char").value;
      let url = box.dataset.base;
      if (single) url += `&char=${encodeURIComponent(f("char").value)}`;
      if (f("layout").value === "column") url += "&layout=column";
      const scale = Math.min(400, Math.max(30, Number(f("scale").value) || 100));
      if (scale !== 100) url += `&scale=${scale / 100}`;
      if (!f("portrait").checked) url += "&portrait=0";
      if (!f("names").checked) url += "&names=0";
      if (!f("empty").checked) url += "&empty=0";
      // строка о подарке: у общего оверлея включена по умолчанию, у плашки одного героя — выключена
      if (f("toast").checked !== !single) url += `&toast=${f("toast").checked ? 1 : 0}`;
      f("out").value = url;
      f("copy").dataset.text = url;
    };
    f("char").addEventListener("change", () => {
      const single = !!f("char").value;                    // под вебку — без портрета и без строки
      f("portrait").checked = !single;
      f("toast").checked = !single;
      f("layout").disabled = single;
    });
    box.addEventListener("input", build);
    box.addEventListener("change", build);
    build();
  }

  async close(options) {
    this._offStatus?.();
    this._offStatus = null;
    return super.close(options);
  }

  async _onButton(ev) {
    ev.preventDefault();
    const form = this.form;
    const action = ev.currentTarget.dataset.dd;
    const save = async () => { this._quiet = true; try { await this.submit(); } finally { this._quiet = false; } };
    switch (action) {
      case "reconnect":
        await save();
        return da.start();
      case "authorize":
        await save();
        return da.authorize();
      case "forget":
        await game.settings.set(MODULE_ID, "oauthToken", "");
        da.start();
        return this.render();
      case "copy": {
        await game.clipboard.copyPlainText(ev.currentTarget.dataset.text ?? "");
        return ui.notifications.info("Скопировано");
      }
      case "pick": {
        const FP = foundry.applications?.apps?.FilePicker?.implementation ?? foundry.applications.apps.FilePicker;
        return new FP({ type: "image", current: form.elements.dieImage.value, callback: (path) => { form.elements.dieImage.value = path; } }).browse();
      }
      case "test": {
        await save();
        const entry = await simulate({
          username: form.elements.testName.value || "Тестовый зритель",
          amount: Number(form.elements.testAmount.value) || 0,
          message: form.elements.testMessage.value
        });
        ui.notifications.info(`Тестовый донат: ${RESULT_TEXT[entry?.result] ?? "не обработан"}${entry?.character ? ` → ${entry.character}` : ""}`);
        return this.render();
      }
      case "clearLog":
        await game.settings.set(MODULE_ID, "log", []);
        return this.render();
    }
  }

  async _updateObject(event, formData) {
    const d = foundry.utils.expandObject(formData);
    const set = (key, value) => game.settings.set(MODULE_ID, key, value);
    const before = { mode: setting("daMode"), token: setting("widgetToken"), client: setting("oauthClientId"), enabled: setting("enabled") };

    await set("enabled", !!d.enabled);
    await set("minAmount", Math.max(0, Number(d.minAmount) || 0));
    await set("die", CFG.DICE.includes(d.die) ? d.die : "d4");
    await set("maxDice", Math.max(1, Math.floor(Number(d.maxDice) || 1)));
    await set("dieImage", String(d.dieImage ?? "").trim());
    await set("chatPublic", !!d.chatPublic);
    await set("gmNotes", !!d.gmNotes);
    await set("overlayEnabled", !!d.overlayEnabled);
    await set("rollTypes", Object.fromEntries(Object.keys(CFG.ROLL_TYPES).map(k => [k, !!d.rollTypes?.[k]])));

    const chars = [];
    for (const [id, c] of Object.entries(d.char ?? {})) {
      const actor = game.actors.get(id);
      if (!actor) continue;
      if (c.on) chars.push({ id, aliases: String(c.aliases ?? "").trim() });
      const n = Math.max(0, Math.floor(Number(c.count) || 0));
      if (n !== count(actor)) await setCount(actor, n);
    }
    await set("characters", chars);

    await set("daMode", "widget");   // официальный API из браузера недоступен (CORS), см. README
    await set("widgetToken", String(d.widgetToken ?? "").trim());
    await set("oauthClientId", String(d.oauthClientId ?? "").trim());

    const after = { mode: setting("daMode"), token: setting("widgetToken"), client: setting("oauthClientId"), enabled: setting("enabled") };
    if (JSON.stringify(before) !== JSON.stringify(after)) da.start();
    changed();
    LOG("настройки сохранены");
    if (!this._quiet) ui.notifications.info("Донат-кубы: настройки сохранены");
    this.render();
  }
}
