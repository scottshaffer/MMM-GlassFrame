# MMM-GlassFrame

A photo-frame screen saver for [MagicMirror²](https://magicmirror.builders/). When nobody is using the
mirror, it fills the screen with photos from a folder (a NAS share works) and changes them every minute.
Tap the screen and the photos go away. With [MMM-GlassLock](https://github.com/scottshaffer/MMM-GlassLock)
installed, the tap brings up the PIN keypad. After a few minutes without a touch, the photos come back.

It takes the place of a screen-off screen saver such as MMM-PresenceScreenControl: the screen stays on
and shows photos instead.

Styled to match MMM-GlassClock, MMM-GlassTempest, MMM-GlassMonthlyCalendar and MMM-GlassLock.

![Photo frame](screenshots/frame.jpg)

The album name sits on glass that reads on bright and dark photos alike:

![Album name on a light and a dark photo](screenshots/albums-light-dark.jpg)

| Tap → PIN keypad | Portrait photo (fills the screen) |
|---|---|
| ![Tap to PIN](screenshots/tap-to-pin.jpg) | ![Portrait at night](screenshots/portrait-night.jpg) |

## Features

- Full-screen photos with a cross-fade, changing every `interval` seconds
- Each folder in the photo folder is an album, and photos are shuffled across all albums. The album's
  name is shown at the bottom centre, as large as MMM-GlassClock's time, on a liquid-glass panel
- Folders starting with `-` are skipped, so renaming `Christmas` to `-Christmas` takes it out of the
  rotation without deleting anything
- New photos are found every few minutes and shown next, so a photo dropped into an album appears
  within a few minutes
- Each photo fills the whole screen, and the mirror's cards are hidden while photos are up. Only the
  album name sits on top. (Set `fit: "contain"` or `"auto"` to show whole photos instead, on a soft
  blurred copy of themselves, and `showClock: true` for a small clock card.)
- Photos are darker at night, following the Glass modules' day/night switch
- A tap hides the photos. The tap is caught by the photo frame, so it can't press a key on the keypad
  underneath
- MMM-GlassLock is locked whenever the photos come up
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
   MMM-PresenceScreenControl or another module that turns the screen off, remove it.

4. Restart MagicMirror. On MagicMirrorOS: `docker restart mm`.

## Photo folder

MagicMirror runs in a Docker container on MagicMirrorOS, so a folder on the Pi (such as a mounted
Samba/SMB or NFS share) has to be passed into the container. Add a volume to
`/opt/mm/run/compose.override.yaml`, next to what's already there:

```yaml
services:
  magicmirror:
    volumes:
      # "<folder on the Pi>:<folder inside MagicMirror>:ro" - quote it if a path has spaces
      - "/mnt/truenas-media/My Pictures/Photo Frame:/opt/magic_mirror/photos:ro"
```

Then recreate the container and check MagicMirror can see the photos:

```bash
cd /opt/mm/run
docker compose up -d --force-recreate
docker exec mm ls /opt/magic_mirror/photos | head
```

`photoDir` in the config is the folder *inside* the container (`/opt/magic_mirror/photos` above).

If the share is mounted after Docker starts (common with network shares), MagicMirror may see an empty
folder. Mounting it with `x-systemd.automount` in `/etc/fstab`, or restarting `mm` after the mount is up,
fixes that.

## Albums

The photo folder holds one folder per album. The folder's name is the album name on screen:

```
Photo Frame/
├── Grand Canyon Trip 2024/      → "Grand Canyon Trip 2024"
│   ├── IMG_0412.jpg
│   └── Day 2/IMG_0533.jpg       → also "Grand Canyon Trip 2024"
├── Christmas at the Cabin/
│   └── ...
└── -Old Scans/                  → skipped (name starts with "-")
```

- Photos from every album are mixed together (with `order: "shuffle"`).
- Folders inside an album belong to that album. A folder starting with `-` is skipped wherever it is.
- Photos placed directly in the photo folder, outside any album, are shown without an album name.

## Configuration

```js
{
  module: "MMM-GlassFrame",            // no position needed: it covers the whole screen
  config: {
    photoDir: "/opt/magic_mirror/photos",
    interval: 60,                      // seconds per photo
    idleMinutes: 2,                    // back to photos after 2 minutes without a touch
    performanceProfile: "pi"
  }
},
```

### Options

**Photos**

| Option | Default | What it does |
|---|---|---|
| `photoDir` | `"/opt/magic_mirror/photos"` | The photo folder, as MagicMirror sees it (inside the container). |
| `interval` | `60` | Seconds each photo is shown (at least 5). |
| `order` | `"shuffle"` | `"shuffle"` (every photo from every album once, then reshuffled), `"newest"` (newest file first) or `"name"` (album by album, by file name). |
| `showNewFirst` | `true` | Photos added to the folder are shown next. |
| `rescanMinutes` | `5` | How often to look for new or removed photos. |
| `recursive` | `true` | Include folders inside an album. Album folders themselves are always read. |
| `showAlbum` | `true` | Show the album name at the bottom centre. |
| `fit` | `"cover"` | `"cover"` fills the whole screen, cropping the edges that don't fit (a portrait photo shows its middle). `"contain"` shows the whole photo on a blurred copy of itself. `"auto"` fills the screen when a photo's shape is close to the screen's and shows it whole otherwise. |
| `transitionMs` | `1500` | Cross-fade length in milliseconds. |
| `kenBurns` | `false` | A slow zoom while each photo is shown. |
| `nightDim` | `0.3` | How much darker photos are at night (0–1). Uses the Glass modules' day/night switch; without them, photos are always dimmed by this much, so set `0`. |

**Screen saver**

| Option | Default | What it does |
|---|---|---|
| `idleMinutes` | `2` | The photos come back after this many minutes without a touch, click or key press. `0` = only on a `GLASSFRAME_SHOW` notification. |
| `startInFrame` | `true` | Show the photos when the mirror starts. |
| `lockOnFrame` | `true` | Lock MMM-GlassLock whenever the photos come up, so a tap shows the keypad. |
| `wakeOnMouseMove` | `false` | Moving the mouse (not just clicking) hides the photos. |

**Clock**

| Option | Default | What it does |
|---|---|---|
| `showClock` | `false` | A small glass card with the time and date on the photos. |
| `clockCorner` | `"bottom_left"` | `"bottom_left"`, `"bottom_right"`, `"top_left"` or `"top_right"`. |
| `timeFormat` | `null` | `12` or `24`. `null` uses MagicMirror's setting. |
| `locale`, `timeZone` | `null` | e.g. `"en-US"`, `"America/Chicago"`. `null` uses MagicMirror's language and the Pi's time zone. |

`performanceProfile`: `"auto"` (default), `"pi"` or `"full"`. `"pi"` draws the clock's glass without a
live blur so cross-fades stay smooth. Set it on a Pi; `"auto"` usually detects one.

## How it fits with MMM-GlassLock

```
photos ──tap──▶ PIN keypad ──right PIN──▶ mirror
   ▲                │                        │
   └── idleMinutes ─┴────── idleMinutes ─────┘
```

GlassFrame sits above GlassLock, so the keypad stays hidden until the photos are tapped away. No
changes to GlassLock's config are needed. Leave its `idleLockMinutes` at `0`; GlassFrame locks it when the
photos come back.

## Troubleshooting

**"No photos in … yet".** The folder is empty or not passed into the container. Check with
`docker exec mm ls /opt/magic_mirror/photos` (your `photoDir`). If the share is mounted on the Pi but the container sees nothing, restart
`mm` after the mount is up.

**Some photos never show.** `.heic` photos (the iPhone default) can't be shown by MagicMirror's browser;
save them as JPEG (on the iPhone: Settings → Camera → Formats → Most Compatible). Videos are skipped. The
log says how many files were skipped: `docker logs mm | grep GlassFrame`.

**Photos change slowly or stutter on a Pi.** Set `performanceProfile: "pi"`. Very large photos (over
~20 megapixels) take longer to decode; resizing the folder's photos to 4K or smaller helps.

## Notifications

| Direction | Notification | Payload |
|---|---|---|
| Received | `GLASSFRAME_SHOW` | None. Shows the photos now. |
| Received | `GLASSFRAME_HIDE` | None. Hides the photos. |
| Received | `GLASSFRAME_NEXT` | None. Next photo. |
| Sent | `GLASSFRAME_STATE` | `{ frame: true \| false, reason }` |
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
