# Aegis Arena

A multiplayer 3D arena shooter that runs in the browser. Pick a callsign, jump into a free-for-all match on **Skyforge** (a sci-fi arena floating above a ringed planet), and fight 2 to 8 players with an automatic carbine and a charged energy cannon. Shields soak up damage and recharge if you stay out of fire, so how you take fights matters as much as your aim.

No install is needed for players. Anyone who opens the link in a desktop browser can join.

![Mid-fight on Skyforge: an opponent behind a recharging shield, a hitmarker on the crosshair, and the full HUD](docs/screenshots/combat.jpg)

## Screenshots

| | |
|---|---|
| ![Landing screen with Quick Play, Create Room and Join by code](docs/screenshots/landing.jpg) | ![Kill feed and a DOUBLE STRIKE medal after two quick eliminations](docs/screenshots/killfeed.jpg) |
| **Landing screen.** Quick Play, create a private room, or join one by code. | **Kill feed and medals.** Chain eliminations for DOUBLE STRIKE, TRIPLE STRIKE and more. |
| ![Eliminated screen with the killer's name and respawn timer](docs/screenshots/death.jpg) | ![Scoreboard overlay with kills, deaths and ping](docs/screenshots/scoreboard.jpg) |
| **Death cam.** Shows who got you, with a short respawn countdown. | **Scoreboard.** Hold Tab to see kills, deaths and ping. |
| ![Victory results screen at the end of a match](docs/screenshots/results.jpg) | |
| **Results.** When the match ends, a new one starts automatically. | |

## Features

- **Real-time online multiplayer** for 2 to 8 players per room, with Quick Play matchmaking or private rooms joined by a 5-character code or an invite link.
- **Server-authoritative:** the server runs movement, shooting, hit detection, damage, scores and respawns. Clients only send their inputs, so a modified client can't fake hits or damage.
- **Smooth netcode:** client-side prediction, server reconciliation, interpolation of other players, and lag-compensated hit detection.
- **Two weapons:** the VK-9 Pulse Carbine (automatic) and the Lancer Arc Cannon (heavy, strong against shields).
- **Shields and health:** a recharging energy shield on top of health, with sound and visual feedback when it breaks or recharges.
- **Full HUD:** shield and health bars, ammo, crosshair that turns red on a target, hitmarkers, damage direction indicators, kill feed, medals, match timer, scoreboard and results screen.
- **Reconnects:** if your connection drops, the game reconnects you to the same match and keeps your score.
- **Settings:** mouse sensitivity, field of view, volume and invert-Y, saved in your browser.
- **No asset files:** every model, texture and sound is generated in code, so the whole game loads in about a second.
- All names, characters, weapons, the map and the sounds are original.

## Controls

| Action | Key |
|---|---|
| Move | `W` `A` `S` `D` |
| Aim | Mouse (click the game to lock the pointer) |
| Fire | Left click |
| Jump | `Space` |
| Sprint | `Shift` (forward only; firing stops the sprint) |
| Reload | `R` |
| Switch weapon | `1` / `2` / `Q` / mouse wheel |
| Scoreboard | Hold `Tab` |
| Pause, settings, invite link, leave | `Esc` |

## Game rules

- **Vitals:** 70 shield and 100 health. Shields start recharging after 4 seconds without taking damage. Health starts regenerating after 6 seconds.
- **VK-9 Pulse Carbine:** automatic, about 660 rounds per minute, 36-round magazine. Headshots do 1.5x damage.
- **Lancer Arc Cannon:** semi-automatic, 6 charges, heavy damage. It does 1.6x damage to shields and 2x on headshots. A body shot plus a headshot kills a player with full shields.
- **Respawning:** 3 seconds after you die, you respawn at the spawn point farthest from enemies. You get 1.5 seconds of spawn protection, which ends early if you fire.
- **Winning:** first to 15 eliminations, or the highest score after 8 minutes. A results screen shows for 12 seconds, then a new match starts.

---

## Running it yourself

### What you need

- [Node.js](https://nodejs.org) 20 or newer (npm comes with it)
- Git

### 1. Get the code and install

```bash
git clone https://github.com/kenshinman/aegis-arena.git
```

```bash
cd aegis-arena
```

```bash
npm install
```

### 2. Play locally

Build the game once, then start the server:

```bash
npm run build
```

```bash
npm start
```

Open http://localhost:8080 and click **Quick Play**. To try multiplayer on your own, open a second browser window (a private or incognito window works well), click **Create Room** in one, and join with the code in the other.

### 3. Development mode (hot reload)

If you want to change the code:

```bash
npm run dev
```

This starts the game server on port 8080 and the Vite dev server on port 5173, with hot reload. Open http://localhost:5173. Vite forwards game traffic (`/ws`) to the game server for you.

### 4. Play with friends on the same Wi-Fi

Run `npm run build` and `npm start`, find your computer's local IP address (for example `192.168.1.20`), and have friends open `http://192.168.1.20:8080`. If they can't connect, allow Node through your firewall.

---

## Playing online from your own computer with ngrok

[ngrok](https://ngrok.com) gives your local server a public HTTPS address, so friends anywhere can join without you renting a server. Everything, including the WebSocket game traffic, goes through the one tunnel.

1. **Install ngrok and connect your account** (one time). Create a free account at ngrok.com, copy your authtoken from the dashboard, then run:

   ```bash
   brew install ngrok
   ```

   ```bash
   ngrok config add-authtoken <YOUR_AUTHTOKEN>
   ```

   On Windows or Linux, see the [ngrok download page](https://ngrok.com/download). Never commit your authtoken. ngrok keeps it in its own config file, outside this repo.

2. **Start the game** in one terminal:

   ```bash
   npm run build && npm start
   ```

3. **Open the tunnel** in a second terminal:

   ```bash
   ngrok http 8080
   ```

   ngrok prints a "Forwarding" line like `https://something-random.ngrok-free.app`. That is your public address.

4. **Share the link.** Send friends the `https://...ngrok-free.app` address. To bring them straight into your room, click **Create Room**, press `Esc`, and use **Copy invite link**. That gives a link like `https://something-random.ngrok-free.app/?room=AB12C`.

Notes:

- On the free plan, visitors first see an ngrok warning page. They click **Visit Site** once and the game loads normally.
- The free address changes every time you restart ngrok. If you want a fixed address, claim the free static domain in the ngrok dashboard and run `ngrok http --url=<your-domain>.ngrok-free.app 8080`.
- The game only works while your computer, `npm start` and ngrok are all running.
- The page detects HTTPS and switches to secure WebSockets (`wss://`) automatically, so no settings need changing.
- Players far from you will feel the extra delay. The game's lag compensation helps, but a host close to everyone plays best.

---

## Hosting it online (always on)

The game server has to be a **long-running Node process**, because it keeps WebSocket connections and live matches in memory. Serverless platforms (Vercel functions, Netlify functions, Cloudflare Workers) won't work for the server. Run **a single instance**.

### Option A: one service for everything (recommended)

The Node server serves both the web page and the game connection from the same address. Any host that runs a Node web service works, for example Render, Railway, Fly.io, or a VPS.

| Setting | Value |
|---|---|
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Health check path | `/healthz` |
| Port | Read from `PORT` (most hosts set it for you) |

The host provides HTTPS, and the game then uses `wss://` automatically. Share `https://your-app.example.com`, or a room link like `https://your-app.example.com/?room=AB12C`.

**Render / Railway:** create a new Web Service from this GitHub repo and enter the build and start commands above.

**Fly.io:**

```bash
fly launch --no-deploy
```

In the generated `fly.toml`, set `internal_port = 8080` and `auto_stop_machines = false`, so the server doesn't shut down in the middle of a match. Then:

```bash
fly deploy
```

**Docker** (any VPS or container host):

```bash
docker build -t aegis-arena .
```

```bash
docker run -p 8080:8080 aegis-arena
```

On a VPS, put a reverse proxy that handles HTTPS in front of it. With [Caddy](https://caddyserver.com), this Caddyfile is enough (Caddy gets the certificate and passes WebSockets through):

```
game.example.com {
    reverse_proxy localhost:8080
}
```

### Option B: static website + separate game server

Use this if you want the page on a static host (Netlify, Vercel, Cloudflare Pages, GitHub Pages) and the game server somewhere else.

1. Deploy the server as in Option A and set `ALLOWED_ORIGINS=https://your-frontend.example.com`.
2. Build the page with the game server's address baked in:

   ```bash
   VITE_SERVER_URL=wss://your-game-server.example.com npm run build:client
   ```

3. Upload the contents of `dist/client/` to the static host.

---

## Configuration

Copy `.env.example` to `.env` and change what you need. The server reads `.env` on startup, and real environment variables take priority. `.env` is ignored by git, so it never gets committed.

| Variable | Used by | Default | What it does |
|---|---|---|---|
| `PORT` | server | `8080` | Port for the web page and game connection |
| `HOST` | server | `0.0.0.0` | Network address to listen on |
| `ALLOWED_ORIGINS` | server | empty (any) | Comma-separated list of websites allowed to connect. Set it if the page is hosted on a different domain. |
| `MAX_ROOMS` | server | `200` | Maximum number of rooms at once |
| `SCORE_LIMIT` | server | `15` | Eliminations needed to win |
| `TIME_LIMIT` | server | `480` | Match length in seconds |
| `STATIC_DIR` | server | `dist/client` | Folder of the built web page to serve |
| `VITE_SERVER_URL` | page build | empty | Only for Option B: the game server address, for example `wss://game.example.com`. When empty, the page connects back to the address it was loaded from. |

There are no hard-coded server addresses, and no secrets or API keys are needed to run the game.

## Tests

```bash
npm test
```

```bash
npm run typecheck
```

There are 41 automated tests:

- **combat:** damage, shields and regen.
- **room:** movement, shooting, lag compensation, match flow, rate limits and anti-speed-hack checks.
- **end-to-end:** a real server with real WebSocket clients, covering joining, full rooms, bad codes, reconnects and bad messages.

## How it works

**Tech stack:** TypeScript everywhere. The client uses Three.js for 3D and is built with Vite. The server uses Node.js and the `ws` WebSocket library. Movement physics, the map and the weapon logic live in `shared/`, and both the client and the server run that same code.

The netcode:

1. **Input only.** 60 times a second, the client sends what the player is pressing and where they're aiming. It never sends positions, hits or damage.
2. **Prediction.** The client moves your character right away using the shared physics code, so controls feel instant.
3. **Server simulation.** The server runs every player's inputs at 30 updates per second and sends everyone a snapshot of the game. It limits each player to real-time speed, so sending extra inputs can't make anyone move faster.
4. **Reconciliation.** When a snapshot arrives, the client corrects your position to the server's version and replays any inputs the server hasn't processed yet. Small corrections are smoothed out so they aren't noticeable.
5. **Interpolation.** Other players are drawn 100 ms in the past, blending between snapshots, so they move smoothly.
6. **Lag compensation.** When you fire, the server rewinds other players to where they were on your screen (up to 250 ms back) and checks the shot against their body and head hitboxes.
7. **Validation.** Every message is checked. Oversized, malformed or too-frequent messages are dropped, and abusive connections are closed.
8. **Reconnects.** If your connection drops, your spot and score are kept for 30 seconds while the game reconnects you automatically.
9. **Rooms.** A match keeps running when its creator leaves. Empty rooms are cleaned up after 60 seconds.

## Project layout

```
shared/    map, movement physics, raycasts, weapon logic, message types (used by client and server)
server/    app.ts (web + WebSocket server), rooms.ts (matchmaking), room.ts (match simulation),
           combat.ts (damage, regen, spawns), validate.ts (message checks, rate limits)
client/    index.html and src/: main.ts (screens), game.ts (prediction, interpolation, camera),
           world.ts (arena and lighting), avatar.ts, viewmodel.ts, effects.ts, audio.ts,
           hud.ts, input.ts, net.ts, settings.ts
tests/     combat, room and end-to-end tests
docs/      screenshots
```

## Known limitations

- Desktop only. Phones and tablets show a message saying a keyboard and mouse are needed.
- Matches live in memory, so restarting the server ends them. Players see a message and can rejoin.
- One arena and one mode (free-for-all). There are no teams, grenades, melee or vehicles yet.
- It has been tested locally and through an ngrok tunnel. It hasn't yet been played by many people on distant networks, so the lag compensation may need tuning for high-ping players.
