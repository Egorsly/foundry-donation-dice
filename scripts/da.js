// ════════════════════════════════════════════════════════════════════════
//  Донат-кубы — подключение к DonationAlerts (клиент ГМа)
//
//  Два способа, выбираются в настройках:
//   widget — «токен виджета»: тот же сокет (socket.io), что слушает виджет
//            оповещений. Нужен только токен из ссылки виджета.
//   oauth  — официальный API: своё OAuth-приложение, авторизация в окне,
//            события через Centrifugo.
//
//  Токены лежат в настройках уровня «клиент» (браузер ГМа) — игрокам
//  они не уходят.
// ════════════════════════════════════════════════════════════════════════
import { MODULE_ID, CFG, LOG, WARN, ERR, setting } from "./config.js";
import { handleDonation } from "./donations.js";

const DA = CFG.DA;

class DAClient {
  constructor() {
    this.ws = null;
    this.status = "off";            // off | connecting | connected | error | auth
    this.detail = "";
    this._timers = new Set();
    this._retry = DA.RECONNECT_MIN_MS;
    this._eioIdx = 0;
    this._gen = 0;                  // поколение соединения: старые обработчики молчат
    this._listeners = new Set();
  }

  onStatus(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }

  _set(status, detail = "") {
    this.status = status; this.detail = detail;
    LOG(`DonationAlerts: ${status}${detail ? ` — ${detail}` : ""}`);
    for (const fn of this._listeners) { try { fn(status, detail); } catch (e) { ERR(e); } }
  }

  get statusText() {
    const t = {
      off: "не подключено", connecting: "подключение…", connected: "подключено",
      error: "ошибка", auth: "нужна авторизация"
    }[this.status] ?? this.status;
    return this.detail ? `${t} — ${this.detail}` : t;
  }

  _later(fn, ms, repeat = false) {
    const id = repeat ? setInterval(fn, ms) : setTimeout(() => { this._timers.delete(id); fn(); }, ms);
    this._timers.add(id);
    return id;
  }

  stop() {
    this._gen++;
    for (const id of this._timers) { clearTimeout(id); clearInterval(id); }
    this._timers.clear();
    try { this.ws?.close(); } catch { /* уже закрыт */ }
    this.ws = null;
    this._set("off");
  }

  /** Подключиться заново по текущим настройкам. */
  start() {
    this.stop();
    if (!game.user.isGM || !setting("enabled")) return;
    // Способ oauth отключён: API DonationAlerts не отвечает на запросы из браузера с чужого
    // сайта (CORS, проверено 11.10.2026). Код оставлен на случай, если это изменится.
    const mode = CFG.DA.OAUTH_ENABLED ? setting("daMode") : "widget";
    if (mode === "oauth") {
      if (!setting("oauthToken")) return this._set("auth", "нажмите «Авторизоваться» в настройках");
      this._connectOAuth().catch(e => this._fail(e));
    } else {
      if (!String(setting("widgetToken") ?? "").trim()) return this._set("off", "не указан токен виджета");
      this._connectWidget();
    }
  }

  _fail(e, { retry = true } = {}) {
    WARN("DonationAlerts:", e);
    this._set("error", e?.message ?? String(e));
    if (retry) this._reconnect();
  }

  _reconnect() {
    const gen = this._gen;
    const wait = this._retry;
    this._retry = Math.min(this._retry * 2, DA.RECONNECT_MAX_MS);
    this._later(() => { if (gen === this._gen) this.start(); }, wait);
  }

  // ── способ 1: токен виджета (socket.io поверх чистого WebSocket) ──────
  // Пакеты engine.io: "0{json}" открытие, "2"/"3" пинг/понг,
  // "40" подключение socket.io, "42[имя, данные]" событие.

