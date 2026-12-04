/* Tests for MMM-GlassFrame. Run: npm test */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { Playlist } = require("./playlist");
const { PhotoLibrary } = require("./photo-library");

/* ---------- playlist ---------- */

const items = (...ids) => ids.map((id, i) => ({ id, mtime: i }));

test("shuffle shows every photo once before repeating, never twice in a row", () => {
  const p = new Playlist("shuffle");
  p.update(items("a", "b", "c", "d"));
  for (let round = 0; round < 20; round++) {
    const seen = [];
    for (let i = 0; i < 4; i++) seen.push(p.next().id);
    assert.deepEqual([...seen].sort(), ["a", "b", "c", "d"]);
    const before = p.last;
    assert.notEqual(p.next().id, before);
    p.queue.length = 0; // start the next round cleanly
  }
});

test("photos added later are shown next, newest first", () => {
  const p = new Playlist("name");
  p.update(items("a", "b", "c"));
  assert.equal(p.next().id, "a");
  const fresh = p.update([...items("a", "b", "c"), { id: "old-new", mtime: 50 }, { id: "new-new", mtime: 90 }]);
  assert.equal(fresh, 2);
  assert.equal(p.next().id, "new-new");
  assert.equal(p.next().id, "old-new");
  assert.equal(p.next().id, "b");
});

test("removed photos leave the queue; empty list gives null", () => {
  const p = new Playlist("name");
  p.update(items("a", "b", "c"));
  p.update(items("c"));
  assert.equal(p.next().id, "c");
  p.update([]);
  assert.equal(p.next(), null);
});

test("newest and name orders", () => {
  const n = new Playlist("newest");
  n.update([{ id: "x", mtime: 1 }, { id: "y", mtime: 3 }, { id: "z", mtime: 2 }]);
  assert.deepEqual([n.next().id, n.next().id, n.next().id], ["y", "z", "x"]);
  const a = new Playlist("name");
  a.update(items("img10.jpg", "img2.jpg", "img1.jpg"));
  assert.deepEqual([a.next().id, a.next().id, a.next().id], ["img1.jpg", "img2.jpg", "img10.jpg"]);
});

/* ---------- photo library ---------- */

test("scans pictures in sub-folders, skips hidden, NAS and non-picture files", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gf-"));
  const put = (rel, data = "x") => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), data);
  };
  put("one.JPG");
  put("trip/two.png");
  put("trip/deep/three.webp");
  put("notes.txt");
  put("phone.heic");
  put(".hidden.jpg");
  put("@eaDir/thumb.jpg");
  put("empty.jpg", "");
  const lib = new PhotoLibrary({ dir });
  const list = await lib.scan();
  assert.deepEqual(list.map((p) => p.id).sort(), ["one.JPG", "trip/deep/three.webp", "trip/two.png"]);
  assert.equal(lib.skipped, 2);
  assert.equal(lib.resolve("trip/two.png"), path.join(dir, "trip/two.png"));
  assert.equal(lib.resolve("../etc/passwd"), null, "only scanned files resolve");
  assert.equal(lib.resolve("notes.txt"), null);

});

test("entries of unknown type (some network mounts) are checked with stat", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gf-"));
  fs.mkdirSync(path.join(dir, "Album"));
  fs.writeFileSync(path.join(dir, "Album", "a.jpg"), "x");
  fs.writeFileSync(path.join(dir, "Album", "b.jpg"), "x");
  const real = fs.promises.readdir;
  fs.promises.readdir = async (d, o) =>
    (await real(d, o)).map((e) => ({ name: e.name, isDirectory: () => false, isFile: () => false, isSymbolicLink: () => false }));
  try {
    const list = await new PhotoLibrary({ dir }).scan();
    assert.deepEqual(list.map((p) => p.id).sort(), ["Album/a.jpg", "Album/b.jpg"]);
  } finally {
    fs.promises.readdir = real;
  }
});

test("each top-level folder is an album; '-' folders are skipped", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gf-"));
  const put = (rel) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), "x");
  };
  put("Beach 2024/a.jpg");
  put("Beach 2024/day two/b.jpg");
  put("Christmas/c.jpg");
  put("-Drafts/d.jpg");
  put("Christmas/-rejects/e.jpg");
  put("loose.jpg");
  const lib = new PhotoLibrary({ dir });
  const byId = Object.fromEntries((await lib.scan()).map((p) => [p.id, p.album]));
  assert.deepEqual(byId, {
    "Beach 2024/a.jpg": "Beach 2024",
    "Beach 2024/day two/b.jpg": "Beach 2024",
    "Christmas/c.jpg": "Christmas",
    "loose.jpg": ""
  });
  const flat = new PhotoLibrary({ dir, recursive: false });
  assert.deepEqual((await flat.scan()).map((p) => p.id).sort(), ["Beach 2024/a.jpg", "Christmas/c.jpg", "loose.jpg"], "albums are read even without recursive");
});

