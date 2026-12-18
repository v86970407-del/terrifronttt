# TerriFront

Browser-based real-time strategy game (closed beta).

| Folder | What it is | Needed for beta? |
| --- | --- | --- |
| `client-master/` | The game (TypeScript + WebGL, built with webpack into a static site) | **Yes** |
| `server-master/` | Multiplayer game server (Bun) | No, multiplayer is dormant |
| `api-master/` | Account/map API (Bun + MySQL) | No |
| `protocol-master/`, `MapCodec-master/` | Shared libraries. Copies live inside the client and server `src/` folders | Reference only |

## Current beta state

- Singleplayer is playable.
- Multiplayer is **hidden**: the main menu has no "Play!" button. The lobby code is still in the project (`client-master/src/ui/element/MultiplayerLobby.ts`).
- A Minecraft-style **game feed** (bottom left) announces attacks, conquests and more. It only shows events that involve you and can be switched off in Settings.
- A pixel-style **Settings** window (gear in the bottom right, also in the main menu) has Graphics, Audio, Interface and Controls tabs, a Leave game button, and a short "How do I play?" guide.
- The home page shows the game version (bottom left, set in `client-master/src/util/GameVersion.ts`). **Settings > Interface > Home screen** switches the home page between *UI Small* and *UI Large*; the in-game UI is not affected.
- The settings window frame takes its colors from the active theme and its light/dark mode.
- Maps: Europe, World, White Sea and **Veldara**. Veldara is converted from a relief image and keeps its elevation and sea depth as separate tile types (see `client-master/scripts/terrain-image-to-raw.py` and `npm run encode-raw-map`).
- The **Servers** tab still works: add, edit, delete, refresh, direct connect, and join a server by address. No server is built in, the list starts empty.

## Run locally

```bash
cd client-master
npm ci
npm run dev          # dev server on http://localhost:8080
# or, production build:
npm run build-prod
npm start            # serves ./out on http://localhost:8080
```

Requires Node.js 20+.

## Deploy on Railway

The repository root has a `Dockerfile` and `railway.json`, so no extra settings are needed.

1. Push this repository to GitHub.
2. Railway: **New Project → Deploy from GitHub repo** → pick the repo. Leave *Root Directory* empty (the Dockerfile is at the root).
3. Railway builds the image (`npm ci` + `npm run build-prod`) and starts `node server.js`, which listens on Railway's `$PORT`. The health check is `/healthz`.
4. **Settings → Networking → Generate Domain** to get the public URL.

No environment variables are required. Optional build variables:

| Variable | Effect |
| --- | --- |
| `GAME_SERVER` | Default address stored in the "Server Address" setting. Empty by default |
| `CLIENT_HASH` | Overrides the version string embedded in the build. Defaults to Railway's commit SHA |

Local Docker test: `docker build -t terrifront . && docker run -p 8080:8080 terrifront`

## Country flags

By default flags are loaded from PixelFlags (https://r74n.com/pixelflags/) and the flag list is cached in the browser for a week.
To ship the flags with the game instead (no third-party requests, works offline), run once and commit the result:

```bash
cd client-master
npm run flags:download
```

See `client-master/resources/flags/README.md`. Please keep the PixelFlags credit and check their terms before redistributing the images.

## Notes

- Default map data is cached in `client-master/resources/map-cache/` and committed, so builds work offline. Without the cache the build would try to download the maps from `warfront.io`.
- `npm run lint` reports existing code-style errors. CI shows them but does not fail on them.
- Community: https://discord.gg/upAywr74ff
