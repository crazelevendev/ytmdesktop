# YouTube Music Desktop App — ListenBrainz fork

This is an **unofficial** fork of [YouTube Music Desktop App](https://github.com/ytmdesktop/ytmdesktop).
It adds **[ListenBrainz](https://listenbrainz.org) scrobbling**. Everything else is the official app.

The fork is not made or supported by the YTMDesktop team. Report problems with ListenBrainz to this fork, not to the official project.

- Branch: [`feat/listenbrainz-scrobbler`](https://github.com/crazelevendev/ytmdesktop/tree/feat/listenbrainz-scrobbler)
- There are no prebuilt downloads: you build the installer yourself (a few minutes, see below).

## What it does

- Shows the track as **"Playing now"** on your ListenBrainz profile when it starts.
- Submits the **listen** when you have listened to **half of the track or 4 minutes**, whichever comes first.
- Tracks shorter than **30 seconds** are never submitted.
- Only real listening time counts: **pauses and seeks do not count**. One listen per playback; a repeated track counts again.
- Sends artist, title, album (when known), duration and a link to the track on YouTube Music.
- **Offline**: listens are kept in a queue on disk and sent later (at start, after each successful send, and every 5 minutes).

Your ListenBrainz token is **encrypted** on your computer (Electron `safeStorage`, like the app's other secrets). It is sent only to `api.listenbrainz.org` and is never written to the logs.

## Build and install

### Windows

You need [Git](https://git-scm.com) and [Node.js 22 or newer](https://nodejs.org). The **standalone .zip of Node.js works**: you do not have to add it to your PATH.

1. Get the code:
   ```powershell
   git clone https://github.com/crazelevendev/ytmdesktop.git
   cd ytmdesktop
   git checkout feat/listenbrainz-scrobbler
   ```
2. Tell the scripts where `node.exe` is: open `scripts\common.ps1` and change the line
   `$DefaultNodeDir = "..."`. If Node.js is in your PATH, set it to the folder that contains `node.exe`.
3. **Double-click `build-windows.cmd`.** It installs pnpm if needed, installs the dependencies, runs the tests and builds the installer. At the end, Explorer opens on the `...Setup.exe` file.
4. Run the `Setup.exe`.

If a step fails, the window stays open with a red `ERROR` message.

### Linux (Debian / Ubuntu)

```bash
git clone https://github.com/crazelevendev/ytmdesktop.git
cd ytmdesktop
git checkout feat/listenbrainz-scrobbler
corepack enable   # or: npm install -g pnpm@12.8.1
pnpm install
pnpm make --targets @electron-forge/maker-deb
sudo apt install ./out/make/deb/x64/youtube-music-desktop-app_*_amd64.deb
```

## Set up ListenBrainz

1. Copy your **user token** from <https://listenbrainz.org/settings/>.
2. In the app: **Settings → Integrations → ListenBrainz scrobbling**. Turn it on.
3. Paste the token and click **Save and validate**. You should see `Token is valid (user: <your name>)`.
4. Play a track: it appears as "Playing now" on your profile, and as a listen after half of the track.

If listens are waiting to be sent, the settings show how many.

## Update to the latest official version

**Windows:** double-click `sync-upstream.cmd`. It:

1. gets the latest official version and merges it into this branch,
2. solves the usual `pnpm-lock.yaml` conflict automatically,
3. runs the tests,
4. asks before pushing to your fork and before building the installer.

If another file is in conflict, it stops and tells you what to do. After you fix the conflict, run it again.

**Manually (any system):**

```bash
git remote add upstream https://github.com/ytmdesktop/ytmdesktop.git   # once
git fetch upstream
git checkout development && git merge --ff-only upstream/development
git checkout feat/listenbrainz-scrobbler && git merge development
pnpm install && pnpm test
```

## Troubleshooting

The app log contains every ListenBrainz message (`ListenBrainz: ...`):

- Windows: `%APPDATA%\YouTube Music Desktop App\logs\main.log`
- Linux: `~/.config/YouTube Music Desktop App/logs/main.log`

| Message | Meaning |
|---|---|
| `Could not check the token: network error` | ListenBrainz could not be reached. Check your connection. |
| `Token is not valid` | Copy the token again from listenbrainz.org/settings. |
| `listen queued for later` | You were offline or ListenBrainz had an error. The listen is sent later. |

## For developers

- Code: `src/main/integrations/listenbrainz/` and `src/renderer/windows/settings/ListenBrainzSettings.vue`.
- Tests: `pnpm test` (vitest).
- Changes to existing files are kept to a few added lines, so merges with the official project stay simple.

## License

GPL-3.0, like the official project. See [LICENSE](LICENSE).