test("a missing folder reports an error and keeps the last good list", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gf-"));
  fs.writeFileSync(path.join(dir, "a.jpg"), "x");
  const lib = new PhotoLibrary({ dir });
  await lib.scan();
  fs.rmSync(dir, { recursive: true });
  const list = await lib.scan();
  assert.equal(list.length, 1);
  assert.match(lib.error, /not found/);
  assert.ok(lib.scanned);
});

/* ---------- front end ---------- */

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this._classes = new Set();
    this.attrs = {};
    this.listeners = {};
    this.style = { setProperty: (k, v) => (this.style[k] = v) };
    this.textContent = "";
    this.innerHTML = "";
    this.offsetWidth = 0;
    this.classList = {
      add: (...c) => c.forEach((x) => this._classes.add(x)),
      remove: (...c) => c.forEach((x) => this._classes.delete(x)),
      contains: (c) => this._classes.has(c),
      toggle: (c, on) => (on ? this._classes.add(c) : this._classes.delete(c))
    };
  }
  set className(v) {
    this._classes = new Set(`${v}`.split(/\s+/).filter(Boolean));
  }
  get className() {
    return [...this._classes].join(" ");
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  appendChild(c) {
    this.children.push(c);
    return c;
  }
  removeChild(c) {
    this.children = this.children.filter((x) => x !== c);
  }
  addEventListener(ev, fn) {
    (this.listeners[ev] = this.listeners[ev] || []).push(fn);
  }
  fire(ev, extra = {}) {
    const e = Object.assign({ type: ev, cancelable: true, preventDefault() {}, stopPropagation() {} }, extra);
    (this.listeners[ev] || []).forEach((fn) => fn(e));
  }
}

class FakeImage extends FakeElement {
  constructor() {
    super("img");
    this.naturalWidth = 4000;
    this.naturalHeight = 3000;
    FakeImage.made.push(this);
  }
  decode() {
    return Promise.resolve();
  }
}

function setup(overrides = {}) {
  FakeImage.made = [];
  const body = new FakeElement("body");
  const sent = [];
  const sock = [];
  const timers = [];
  const sandbox = {
    Module: { register: (n, d) => (sandbox.def = d) },
    Log: { info() {}, log() {}, warn() {}, error() {} },
    config: { language: "en-US", timeFormat: 12 },
    window: {
      innerWidth: 1920,
      innerHeight: 1080,
      listeners: {},
      addEventListener(ev, fn) {
        (this.listeners[ev] = this.listeners[ev] || []).push(fn);
      },
      fire(ev) {
        const e = { type: ev, preventDefault() {}, stopPropagation() {} };
        (this.listeners[ev] || []).forEach((fn) => fn(e));
      }
    },
    navigator: { userAgent: "x86_64" },
    document: { createElement: (t) => new FakeElement(t), body },
    Image: FakeImage,
    Intl,
    Date,
    Math,
    Promise,
    setTimeout: (fn, ms) => (timers.push({ fn, ms, live: true }), timers.length),
    clearTimeout: (id) => id && timers[id - 1] && (timers[id - 1].live = false)
  };
  vm.createContext(sandbox);
  sandbox.GlassFramePlaylist = Playlist;
  const file = path.join(__dirname, "MMM-GlassFrame.js");
  vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  const m = Object.assign({}, sandbox.def, {
    name: "MMM-GlassFrame",
    config: Object.assign({}, sandbox.def.defaults, overrides),
    file: (f) => f,
    sendNotification: (n, p) => sent.push([n, p]),
    sendSocketNotification: (n, p) => sock.push([n, p])
  });
  m.start();
  m.notificationReceived("DOM_OBJECTS_CREATED");
  const overlay = body.children[0];
  // Runs the newest live timer whose delay matches `ms`.
  const runTimer = (ms) => {
    const t = [...timers].reverse().find((x) => x.live && x.ms === ms);
    assert.ok(t, `a live ${ms}ms timer`);
    t.live = false;
    t.fn();
  };
  const flush = () => new Promise((r) => setImmediate(r));
  return { m, body, overlay, sent, sock, win: sandbox.window, timers, runTimer, flush };
}

const photos = (...ids) => ({ dir: "/photos", photos: ids.map((id, i) => ({ id, mtime: i })) });

