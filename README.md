# Aegis Arena

A browser-based 3D multiplayer arena shooter. Open the page, enter a callsign, and drop into a free-for-all match on **Skyforge**, a floating sci-fi arena. Matches hold 2–8 players.

- **Client:** TypeScript + Three.js + Vite. All geometry, textures and sounds are generated procedurally, so there are no external assets or downloads.
- **Server:** Node.js + `ws`. The server is authoritative for movement, firing, hit detection, damage, score and respawns.
- **Physics:** a custom deterministic character controller (boxes and ramps). It is shared between client prediction and the server, so both run the exact same code.

All branding, characters, weapons, the map and the sounds are original.

## Gameplay

| | |
|---|---|
| Move / aim | `W A S D` + mouse (pointer lock) |
| Fire | Left click |
| Jump / sprint | `Space` / `Shift` (sprinting only works moving forward and stops when you fire) |
| Reload | `R` |
| Switch weapon | `1` / `2` / `Q` / mouse wheel |
| Scoreboard | hold `Tab` |
| Pause, settings, leave | `Esc` |

- **Vitals:** 70 shield and 100 health. Shields recharge after 4 s without taking damage. Health starts regenerating after 6 s.
- **VK-9 Pulse Carbine:** automatic, 600 RPM, 36-round magazine. Headshots deal ×1.5 damage.
- **Lancer Arc Cannon:** semi-automatic, 6 charges, heavy damage. It does ×1.6 damage to shields and ×2 on headshots. One body shot plus one headshot kills a fully shielded player.
- **Spawns:** you respawn automatically after 3 s at the spawn point farthest from enemies, with 1.5 s of spawn protection. Firing ends the protection early.
- **Free-for-all rules:** first to 15 eliminations or 8 minutes. A results screen follows, and the next match starts automatically 12 s later.
- **Room types:** Quick Play (public matchmaking), or Create Room for a private room with a 5-character code and a `?room=CODE` invite link.

## Requirements

Node.js 20 or newer, and npm.

## Install & run locally

```bash
npm install
```

Development mode runs the game server on :8080 and the Vite dev server with hot reload on :5173. Vite proxies `/ws` to the game server.

```bash
npm run dev
```

Open http://localhost:5173. To play against yourself, open a second browser window (or a private window) and join the same room code.

Production build: this builds the client into `dist/client` and bundles the server into `dist/server.js`.

```bash
npm run build
```

```bash
npm start
```

`npm start` serves both the game and the WebSocket endpoint at http://localhost:8080 (or `$PORT`).

### Tests & type checks

```bash
npm test
```

```bash
npm run typecheck
```

### Play on your LAN

Run `npm run build && npm start`. Friends on the same network can then open `http://<your-computer's-LAN-IP>:8080`.

## Configuration

Copy `.env.example` to `.env`. The server reads it on startup, and real environment variables take precedence.

| Variable | Where | Default | Purpose |
|---|---|---|---|
| `PORT` | server | `8080` | HTTP + WebSocket port (most hosts set this for you) |
| `HOST` | server | `0.0.0.0` | Bind address |
| `ALLOWED_ORIGINS` | server | *(empty = any)* | Comma-separated browser origins allowed to open WebSockets. Set this when the frontend is hosted on a different domain. |
| `MAX_ROOMS` | server | `200` | Room cap |
| `SCORE_LIMIT` / `TIME_LIMIT` | server | `15` / `480` | Match rules (kills / seconds) |
| `STATIC_DIR` | server | `dist/client` | Built client to serve |
| `VITE_SERVER_URL` | client build | *(empty)* | Only for split hosting: the game server's public origin, e.g. `wss://aegis-api.example.com`. If empty, the client connects to `wss://<same host>/ws` (or `ws://` on plain http). |

No URL is hard-coded. The client derives `ws://` vs `wss://` from the page protocol, so HTTPS deployments use WSS automatically.

## Deploying so friends can join online

The game server must be a **persistent Node process**: it holds WebSockets and in-memory rooms. Serverless or edge functions won't work. Run **one instance**, because rooms live in memory. Scaling horizontally would need sticky routing by room.

### Option A: one service hosts everything (recommended)

