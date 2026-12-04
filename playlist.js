/* playlist.js
 * Photo order for MMM-GlassFrame. Loaded in the browser (window.GlassFramePlaylist) and by the
 * tests (module.exports).
 *
 * - "shuffle": every photo once in random order, then reshuffle (never the same photo twice in a row)
 * - "newest":  newest file first
 * - "name":    by folder/file name (numbers sorted as numbers)
 *
 * Photos that appear in a later scan are shown next (newest first) when newFirst is on, so a photo
 * dropped into the folder turns up within a scan or two instead of after the whole library.
 */
(function (root) {
  class Playlist {
    constructor(order = "shuffle", rand = Math.random) {
      this.order = ["shuffle", "newest", "name"].includes(order) ? order : "shuffle";
      this.rand = rand;
      this.items = new Map(); // id -> { id, mtime }
      this.queue = [];
      this.loaded = false;
      this.last = null;
    }

    get size() {
      return this.items.size;
    }

    /** items: [{ id, mtime }]. Returns the number of photos new since the last update. */
    update(items, { newFirst = true } = {}) {
      const next = new Map();
      (items || []).forEach((it) => it && it.id && next.set(it.id, it));
      const fresh = this.loaded ? [...next.values()].filter((it) => !this.items.has(it.id)) : [];
      this.items = next;
      this.queue = this.queue.filter((id) => next.has(id));
      if (!this.loaded) {
        this.loaded = true;
        this.queue = this._ordered();
        return 0;
      }
      if (fresh.length) {
        const ids = fresh.sort((a, b) => b.mtime - a.mtime).map((it) => it.id);
        if (newFirst) {
          this.queue.unshift(...ids);
        } else {
          ids.forEach((id) => this.queue.splice(Math.floor(this.rand() * (this.queue.length + 1)), 0, id));
        }
      }
      return fresh.length;
    }

    next() {
      if (!this.items.size) return null;
      if (!this.queue.length) {
        this.queue = this._ordered();
        if (this.queue.length > 1 && this.queue[0] === this.last) this.queue.push(this.queue.shift());
      }
      const id = this.queue.shift();
      this.last = id;
      return this.items.get(id) || null;
    }

    _ordered() {
      const all = [...this.items.values()];
      if (this.order === "newest") return all.sort((a, b) => b.mtime - a.mtime).map((it) => it.id);
      if (this.order === "name") {
        return all.map((it) => it.id).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
      }
      const ids = all.map((it) => it.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(this.rand() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      return ids;
    }
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { Playlist };
  else root.GlassFramePlaylist = Playlist;
})(typeof window !== "undefined" ? window : this);
