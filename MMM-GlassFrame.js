/* MMM-GlassFrame.js
 * Photo-frame screen saver for MagicMirror². When nobody is using the mirror it covers the whole
 * screen with photos from a folder (a NAS share works), changing every `interval` seconds. A tap
 * hides the photos; with MMM-GlassLock installed the mirror is locked when the photos come up, so
 * the tap lands on the PIN keypad. After `idleMinutes` without a touch the photos come back.
 *
 * Optional screen power (replaces MMM-PresenceScreenControl): a PIR motion sensor keeps the screen
 * on; after `screenOffMinutes` with no motion and no touch the node_helper runs `offCommand`.
 */
/* global config, GlassFramePlaylist */

Module.register("MMM-GlassFrame", {
  defaults: {
    // Photos
    photoDir: "/photos", // folder as MagicMirror sees it (inside the Docker container)
    interval: 60, // seconds per photo
    order: "shuffle", // shuffle | newest | name
    showNewFirst: true, // photos added to the folder are shown next
    rescanMinutes: 5, // how often to look for new or removed photos
    recursive: true, // include sub-folders
    maxPhotos: 20000,
    fit: "auto", // auto | contain | cover. auto fills the screen when the photo's shape is close to it
    transitionMs: 1500, // cross-fade length
    kenBurns: false, // slow zoom while each photo is shown
    nightDim: 0.3, // 0-1 darkening at night (follows the Glass modules' day/night switch)

    // Screen saver
    idleMinutes: 2, // back to photos after this long without a touch
    startInFrame: true, // show photos when the mirror starts
    lockOnFrame: true, // lock MMM-GlassLock whenever the photos come up
    wakeOnMouseMove: false, // a mouse move (not just a click) hides the photos

    // Clock on the photos
    showClock: true,
    clockCorner: "bottom_left", // bottom_left | bottom_right | top_left | top_right
    timeFormat: null, // 12 | 24; null follows MagicMirror's timeFormat
    locale: null,
    timeZone: null,

    // Screen power (optional): PIR sensor and on/off commands
    pirGPIO: null, // e.g. 23. null = no motion sensor
    pirChip: "gpiochip0",
    gpiomonArgs: null, // override gpiomon's arguments, e.g. ["gpiochip0", "23"] for libgpiod v1
    screenOffMinutes: 0, // turn the screen off after this long without motion or touch (0 = never)
    startupGraceSeconds: 60,
    onCommand: "",
    offCommand: "",

    performanceProfile: "auto" // auto | pi | full
  },

  getScripts() {
    return [this.file("playlist.js")];
  },

  getStyles() {
    return [this.file("MMM-GlassFrame.css")];
  },

  start() {
    Log.info(`[${this.name}] Starting module`);
    this.profile = this._resolveProfile();
    this.playlist = new GlassFramePlaylist(this.config.order);
    this.framed = false;
    this.screenOn = true;
    this.refs = null;
    this.front = 0; // which of the two slides is showing
    this.loading = 0; // load request counter, so a stale load never replaces a newer one
    this.dir = this.config.photoDir;
    this.error = null;
    this.timers = { idle: null, cycle: null, clock: null };
    this.lastActivitySent = 0;
    this._buildFormatters();
    this.sendSocketNotification("GLASSFRAME_CONFIG", {
      photoDir: this.config.photoDir,
      recursive: this.config.recursive,
      maxPhotos: this.config.maxPhotos,
      rescanMinutes: this.config.rescanMinutes,
      pirGPIO: this.config.pirGPIO,
      pirChip: this.config.pirChip,
      gpiomonArgs: this.config.gpiomonArgs,
      screenOffMinutes: this.config.screenOffMinutes,
      startupGraceSeconds: this.config.startupGraceSeconds,
      onCommand: this.config.onCommand,
      offCommand: this.config.offCommand
    });
  },

  getDom() {
    // Everything is drawn in a full-screen layer on <body>; the module needs no position.
    const wrap = document.createElement("div");
    wrap.className = "gf-slot";
    return wrap;
  },

  /* ---------- notifications ---------- */

  notificationReceived(notification) {
    if (notification === "DOM_OBJECTS_CREATED") {
      this._buildOverlay();
      this._bindActivity();
      if (this.config.startInFrame) this.showFrame("start");
      else this._armIdle();
    } else if (notification === "GLASSFRAME_SHOW") {
      this.showFrame("notification");
    } else if (notification === "GLASSFRAME_HIDE") {
      this.hideFrame("notification");
    } else if (notification === "GLASSFRAME_NEXT") {
      if (this.framed) this._advance();
    }
  },

  socketNotificationReceived(notification, payload) {
    if (notification === "GLASSFRAME_PHOTOS") {
      const p = payload || {};
      this.dir = p.dir || this.dir;
      this.error = p.error || null;
      const hadNone = this.playlist.size === 0;
      const fresh = this.playlist.update(p.photos || [], { newFirst: this.config.showNewFirst });
      if (fresh) Log.info(`[${this.name}] ${fresh} new photo(s)`);
      this._renderEmpty();
      // First photos to arrive (or new ones while the frame shows nothing yet): show one now.
      if (this.framed && this.playlist.size && (hadNone || !this.current)) this._advance();
    } else if (notification === "GLASSFRAME_SCREEN") {
      const on = !!(payload && payload.on);
      if (on === this.screenOn) return;
      this.screenOn = on;
      this.sendNotification("GLASSFRAME_SCREEN", { on });
      if (!on) {
        // Asleep: wake up into the photo frame (and locked), and stop changing photos meanwhile.
        this.showFrame("screen off");
        this._stopCycle();
      } else if (this.framed) {
        this._advance();
      }
    }
  },

  /* ---------- frame on / off ---------- */

  showFrame(reason) {
    if (!this.refs) return;
    clearTimeout(this.timers.idle);
    if (this.config.lockOnFrame) this.sendNotification("GLASSLOCK_LOCK");
    if (this.framed) return;
    this.framed = true;
    Log.info(`[${this.name}] Photo frame on (${reason})`);
    this.refs.overlay.classList.remove("gf-leaving");
    this.refs.overlay.classList.add("gf-show");
    this.refs.overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("gf-framed");
    this._tickClock();
    this._renderEmpty();
    if (this.screenOn) this._advance();
    this.sendNotification("GLASSFRAME_STATE", { frame: true, reason });
  },

  hideFrame(reason) {
    if (!this.refs || !this.framed) return;
    this.framed = false;
    Log.info(`[${this.name}] Photo frame off (${reason})`);
    this._stopCycle();
    clearTimeout(this.timers.clock);
    const ov = this.refs.overlay;
    ov.classList.remove("gf-show");
    ov.setAttribute("aria-hidden", "true");
    // Keep catching input while it fades, so the rest of this tap can't reach the keypad below.
    ov.classList.add("gf-leaving");
    clearTimeout(this.timers.leave);
    this.timers.leave = setTimeout(() => ov.classList.remove("gf-leaving"), 450);
    document.body.classList.remove("gf-framed");
    this._armIdle();
    this.sendNotification("GLASSFRAME_STATE", { frame: false, reason });
  },

  /* ---------- activity ---------- */

  _bindActivity() {
    if (this._activityBound) return;
    this._activityBound = true;
    const act = (e) => {
      this._reportActivity();
      if (this.framed) {
        const isMove = e.type === "mousemove";
        if (isMove && !this.config.wakeOnMouseMove) return;
        if (e.type === "keydown") {
          e.preventDefault();
          e.stopPropagation();
          this.hideFrame("key");
        } else if (isMove) {
          this.hideFrame("mouse");
        }
        // Taps are handled by the overlay's own pointerup, below.
        return;
      }
      this._armIdle();
    };
    ["pointerdown", "touchstart", "mousemove", "keydown", "wheel"].forEach((ev) =>
      window.addEventListener(ev, act, { passive: ev !== "keydown", capture: true })
    );
  },

  /** Tells the node_helper someone is here, so the screen stays on (at most every 10 s). */
  _reportActivity() {
    const now = Date.now();
    if (now - this.lastActivitySent < 10000) return;
    this.lastActivitySent = now;
    this.sendSocketNotification("GLASSFRAME_ACTIVITY");
  },

  _armIdle() {
    clearTimeout(this.timers.idle);
    const min = Number(this.config.idleMinutes) || 0;
    if (min > 0) this.timers.idle = setTimeout(() => this.showFrame("idle"), min * 60000);
  },

  /* ---------- photos ---------- */

  _advance() {
    this._stopCycle();
    if (!this.framed || !this.screenOn) return;
    const item = this.playlist.next();
    if (!item) {
      this._renderEmpty();
      return;
    }
    this._show(item, 0);
  },

  _show(item, tries) {
    const req = ++this.loading;
    const img = new Image();
    img.decoding = "async";
    img.className = "gf-img";
    img.alt = "";
    const done = () => {
      if (req !== this.loading || !this.framed) return;
      this._swap(item, img);
      this._scheduleNext();
    };
    const fail = () => {
      if (req !== this.loading || !this.framed) return;
      Log.warn(`[${this.name}] Couldn't show ${item.id}`);
      const next = tries < 5 ? this.playlist.next() : null;
      if (next && next.id !== item.id) this._show(next, tries + 1);
      else this._scheduleNext();
    };
    img.onerror = fail;
    img.src = `/${this.name}/photo?id=${encodeURIComponent(item.id)}&v=${item.mtime}`;
    // decode() keeps the large JPEG decode off the cross-fade, so the fade stays smooth on a Pi.
    if (typeof img.decode === "function") img.decode().then(done, () => (img.complete && img.naturalWidth ? done() : fail()));
    else img.onload = done;
  },

  _swap(item, img) {
    const back = this.refs.slides[1 - this.front];
    const front = this.refs.slides[this.front];
    const fit = this._fitFor(img.naturalWidth, img.naturalHeight);

    back.slide.classList.remove("gf-kb");
    back.slide.className = `gf-slide gf-${fit}`;
    if (back.img) back.slide.removeChild(back.img);
    back.slide.appendChild(img);
    back.img = img;
    this._paintFill(back.fill, img, fit);

    if (this.config.kenBurns) {
      const dur = (Number(this.config.interval) || 60) + (Number(this.config.transitionMs) || 0) / 1000;
      back.slide.style.setProperty("--gf-kb-dur", `${dur}s`);
      back.slide.style.setProperty("--gf-kb-x", `${(Math.random() * 4 - 2).toFixed(2)}%`);
      back.slide.style.setProperty("--gf-kb-y", `${(Math.random() * 4 - 2).toFixed(2)}%`);
      void back.slide.offsetWidth; // restart the animation
      back.slide.classList.add("gf-kb");
    }

    back.slide.classList.add("gf-on");
    front.slide.classList.remove("gf-on");
    this.front = 1 - this.front;
    this.current = item;
    this.refs.empty.classList.remove("gf-show");
  },

  _scheduleNext() {
    clearTimeout(this.timers.cycle);
    const s = Math.max(5, Number(this.config.interval) || 60);
    this.timers.cycle = setTimeout(() => this._advance(), s * 1000);
  },

  _stopCycle() {
    clearTimeout(this.timers.cycle);
    this.timers.cycle = null;
    this.loading++; // drop any photo still loading
  },

  /** "cover" when the photo's shape is within ~20% of the screen's, otherwise "contain". */
  _fitFor(w, h) {
    const fit = String(this.config.fit || "auto").toLowerCase();
    if (fit === "cover" || fit === "contain") return fit;
    if (!w || !h) return "contain";
    const sw = window.innerWidth || 1920;
    const sh = window.innerHeight || 1080;
    const r = w / h / (sw / sh);
    return r > 0.8 && r < 1.25 ? "cover" : "contain";
  },

  /** Soft, blurred copy of the photo behind a "contain" photo, drawn tiny so it costs ~nothing. */
  _paintFill(canvas, img, fit) {
    if (!canvas || typeof canvas.getContext !== "function") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (fit === "cover") return;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const cw = canvas.width;
    const ch = canvas.height;
    const s = Math.max(cw / w, ch / h); // cover the canvas
    try {
      ctx.filter = "blur(3px)";
      ctx.drawImage(img, (cw - w * s) / 2, (ch - h * s) / 2, w * s, h * s);
      ctx.filter = "none";
    } catch {
      /* image not drawable: leave the plain background */
    }
  },

  _renderEmpty() {
    if (!this.refs) return;
    const none = this.playlist.size === 0;
    this.refs.empty.classList.toggle("gf-show", none && this.playlist.loaded);
    if (none) {
      this.refs.emptyText.textContent = this.error || `No photos in ${this.dir} yet`;
      this.current = null;
      this._stopCycle(); // also drops a photo that is still loading
      this.refs.slides.forEach((s) => s.slide.classList.remove("gf-on"));
    }
  },

  /* ---------- overlay ---------- */

  _buildOverlay() {
    if (this.refs) return;
    const el = (tag, cls, parent) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (parent) parent.appendChild(n);
      return n;
    };

    const overlay = el("div", "MMM-GlassFrame-overlay");
    overlay.setAttribute("aria-hidden", "true");
    overlay.setAttribute("aria-label", "Photo frame. Tap to use the mirror.");
    if (this.profile === "pi") overlay.classList.add("gf-pi");
    const ms = Math.max(0, Number(this.config.transitionMs) || 0);
    overlay.style.setProperty("--gf-fade", `${ms}ms`);
    overlay.style.setProperty("--gf-night-dim", String(Math.min(1, Math.max(0, Number(this.config.nightDim) || 0))));

    const slides = [0, 1].map(() => {
      const slide = el("div", "gf-slide", overlay);
      const fill = el("canvas", "gf-fill", slide);
      fill.width = 64;
      fill.height = 36;
      return { slide, fill, img: null };
    });

    el("div", "gf-dim", overlay);

    const empty = el("div", "gf-empty gf-glass", overlay);
    empty.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8.5" cy="10" r="1.7" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4 17l5-4.5 3.5 3 3-2.5L20 17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const emptyText = el("div", "gf-empty-text", empty);

    let time = null;
    let date = null;
    if (this.config.showClock) {
      const corner = String(this.config.clockCorner || "bottom_left").replace("-", "_");
      const chip = el("div", `gf-clock gf-glass gf-${corner}`, overlay);
      time = el("div", "gf-time", chip);
      date = el("div", "gf-date", chip);
    }

    // A tap anywhere hides the photos. pointerup (not pointerdown) so the whole tap - down, up and
    // the click the browser makes from it - lands on the photo frame and never on the keypad below.
    overlay.addEventListener("pointerup", (e) => {
      if (!this.framed) return;
      e.stopPropagation();
      this.hideFrame("tap");
    });
    ["click", "contextmenu"].forEach((ev) =>
      overlay.addEventListener(ev, (e) => {
        e.stopPropagation();
        if (e.cancelable) e.preventDefault();
      })
    );

    document.body.appendChild(overlay);
    this.refs = { overlay, slides, empty, emptyText, time, date };
  },

  _tickClock() {
    clearTimeout(this.timers.clock);
    if (!this.refs || !this.refs.time || !this.framed) return;
    const now = new Date();
    this.refs.time.textContent = this.fmtTime.format(now).replace(/\s?[AP]M$/i, "");
    this.refs.date.textContent = this.fmtDate.format(now);
    this.timers.clock = setTimeout(() => this._tickClock(), 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
  },

  _buildFormatters() {
    const g = typeof config !== "undefined" ? config : {};
    const locale = this.config.locale || g.locale || g.language || undefined;
    const tf = this.config.timeFormat || g.timeFormat || 12;
    const zone = this.config.timeZone ? { timeZone: this.config.timeZone } : {};
    this.fmtTime = new Intl.DateTimeFormat(locale, Object.assign({ hour: "numeric", minute: "2-digit", hour12: Number(tf) !== 24 }, zone));
    this.fmtDate = new Intl.DateTimeFormat(locale, Object.assign({ weekday: "long", month: "long", day: "numeric" }, zone));
  },

  _resolveProfile() {
    const p = String(this.config.performanceProfile || "auto").toLowerCase();
    if (p === "pi" || p === "full") return p;
    const nav = typeof navigator !== "undefined" ? navigator : {};
    const hint = `${nav.userAgent || ""} ${nav.platform || ""}`;
    return /aarch64|armv7|armv8|arm64|raspberry|linux arm/i.test(hint) ? "pi" : "full";
  }
});
