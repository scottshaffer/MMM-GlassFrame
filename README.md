# MMM-GlassFrame

A photo-frame screen saver for [MagicMirror²](https://magicmirror.builders/). When nobody is using the
mirror, it fills the screen with photos from a folder (a NAS share works) and changes them every minute.
Tap the screen and the photos go away. With [MMM-GlassLock](https://github.com/scottshaffer/MMM-GlassLock)
installed, the tap brings up the PIN keypad. After a few minutes without a touch, the photos come back.

It can also run the screen's power from a PIR motion sensor, so it replaces
[MMM-PresenceScreenControl](https://github.com/rkorell/MMM-PresenceScreenControl).

Styled to match MMM-GlassClock, MMM-GlassTempest, MMM-GlassMonthlyCalendar and MMM-GlassLock.

![Photo frame](screenshots/frame.jpg)

| Tap → PIN keypad | Portrait photo at night |
|---|---|
| ![Tap to PIN](screenshots/tap-to-pin.jpg) | ![Portrait at night](screenshots/portrait-night.jpg) |

## Features

- Full-screen photos with a cross-fade, changing every `interval` seconds
- Photos come from a folder and its sub-folders. New photos are found every few minutes and shown
  next, so a photo dropped into the folder appears within a few minutes
- Photos close to the screen's shape fill it. Others (portrait photos, for example) are shown whole on
  a soft blurred copy of themselves
- A glass clock with the date in a corner
- Photos are darker at night, following the Glass modules' day/night switch
- A tap hides the photos. The tap is caught by the photo frame, so it can't press a key on the keypad
  underneath
- MMM-GlassLock is locked whenever the photos come up
- Optional: motion sensor and touches keep the screen on, and it turns off after a quiet period.
  Motion wakes it straight into the photo frame
- Light on a Raspberry Pi: each photo is decoded before it fades in, and nothing under the photos is
  animated while they're showing

## Installation

1. Clone the module into your MagicMirror `modules` folder. On MagicMirrorOS that's
   `/opt/mm/mounts/modules`:

   ```bash
   cd /opt/mm/mounts/modules
   git clone https://github.com/scottshaffer/MMM-GlassFrame
   ```

   There is nothing to `npm install`.

2. Let MagicMirror see the photo folder (see [Photo folder](#photo-folder)).

3. Add the module to `config/config.js` (see [Configuration](#configuration)). If you used
   MMM-PresenceScreenControl, remove it (see [Replacing MMM-PresenceScreenControl](#replacing-mmm-presencescreencontrol)).

4. Restart MagicMirror. On MagicMirrorOS: `docker restart mm`.

## Photo folder

MagicMirror runs in a Docker container on MagicMirrorOS, so a folder on the Pi (such as a mounted
Samba/SMB or NFS share) has to be passed into the container. Add a volume to
`/opt/mm/run/compose.override.yaml`, next to what's already there:

```yaml
services:
  magicmirror:
    volumes:
      - /mnt/photoframe:/photos:ro     # <folder on the Pi>:<folder inside MagicMirror>:read-only
```

Replace `/mnt/photoframe` with the folder where the share is mounted on the Pi. Then recreate the
container:

```bash
cd /opt/mm/run
docker compose up -d --force-recreate
docker exec mm ls /photos | head     # should list your photos
```

`photoDir` in the config is the folder *inside* the container (`/photos` above).

If the share is mounted after Docker starts (common with network shares), MagicMirror may see an empty
folder. Mounting it with `x-systemd.automount` in `/etc/fstab`, or restarting `mm` after the mount is up,
fixes that.

## Configuration

Photo frame and motion sensor together (this replaces MMM-PresenceScreenControl):

```js
{
  module: "MMM-GlassFrame",            // no position needed: it covers the whole screen
  config: {
    photoDir: "/photos",
    interval: 60,                      // seconds per photo
    idleMinutes: 2,                    // back to photos after 2 minutes without a touch
    performanceProfile: "pi",

    pirGPIO: 23,                       // motion sensor
    screenOffMinutes: 10,              // screen off after 10 minutes without motion or touch
    onCommand:  "ddcutil --bus 20 setvcp d6 1",
    offCommand: "ddcutil --bus 20 setvcp d6 4"
  }
},
```

Just the photo frame (no screen power control): leave out `pirGPIO`, `screenOffMinutes` and the
commands.

### Options

**Photos**

| Option | Default | What it does |
|---|---|---|
| `photoDir` | `"/photos"` | The photo folder, as MagicMirror sees it (inside the container). |
| `interval` | `60` | Seconds each photo is shown (at least 5). |
| `order` | `"shuffle"` | `"shuffle"` (every photo once, then reshuffled), `"newest"` (newest file first) or `"name"` (by folder and file name). |
| `showNewFirst` | `true` | Photos added to the folder are shown next. |
| `rescanMinutes` | `5` | How often to look for new or removed photos. |
| `recursive` | `true` | Include sub-folders. |
| `fit` | `"auto"` | `"auto"` fills the screen when a photo's shape is close to the screen's, and shows it whole otherwise. `"cover"` always fills the screen (cropping), `"contain"` always shows the whole photo. |
| `transitionMs` | `1500` | Cross-fade length in milliseconds. |
| `kenBurns` | `false` | A slow zoom while each photo is shown. |
| `nightDim` | `0.3` | How much darker photos are at night (0–1). Uses the Glass modules' day/night switch; without them, photos are always dimmed by this much, so set `0`. |

**Screen saver**

| Option | Default | What it does |
|---|---|---|
| `idleMinutes` | `2` | The photos come back after this many minutes without a touch, click or key press. `0` = only when the screen turns off or on a `GLASSFRAME_SHOW` notification. |
| `startInFrame` | `true` | Show the photos when the mirror starts. |
| `lockOnFrame` | `true` | Lock MMM-GlassLock whenever the photos come up, so a tap shows the keypad. |
| `wakeOnMouseMove` | `false` | Moving the mouse (not just clicking) hides the photos. |

**Clock**

| Option | Default | What it does |
|---|---|---|
| `showClock` | `true` | Time and date on the photos. |
| `clockCorner` | `"bottom_left"` | `"bottom_left"`, `"bottom_right"`, `"top_left"` or `"top_right"`. |
| `timeFormat` | `null` | `12` or `24`. `null` uses MagicMirror's setting. |
| `locale`, `timeZone` | `null` | e.g. `"en-US"`, `"America/Chicago"`. `null` uses MagicMirror's language and the Pi's time zone. |

**Screen power** (optional)

| Option | Default | What it does |
|---|---|---|
| `pirGPIO` | `null` | GPIO number of the motion sensor's output, e.g. `23`. `null` = no sensor. |
| `pirChip` | `"gpiochip0"` | GPIO chip. `gpiochip0` on a Pi 4. |
| `gpiomonArgs` | `null` | Arguments for `gpiomon` if the default (`-c gpiochip0 23`, libgpiod 2) doesn't suit, e.g. `["gpiochip0", "23"]` for libgpiod 1. |
| `screenOffMinutes` | `0` | Turn the screen off after this many minutes without motion or a touch. `0` = never. |
| `startupGraceSeconds` | `60` | The screen stays on at least this long after the mirror starts. |
| `onCommand` | `""` | Command that turns the screen on. |
| `offCommand` | `""` | Command that turns the screen off. |

`performanceProfile`: `"auto"` (default), `"pi"` or `"full"`. `"pi"` draws the clock's glass without a
live blur so cross-fades stay smooth. Set it on a Pi; `"auto"` usually detects one.

## Replacing MMM-PresenceScreenControl

GlassFrame reads the motion sensor the same way (`gpiomon` in the MagicMirror container) and runs the
same `ddcutil` commands, so the custom `local/magicmirror-gpio` image and the `/dev/i2c-20` device in
`compose.override.yaml` stay as they are.

1. Remove the MMM-PresenceScreenControl block from `config.js`. **Both modules can't watch the same GPIO
   pin**; the second one gets a "device or resource busy" error.
2. Copy its settings across:

   | MMM-PresenceScreenControl | MMM-GlassFrame |
   |---|---|
   | `pirGPIO: 23` | `pirGPIO: 23` |
   | `counterTimeout: 120` (seconds) | `screenOffMinutes: 2` (minutes) |
   | `startupGracePeriod: 60` | `startupGraceSeconds: 60` |
   | `onCommand`, `offCommand` | same |

   With the photo frame running, a longer `screenOffMinutes` (10 or so) makes sense: the photos are
   what's on screen while people are around but not using the mirror.

3. MMM-GlassLock still re-locks when the screen turns off: GlassFrame brings the photos up (and locks)
   when it turns the screen off, so motion wakes the screen to photos, and a tap to the keypad.

Touches count as presence too, so the screen won't turn off while someone is using it. A touch can't wake
the screen once it's off (the touch controller is powered down in standby); motion does that.

Not carried over: the cron on/off windows and the Home Assistant integration.

## How it fits with MMM-GlassLock

```
photos ──tap──▶ PIN keypad ──right PIN──▶ mirror
   ▲                │                        │
   └── idleMinutes ─┴────── idleMinutes ─────┘
   ▲
   └── screen turned off (motion wakes it to photos)
```

GlassFrame sits above GlassLock, so the keypad stays hidden until the photos are tapped away. No
changes to GlassLock's config are needed. Leave its `idleLockMinutes` at `0`; GlassFrame locks it when the
photos come back.

## Troubleshooting

**"No photos in /photos yet".** The folder is empty or not passed into the container. Check with
`docker exec mm ls /photos`. If the share is mounted on the Pi but the container sees nothing, restart
`mm` after the mount is up.

**Some photos never show.** `.heic` photos (the iPhone default) can't be shown by MagicMirror's browser;
save them as JPEG (on the iPhone: Settings → Camera → Formats → Most Compatible). Videos are skipped. The
log says how many files were skipped: `docker logs mm | grep GlassFrame`.

**The motion sensor doesn't wake the screen.** Look for `[MMM-GlassFrame] Motion sensor:` errors in
`docker logs mm`. "Device or resource busy" means another module (or a `gpiomon` you started) has the pin.
"gpiomon not found" means the container isn't using the `local/magicmirror-gpio` image.

**Photos change slowly or stutter on a Pi.** Set `performanceProfile: "pi"`. Very large photos (over
~20 megapixels) take longer to decode; resizing the folder's photos to 4K or smaller helps.

## Notifications

| Direction | Notification | Payload |
|---|---|---|
| Received | `GLASSFRAME_SHOW` | None. Shows the photos now. |
| Received | `GLASSFRAME_HIDE` | None. Hides the photos. |
| Received | `GLASSFRAME_NEXT` | None. Next photo. |
| Sent | `GLASSFRAME_STATE` | `{ frame: true \| false, reason }` |
| Sent | `GLASSFRAME_SCREEN` | `{ on: true \| false }` when the screen is turned on or off |
| Sent | `GLASSLOCK_LOCK` | Locks MMM-GlassLock when the photos come up (`lockOnFrame`). |

## Security

Only files found in `photoDir` can be loaded through the photo address; nothing else on the Pi is
reachable through it. As with all of MagicMirror, any browser that `ipWhitelist` allows can see the
photos.

## Updating

```bash
cd /opt/mm/mounts/modules/MMM-GlassFrame
git pull
docker restart mm
```

## Credits

This module was largely developed by Claude Opus

## Development

`npm test` runs the tests (Node 18 or later).
