/* photo-library.js
 * Finds the photos in MMM-GlassFrame's folder (server side). Only files found by a scan can be
 * served, so the photo URL can't be used to read anything else on the Pi.
 *
 * Each folder directly inside the photo folder is an album; its name is the album name shown on
 * screen. Photos in sub-folders of an album belong to that album. Folders whose name starts with
 * "-" are skipped (at any level), so an album can be hidden by renaming it "-Album".
 */
const fs = require("fs");
const path = require("path");

const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"]);
// Hidden files and the folders NAS boxes add for thumbnails and deleted files.
const SKIP_DIRS = new Set(["@eadir", "#recycle", "$recycle.bin", "#snapshot", ".snapshots", "lost+found"]);

class PhotoLibrary {
  constructor({ dir, recursive = true, maxPhotos = 20000 } = {}) {
    this.root = dir ? path.resolve(String(dir)) : "";
    this.recursive = recursive !== false;
    this.maxPhotos = Math.max(1, Number(maxPhotos) || 20000);
    this.files = new Map(); // id (relative path, "/" separated) -> { abs, mtime, album }
    this.skipped = 0; // files that aren't a supported picture type (e.g. .heic)
    this.error = null;
    this.scanned = false; // true once a scan has finished (found photos or not)
  }

  async scan() {
    if (!this.root) {
      this.error = "No photoDir set";
      return this.list();
    }
    const found = new Map();
    let skipped = 0;
    const walk = async (dir, rel) => {
      if (found.size >= this.maxPhotos) return;
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        if (found.size >= this.maxPhotos) return;
        const name = e.name;
        if (name.startsWith(".") || SKIP_DIRS.has(name.toLowerCase())) continue;
        const abs = path.join(dir, name);
        const id = rel ? `${rel}/${name}` : name;
        let isDir = e.isDirectory();
        let isFile = e.isFile();
        // Symlinks, and entries whose type the filesystem doesn't report (some SMB/NFS mounts
        // give "unknown" for everything), are checked with stat.
        if (e.isSymbolicLink() || (!isDir && !isFile)) {
          try {
            const st = await fs.promises.stat(abs);
            isDir = st.isDirectory();
            isFile = st.isFile();
          } catch {
            continue;
          }
        }
        if (isDir) {
          if (name.startsWith("-")) continue; // "-Album": hidden
          // Album folders are always read; folders inside an album only with `recursive`.
          if (this.recursive || !rel) {
            try {
              await walk(abs, id);
            } catch {
              /* unreadable sub-folder: skip it */
            }
          }
        } else if (isFile) {
          if (!IMAGE_EXTS.has(path.extname(name).toLowerCase())) {
            skipped++;
            continue;
          }
          try {
            const st = await fs.promises.stat(abs);
            // Album = the top-level folder; photos loose in the photo folder have none.
            const album = rel ? rel.split("/")[0] : "";
            if (st.size > 0) found.set(id, { abs, mtime: st.mtimeMs, album });
          } catch {
            /* vanished mid-scan */
          }
        }
      }
    };
    try {
      await walk(this.root, "");
      this.files = found;
      this.skipped = skipped;
      this.error = null;
    } catch (err) {
      // Folder missing or the share dropped: keep the last good list.
      this.error = err.code === "ENOENT" ? `Folder not found: ${this.root}` : `Can't read ${this.root} (${err.code || err.message})`;
    }
    this.scanned = true;
    return this.list();
  }

  list() {
    return [...this.files.entries()].map(([id, f]) => ({ id, mtime: Math.round(f.mtime), album: f.album }));
  }

  /** Absolute path for an id from the last scan, or null. */
  resolve(id) {
    const f = this.files.get(String(id || ""));
    return f ? f.abs : null;
  }
}

module.exports = { PhotoLibrary, IMAGE_EXTS };
