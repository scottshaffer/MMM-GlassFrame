/* node_helper.js for MMM-GlassFrame
 * Scans the photo folder (and rescans it, so new photos show up) and serves the photos at
 * /MMM-GlassFrame/photo?id=...
 */
const NodeHelper = require("node_helper");
const { PhotoLibrary } = require("./photo-library");

module.exports = NodeHelper.create({
  start() {
    this.library = null;
    this.libraryKey = "";
    this.scanTimer = null;
    this.scanning = null;
    this.expressApp.get("/MMM-GlassFrame/photo", (req, res) => {
      const abs = this.library && this.library.resolve(req.query.id);
      if (!abs) {
        console.warn(`[MMM-GlassFrame] Photo not found: ${req.query.id}`);
        return res.sendStatus(404);
      }
      res.sendFile(abs, { maxAge: "1d", dotfiles: "allow" }, (err) => {
        if (err) console.warn(`[MMM-GlassFrame] Couldn't send ${abs}: ${err.code || err.message}`);
        if (err && !res.headersSent) res.sendStatus(404);
      });
    });
  },

  stop() {
    clearInterval(this.scanTimer);
  },

  socketNotificationReceived(notification, payload) {
    if (notification === "GLASSFRAME_CONFIG") this._configure(payload || {});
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
          const albums = new Set([...lib.files.values()].map((f) => f.album || "(no album)"));
          console.log(`[MMM-GlassFrame] ${lib.files.size} photos in ${albums.size} album(s) in ${lib.root}${extra}`);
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
