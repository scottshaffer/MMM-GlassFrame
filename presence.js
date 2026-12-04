/* presence.js
 * Screen power for MMM-GlassFrame (server side), replacing MMM-PresenceScreenControl:
 * a PIR motion sensor (read with gpiomon) and touches keep the screen on; after
 * `offDelayMs` with no motion and no touch it runs `offCommand`. Motion runs `onCommand`.
 *
 * While the sensor output is high (HC-SR501 in repeat-trigger mode holds it high as long as it
 * sees movement) the countdown doesn't run; it starts when the output falls.
 */
const { spawn, exec } = require("child_process");

class ScreenPower {
  constructor(opts = {}, deps = {}) {
    this.offDelayMs = Math.max(0, Number(opts.offDelayMs) || 0); // 0 = never turn off
    this.graceMs = Math.max(0, Number(opts.graceMs) || 0);
    this.onCommand = opts.onCommand || "";
    this.offCommand = opts.offCommand || "";
    this.run = deps.run || ((cmd, cb) => exec(cmd, { timeout: 15000 }, cb));
    this.setTimeout = deps.setTimeout || setTimeout;
    this.clearTimeout = deps.clearTimeout || clearTimeout;
    this.onChange = deps.onChange || (() => {});
    this.log = deps.log || console;
    this.on = true;
    this.high = false;
    this.timer = null;
  }

  start() {
    this._power(true, "start");
    this._arm(Math.max(this.graceMs, this.offDelayMs));
  }

  /** PIR edge: true = motion started (rising), false = motion ended (falling). */
  motion(high) {
    this.high = !!high;
    if (this.high) {
      this._clear();
      if (!this.on) this._power(true, "motion");
    } else {
      this._arm();
    }
  }

  /** Touch / mouse / key on the mirror. */
  activity() {
    if (!this.on) this._power(true, "touch");
    if (!this.high) this._arm();
  }

  stop() {
    this._clear();
  }

  _arm(ms = this.offDelayMs) {
    this._clear();
    if (!this.offDelayMs || !this.offCommand) return;
    this.timer = this.setTimeout(() => {
      this.timer = null;
      if (!this.high) this._power(false, "no motion");
    }, ms);
  }

  _clear() {
    if (this.timer) this.clearTimeout(this.timer);
    this.timer = null;
  }

  _power(on, reason) {
    const changed = this.on !== on;
    this.on = on;
    const cmd = on ? this.onCommand : this.offCommand;
    if (cmd) {
      this.run(cmd, (err, _out, stderr) => {
        if (err) this.log.error(`[MMM-GlassFrame] Screen ${on ? "on" : "off"} command failed: ${(stderr || err.message || "").trim()}`);
      });
    }
    if (changed || reason === "start") {
      this.log.log(`[MMM-GlassFrame] Screen ${on ? "on" : "off"} (${reason})`);
      this.onChange(on, reason);
    }
  }
}

/** Parses a gpiomon output line (libgpiod v1 or v2). Returns true (rising), false (falling) or null. */
function parseEdge(line) {
  if (/rising/i.test(line)) return true;
  if (/falling/i.test(line)) return false;
  return null;
}

/**
 * Watches a GPIO line with gpiomon and calls onEdge(true|false). Restarts gpiomon if it exits.
 * The args default to libgpiod v2 (`gpiomon -c gpiochip0 23`); v1 needs `gpiomon gpiochip0 23`.
 */
class PirWatcher {
  constructor({ chip = "gpiochip0", gpio, args = null, command = "gpiomon" } = {}, deps = {}) {
    this.command = command;
    this.args = Array.isArray(args) ? args.map(String) : ["-c", String(chip), String(gpio)];
    this.spawn = deps.spawn || spawn;
    this.log = deps.log || console;
    this.proc = null;
    this.stopped = false;
    this.failures = 0;
    this.restartTimer = null;
  }

  start(onEdge) {
    this.onEdge = onEdge;
    this.stopped = false;
    this._launch();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.restartTimer);
    if (this.proc) this.proc.kill();
    this.proc = null;
  }

  _launch() {
    if (this.stopped) return;
    let buf = "";
    let proc;
    try {
      proc = this.spawn(this.command, this.args);
    } catch (err) {
      this._failed(err.message);
      return;
    }
    this.proc = proc;
    this.log.log(`[MMM-GlassFrame] Watching motion sensor: ${this.command} ${this.args.join(" ")}`);
    proc.stdout.on("data", (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      lines.forEach((line) => {
        const edge = parseEdge(line);
        if (edge !== null) {
          this.failures = 0;
          this.onEdge(edge);
        }
      });
    });
    proc.stderr.on("data", (d) => this.log.error(`[MMM-GlassFrame] gpiomon: ${d.toString().trim()}`));
    proc.on("error", (err) => this._failed(err.code === "ENOENT" ? `${this.command} not found - is gpiod installed in the MagicMirror image` : err.message));
    proc.on("exit", (code) => {
      if (this.proc === proc) this.proc = null;
      if (!this.stopped) this._failed(`gpiomon exited (${code})`);
    });
  }

  _failed(msg) {
    if (this.stopped || this.restartTimer) return;
    this.failures++;
    const wait = Math.min(60000, 2000 * 2 ** Math.min(this.failures - 1, 5));
    this.log.error(`[MMM-GlassFrame] Motion sensor: ${msg}. Retrying in ${Math.round(wait / 1000)}s`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this._launch();
    }, wait);
  }
}

module.exports = { ScreenPower, PirWatcher, parseEdge };
