/* node_helper.js for MMM-GlassFrame
 * - Scans the photo folder (and rescans it, so new photos show up) and serves the photos at
 *   /MMM-GlassFrame/photo?id=...
 * - Optional screen power: PIR motion sensor + touches keep the screen on, turned off after a
 *   quiet period (replaces MMM-PresenceScreenControl).
 */
const NodeHelper = require("node_helper");
const { PhotoLibrary } = require("./photo-library");
const { ScreenPower, PirWatcher } = require("./presence");

module.exports = NodeHelper.create({
  start() {
    this.library = null;
    this.libraryKey = "";
    this.scanTimer = null;
    this.scanning = null;
    this.screen = null;
    this.pir = null;
    this.expressApp.get("/MMM-GlassFrame/photo", (req, res) => {
      const abs = this.library && this.library.resolve(req.query.id);
      if (!abs) return res.sendStatus(404);
      res.sendFile(abs, { maxAge: "1d", dotfiles: "allow" }, (err) => {
        if (err && !res.headersSent) res.sendStatus(404);
      });
    });
  },

  stop() {
    clearInterval(this.scanTimer);
    if (this.pir) this.pir.stop();
    if (this.screen) this.screen.stop();
  },

  socketNotificationReceived(notification, payload) {
    if (notification === "GLASSFRAME_CONFIG") {
      this._configure(payload || {});
    } else if (notification === "GLASSFRAME_ACTIVITY") {
      if (this.screen) this.screen.activity();
    }
  },

  _configure(cfg) {
    // Photos: one library shared by every browser showing the mirror.
    const key = JSON.stringify([cfg.photoDir, cfg.recursive, cfg.maxPhotos]);
    if (key !== this.libraryKey) {
      this.libraryKey = key;
      this.library = new PhotoLibrary({ dir: cfg.photoDir, recursive: cfg.recursive, maxPhotos: cfg.maxPhotos });
      clearInterval(this.scanTimer);
      const minutes = Math.max(0.5, Number(cfg.rescanMinutes) || 5);
      this.scanTimer = setInterval(() => this._scan(), minutes * 60000);
      this._scan(true);
    } else {
      this._send(); // a reload or another browser: give it the current list
    }

    // Screen power: set up once, by the first browser.
    if (!this.screen) {
      this.screen = new ScreenPower(
        {
          offDelayMs: (Number(cfg.screenOffMinutes) || 0) * 60000,
          graceMs: (Number(cfg.startupGraceSeconds) || 0) * 1000,
          onCommand: cfg.onCommand,
          offCommand: cfg.offCommand
        },
        { onChange: (on) => this.sendSocketNotification("GLASSFRAME_SCREEN", { on }) }
      );
      this.screen.start();
      if (cfg.pirGPIO !== null && cfg.pirGPIO !== undefined && cfg.pirGPIO !== "") {
        this.pir = new PirWatcher({ chip: cfg.pirChip, gpio: cfg.pirGPIO, args: cfg.gpiomonArgs });
        this.pir.start((high) => this.screen.motion(high));
      }
    } else {
      this.sendSocketNotification("GLASSFRAME_SCREEN", { on: this.screen.on });
    }
  },

  async _scan(first = false) {
    if (this.scanning) return this.scanning;
    const lib = this.library;
    const before = lib.files.size;
    this.scanning = lib
      .scan()
      .then(() => {
        if (lib !== this.library) return;
        if (lib.error) console.error(`[MMM-GlassFrame] ${lib.error}`);
        if (first || lib.files.size !== before) {
          const extra = lib.skipped ? ` (${lib.skipped} other files skipped, e.g. .heic or videos)` : "";
          console.log(`[MMM-GlassFrame] ${lib.files.size} photos in ${lib.root}${extra}`);
        }
        this._send();
      })
      .catch((err) => console.error(`[MMM-GlassFrame] Scan failed: ${err.message}`))
      .finally(() => {
        this.scanning = null;
      });
    return this.scanning;
  },

  _send() {
    if (!this.library || !this.library.scanned) return; // the first scan sends it when done
    this.sendSocketNotification("GLASSFRAME_PHOTOS", {
      dir: this.library.root,
      photos: this.library.list(),
      error: this.library.files.size ? null : this.library.error
    });
  }
});
