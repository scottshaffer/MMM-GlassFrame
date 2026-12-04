/* Tests for MMM-GlassFrame. Run: npm test */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { Playlist } = require("./playlist");
const { PhotoLibrary } = require("./photo-library");
const { ScreenPower, parseEdge } = require("./presence");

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

  const flat = new PhotoLibrary({ dir, recursive: false });
  assert.deepEqual((await flat.scan()).map((p) => p.id), ["one.JPG"]);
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

/* ---------- screen power ---------- */

function screen(opts = {}) {
  const ran = [];
  const changes = [];
  const timers = new Map();
  let n = 0;
  const s = new ScreenPower(
    Object.assign({ offDelayMs: 60000, graceMs: 0, onCommand: "on", offCommand: "off" }, opts),
    {
      run: (cmd) => ran.push(cmd),
      setTimeout: (fn, ms) => (timers.set(++n, { fn, ms }), n),
      clearTimeout: (id) => timers.delete(id),
      onChange: (on) => changes.push(on),
      log: { log() {}, error() {} }
    }
  );
  const fire = () => {
    const [[id, t]] = [...timers.entries()];
    timers.delete(id);
    t.fn();
  };
  return { s, ran, changes, timers, fire };
}

test("screen turns off after the quiet period and back on with motion", () => {
  const { s, ran, timers, fire } = screen();
  s.start();
  assert.deepEqual(ran, ["on"]);
  fire();
  assert.equal(s.on, false);
  assert.deepEqual(ran, ["on", "off"]);
  s.motion(true);
  assert.equal(s.on, true);
  assert.equal(timers.size, 0, "no countdown while the sensor sees motion");
  s.motion(false);
  assert.equal([...timers.values()][0].ms, 60000);
});

test("touches restart the countdown; startup grace is respected", () => {
  const { s, timers } = screen({ graceMs: 120000 });
  s.start();
  assert.equal([...timers.values()][0].ms, 120000);
  s.activity();
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, 60000);
});

test("screenOffMinutes 0 never turns the screen off", () => {
  const { s, timers } = screen({ offDelayMs: 0 });
  s.start();
  s.motion(false);
  assert.equal(timers.size, 0);
});

test("gpiomon lines from libgpiod v1 and v2", () => {
  assert.equal(parseEdge("10002.907638045\trising\tgpiochip0 23"), true);
  assert.equal(parseEdge("event: FALLING EDGE offset: 23 timestamp: [1.2]"), false);
  assert.equal(parseEdge("something else"), null);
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
  const { m, overlay, sent, sock } = setup({ pirGPIO: 23, screenOffMinutes: 5 });
  assert.ok(m.framed);
  assert.ok(overlay.classList.contains("gf-show"));
  assert.ok(sent.some(([n]) => n === "GLASSLOCK_LOCK"));
  assert.equal(sock[0][0], "GLASSFRAME_CONFIG");
  assert.equal(sock[0][1].pirGPIO, 23);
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

test("a 4:3 photo is contained; a 16:9 one fills the screen", () => {
  const { m } = setup();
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

test("touches tell the helper someone is here, at most every 10 s", () => {
  const { win, sock } = setup();
  win.fire("pointerdown");
  win.fire("pointerdown");
  assert.equal(sock.filter(([n]) => n === "GLASSFRAME_ACTIVITY").length, 1);
});

test("screen off brings the photos back and pauses them; screen on resumes", async () => {
  const { m, overlay, sent, flush } = setup({ order: "name" });
  m.socketNotificationReceived("GLASSFRAME_PHOTOS", photos("a.jpg", "b.jpg"));
  await flush();
  overlay.fire("pointerup");
  sent.length = 0;
  m.socketNotificationReceived("GLASSFRAME_SCREEN", { on: false });
  assert.ok(m.framed);
  assert.ok(sent.some(([n]) => n === "GLASSLOCK_LOCK"));
  assert.equal(m.timers.cycle, null, "no photo changes while the screen is off");
  m.socketNotificationReceived("GLASSFRAME_SCREEN", { on: true });
  await flush();
  assert.equal(m.current.id, "b.jpg");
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