  _connectWidget() {
    const gen = this._gen;
    const token = String(setting("widgetToken")).trim();
    const eio = DA.WIDGET_EIO[this._eioIdx % DA.WIDGET_EIO.length];
    let joined = false;
    this._set("connecting", `сокет виджета (EIO ${eio})`);
    const ws = this.ws = new WebSocket(DA.WIDGET_WS.replace("{eio}", eio));

    ws.onmessage = (ev) => {
      if (gen !== this._gen) return;
      const s = String(ev.data);
      if (s[0] === "0") {
        let open = {};
        try { open = JSON.parse(s.slice(1)); } catch { /* без параметров */ }
        if (eio >= 4) ws.send("40");                                 // v4: подключается клиент
        else this._later(() => { if (ws.readyState === 1) ws.send("2"); }, open.pingInterval || DA.PING_MS, true);
      } else if (s === "2") {
        ws.send("3");                                                // v4: пингует сервер
      } else if (s.startsWith("40")) {
        // Регистрируемся обоими известными типами слушателя: «minor» (пассивный — так
        // подключаются сторонние программы) и «alert_widget» (как виджет оповещений).
        // Если донат придёт дважды, повтор отсекается по id.
        for (const type of DA.WIDGET_TYPES) ws.send("42" + JSON.stringify(["add-user", { token, type }]));
        LOG(`сокет: вход выполнен (${DA.WIDGET_TYPES.join(", ")}), токен длиной ${token.length}`);
        joined = true;
        this._retry = DA.RECONNECT_MIN_MS;
        this._set("connected", "токен виджета");
      } else if (s.startsWith("42")) {
        let name, payload;
        try { [name, payload] = JSON.parse(s.slice(2)); } catch (e) { return WARN("непонятный пакет", s); }
        LOG(`сокет: событие «${name}»`, payload);                     // телеметрия: видно всё, что прислал DonationAlerts
        if (name !== "donation") return;
        try { if (typeof payload === "string") payload = JSON.parse(payload); } catch (e) { return WARN("непонятный донат", payload); }
        this._onWidgetDonation(payload);
      } else if (s.startsWith("44")) {
        WARN("сокет виджета отклонил подключение", s);
      } else if (s !== "3") {
        LOG("сокет: пакет", s.slice(0, 300));
      }
    };
    ws.onerror = () => { /* подробности придут в onclose */ };
    ws.onclose = (ev) => {
      if (gen !== this._gen) return;
      if (!joined) this._eioIdx++;                                   // не договорились — пробуем другую версию
      this._set("error", `соединение закрыто (${ev.code})`);
      this._reconnect();
    };
  }

  _onWidgetDonation(p) {
    if (!p || typeof p !== "object") return;
    // alert_type: 1 — донат; подписки, рейды и прочее пропускаем
    if (p.alert_type != null && Number(p.alert_type) !== 1) return LOG("не донат, пропуск", p.alert_type);
    const main = Number(p.amount_main);
    handleDonation({
      id: p.id ?? null,
      username: p.username ?? p.name ?? "",
      amount: main > 0 ? main : Number(p.amount) || 0,
      currency: main > 0 && p.currency_main ? p.currency_main : (p.currency ?? ""),
      message: p.message ?? "",
      test: !!p._is_test_alert
    });
  }

  // ── способ 2: OAuth-приложение + Centrifugo ───────────────────────────

  get redirectUri() {
    return new URL(foundry.utils.getRoute(`modules/${MODULE_ID}/oauth.html`), window.location.origin).href;
  }