test("starts as a photo frame, locks GlassLock, and sends its config", () => {
  const { m, overlay, sent, sock } = setup({ photoDir: "/opt/magic_mirror/photos" });
  assert.ok(m.framed);
  assert.ok(overlay.classList.contains("gf-show"));
  assert.ok(sent.some(([n]) => n === "GLASSLOCK_LOCK"));
  assert.equal(sock[0][0], "GLASSFRAME_CONFIG");
  assert.equal(sock[0][1].photoDir, "/opt/magic_mirror/photos");
});

test("photos arrive and are shown, then change every interval", async () => {
  const { m, overlay, runTimer, flush } = setup({ order: "name", interval: 30 });
  m.socketNotificationReceived("GLASSFRAME_PHOTOS", photos("a b.jpg", "c.jpg"));
  await flush();
  assert.equal(FakeImage.made[0].src, "/MMM-GlassFrame/photo?id=a%20b.jpg&v=0");
  assert.equal(m.current.id, "a b.jpg");
  const on = () => overlay.children.filter((c) => c.classList.contains("gf-on"));
  assert.equal(on().length, 1);
  runTimer(30000);
  await flush();
  assert.equal(m.current.id, "c.jpg");
  assert.equal(on().length, 1, "only one slide showing after the cross-fade");
});

test("album name is shown with each photo and hidden for loose photos", async () => {
  const { m, runTimer, flush } = setup({ order: "name", interval: 30 });
  m.socketNotificationReceived("GLASSFRAME_PHOTOS", {
    dir: "/photos",
    photos: [{ id: "Beach/a.jpg", mtime: 1, album: "Beach" }, { id: "Xmas/b.jpg", mtime: 2, album: "Xmas" }, { id: "z.jpg", mtime: 3, album: "" }]
  });
  await flush();
  const a = m.refs.album;
  runTimer(0);
  assert.equal(a.textContent, "Beach");
  assert.ok(a.classList.contains("gf-show"));
  runTimer(30000);
  await flush();
  assert.ok(!a.classList.contains("gf-show"), "fades out before changing");
  runTimer(400);
  assert.equal(a.textContent, "Xmas");
  assert.ok(a.classList.contains("gf-show"));
  runTimer(30000);
  await flush();
  assert.ok(!a.classList.contains("gf-show"), "no album, no panel");
});

test("showAlbum false has no album panel", () => {
  assert.equal(setup({ showAlbum: false }).m.refs.album, null);
});

test("fills the screen by default; fit auto contains photos of a different shape", () => {
  assert.equal(setup().m._fitFor(3000, 4000), "cover", "default: always fill the screen");
  assert.equal(setup().m.refs.time, null, "no clock card by default");
  const { m } = setup({ fit: "auto" });
  assert.equal(m._fitFor(4000, 3000), "contain");
  assert.equal(m._fitFor(3840, 2160), "cover");
  assert.equal(m._fitFor(3000, 4000), "contain");
});

test("a tap hides the photos (keypad shows) and idle brings them back, locked", () => {
  const { m, overlay, sent, runTimer } = setup({ idleMinutes: 3 });
  sent.length = 0;
  overlay.fire("pointerup");
  assert.ok(!m.framed);
  assert.ok(!overlay.classList.contains("gf-show"));
  assert.ok(overlay.classList.contains("gf-leaving"), "still catching the rest of the tap");
  runTimer(450);
  assert.ok(!overlay.classList.contains("gf-leaving"));
  runTimer(180000);
  assert.ok(m.framed);
  assert.ok(sent.some(([n]) => n === "GLASSLOCK_LOCK"));
});

test("activity while awake postpones the photos", () => {
  const { m, overlay, win, timers } = setup({ idleMinutes: 2 });
  overlay.fire("pointerup");
  const live = () => timers.filter((t) => t.live && t.ms === 120000).length;
  win.fire("pointerdown");
  assert.equal(live(), 1, "the old idle timer is replaced, not added to");
  assert.ok(!m.framed);
});

test("mouse moves don't wake the frame unless wakeOnMouseMove; keys do", () => {
  const a = setup();
  a.win.fire("mousemove");
  assert.ok(a.m.framed);
  a.win.fire("keydown");
  assert.ok(!a.m.framed);
  const b = setup({ wakeOnMouseMove: true });
  b.win.fire("mousemove");
  assert.ok(!b.m.framed);
});

test("no photos shows a message with the folder", () => {
  const { m } = setup();
  m.socketNotificationReceived("GLASSFRAME_PHOTOS", { dir: "/photos", photos: [], error: null });
  assert.ok(m.refs.empty.classList.contains("gf-show"));
  assert.match(m.refs.emptyText.textContent, /\/photos/);
});

test("lockOnFrame false leaves GlassLock alone", () => {
  const { sent } = setup({ lockOnFrame: false });
  assert.ok(!sent.some(([n]) => n === "GLASSLOCK_LOCK"));
});