The Node server serves the built client and the WebSocket endpoint from the same origin. Any host that runs a long-lived Node web service works: Render, Railway, Fly.io, a VPS, or Docker.

- **Build command:** `npm ci && npm run build`
- **Start command:** `npm start`
- **Health check path:** `/healthz`

The host provides HTTPS, and the client then uses `wss://` automatically. Share `https://your-app.example.com`, or a room link like `https://your-app.example.com/?room=AB12C`.

**Docker** (works on any VPS or container host):

```bash
docker build -t aegis-arena .
```

```bash
docker run -p 8080:8080 aegis-arena
```

For a VPS, put a TLS-terminating reverse proxy (Caddy, nginx) in front of the container. WebSocket upgrades on `/ws` must be passed through. With Caddy, `reverse_proxy localhost:8080` is enough.

**Fly.io** example: in `fly.toml`, set `internal_port = 8080`, and set `auto_stop_machines = false` so the server isn't stopped mid-match.

```bash
fly launch --no-deploy
```

```bash
fly deploy
```

### Option B: static frontend + separate game server

1. Deploy the server as in Option A, and set `ALLOWED_ORIGINS=https://your-frontend.example.com`.
2. Build the client with the server URL baked in:

   ```bash
   VITE_SERVER_URL=wss://your-game-server.example.com npm run build:client
   ```

3. Upload `dist/client/` to any static host (Netlify, Vercel, Cloudflare Pages, S3 or similar). The app is a single page, so any route can fall back to `index.html`.

## How the netcode works

1. The client samples input at a fixed **60 Hz** step. Each input is `[seq, buttons, yaw, pitch, weapon slot, view time]`. The client sends inputs only, never positions, hits or damage.
2. The client predicts its own movement and weapon state with the shared `stepPlayer` / `stepWeapon` code.
3. The server processes each player's input queue in a **30 Hz** tick. Processing is rate-limited to real time (with a small burst allowance), so flooding inputs can't speed a player up. The server then broadcasts snapshots that include the last acknowledged `seq`.
4. **Reconciliation:** when a snapshot arrives, the client resets to the server's state and replays any inputs the server hasn't acknowledged yet. Small corrections are smoothed visually.
5. **Interpolation:** remote players are rendered 100 ms in the past, between buffered snapshots, using a clock synced to the server by ping.
6. **Hit detection and lag compensation:** the server raycasts against the world and against player hitboxes (a body box plus a head sphere). It rewinds the other players to the time the shooter was viewing, capped at 250 ms. Damage, kills, scores and respawns are decided entirely on the server.
7. **Validation:** every message is schema-checked, angles are clamped, unknown message types are dropped, the payload limit is 16 KB, there's a per-connection token-bucket rate limit and a per-IP connection cap, and abusive sockets are disconnected.
8. **Disconnects:** a dropped player's slot, score and position are kept for 30 s. The client automatically retries with a session token (6 attempts with backoff) and resumes in place.
9. **Rooms:** rooms keep running when their creator leaves. An empty room is deleted after 60 s, so the room code survives short gaps.

## Project layout

```
shared/    constants, map data, physics + raycasts, weapon state machine, protocol types
server/    app.ts (HTTP + WS gateway), rooms.ts (matchmaking), room.ts (simulation & match),
           combat.ts (damage / regen / spawns), validate.ts (parsing, names, rate limiting)
client/    index.html + src/: main.ts (screens & flow), game.ts (prediction, interpolation,
           events, camera), world.ts (scene, arena, bloom), avatar.ts, viewmodel.ts,
           effects.ts, audio.ts (WebAudio synth), hud.ts, input.ts, net.ts, settings.ts
tests/     combat.test.ts, room.test.ts, e2e.test.ts (real server + WebSocket clients)
```

## Known limitations

- There's no touch control scheme. Phones get a message explaining that desktop controls are needed.
- Rooms are in memory: restarting the server ends all matches. Clients see "session expired" and can rejoin.
- Collision uses simple boxes and ramps, which is enough for this arena. There are no grenades, melee, vehicles or teams yet.
- I've only tested on localhost. Real internet latency (≥100 ms) hasn't been tested, so lag-compensation tuning may need adjusting on a real deployment.