  /** Открыть окно авторизации DonationAlerts (implicit grant). */
  authorize() {
    const clientId = String(setting("oauthClientId") ?? "").trim();
    if (!clientId) return ui.notifications.warn("Сначала укажите ID приложения DonationAlerts и сохраните настройки");
    const url = `${DA.OAUTH_AUTHORIZE}?client_id=${encodeURIComponent(clientId)}`
      + `&redirect_uri=${encodeURIComponent(this.redirectUri)}&response_type=token`
      + `&scope=${encodeURIComponent(DA.OAUTH_SCOPES)}`;
    const onMsg = async (ev) => {
      if (ev.origin !== window.location.origin || ev.data?.type !== `${MODULE_ID}-oauth`) return;
      window.removeEventListener("message", onMsg);
      const params = new URLSearchParams(String(ev.data.hash ?? "").replace(/^#/, ""));
      const token = params.get("access_token");
      if (!token) return ui.notifications.error("DonationAlerts не вернул токен — проверьте ID приложения и адрес перенаправления");
      await game.settings.set(MODULE_ID, "oauthToken", token);
      ui.notifications.info("DonationAlerts: авторизация получена");
      this.start();
    };
    window.addEventListener("message", onMsg);
    window.open(url, `${MODULE_ID}-oauth`, "width=640,height=760");
  }

  async _api(path, options = {}) {
    const res = await fetch(`${DA.API}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${setting("oauthToken")}`, "Content-Type": "application/json", ...(options.headers ?? {}) }
    });
    if (res.status === 401) { const e = new Error("токен отклонён"); e.auth = true; throw e; }
    if (!res.ok) throw new Error(`DonationAlerts API ${path}: ${res.status}`);
    return res.json();
  }

  async _connectOAuth() {
    const gen = this._gen;
    this._set("connecting", "официальный API");
    let me;
    try { me = (await this._api("/user/oauth")).data; }
    catch (e) {
      if (gen !== this._gen) return;
      if (e.auth) return this._set("auth", "токен истёк — нажмите «Авторизоваться»");
      if (e instanceof TypeError) throw new Error("браузер не пустил запрос к API DonationAlerts (сеть или CORS) — попробуйте способ «Токен виджета»");
      throw e;
    }
    if (gen !== this._gen) return;
    const channel = `$alerts:donation_${me.id}`;
    const ws = this.ws = new WebSocket(DA.CENTRIFUGO_WS);
    let msgId = 10;

    ws.onopen = () => ws.send(JSON.stringify({ params: { token: me.socket_connection_token }, id: 1 }));
    ws.onmessage = async (ev) => {
      if (gen !== this._gen) return;
      for (const line of String(ev.data).split("\n")) {
        if (!line.trim()) continue;
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        try {
          if (m.id === 1) {
            if (!m.result?.client) throw new Error("Centrifugo не принял токен соединения");
            const sub = await this._api("/centrifuge/subscribe", {
              method: "POST", body: JSON.stringify({ channels: [channel], client: m.result.client })
            });
            const token = sub.channels?.find(c => c.channel === channel)?.token;
            if (!token) throw new Error("нет токена подписки на канал донатов");
            if (gen === this._gen) ws.send(JSON.stringify({ params: { channel, token }, method: 1, id: 2 }));
          } else if (m.id === 2) {
            if (m.error) throw new Error(`подписка отклонена: ${m.error.message ?? m.error.code}`);
            this._retry = DA.RECONNECT_MIN_MS;
            this._set("connected", `официальный API, ${me.name ?? me.code ?? me.id}`);
            this._later(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ method: 7, id: ++msgId })); }, DA.PING_MS, true);
          } else if (String(m.result?.channel ?? "").startsWith("$alerts:donation_")) {
            const p = m.result.data?.data;
            if (p) handleDonation({
              id: p.id ?? null, username: p.username ?? p.name ?? "",
              amount: Number(p.amount_in_user_currency ?? p.amount) || 0,
              currency: p.currency ?? "", message: p.message ?? "", test: false
            });
          }
        } catch (e) { ERR("Centrifugo", e); try { ws.close(); } catch { /* закрыт */ } }
      }
    };
    ws.onerror = () => { /* подробности в onclose */ };
    ws.onclose = (ev) => {
      if (gen !== this._gen) return;
      this._set("error", `соединение закрыто (${ev.code})`);
      this._reconnect();
    };
  }
}

export const da = new DAClient();
