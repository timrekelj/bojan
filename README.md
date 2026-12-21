# bojan-discord-bot

A self-hosted Discord bot for one server, in TypeScript with a built-in SQLite
database (`node:sqlite` — no native dependencies, requires Node >= 22.5).

## Features

- **Message + reaction stats in SQLite** — every message is recorded (guild,
  channel, user, timestamp), and every reaction is recorded with both sides:
  the message author (reactions *received*) and the reactor (reactions
  *given*), plus the emoji. Tables: `messages`, `reactions`, `settings`,
  `embed_log`, `bot_state`, `activity_sessions`, `voice_sessions`,
  `user_xp`. Reactions can also be backfilled with `/backfill messages`.
- **Presence / activity tracking** — with the privileged **Presence Intent**
  enabled, the bot records what members are playing/listening to/watching
  (e.g. "Playing World of Warcraft") as sessions in the `activity_sessions`
  table: each session gets a start, end and duration. Custom statuses are
  tracked by their text (e.g. "Svoboda osvobaja"). A change in an activity's
  details/state (e.g. a LoL game mode switch) starts a new session, so
  `/activity <name>` can break time down by mode. `/stats` shows the
  member's current activity and their top activities by total time. Only
  visible while the bot is running and the member is not offline/invisible —
  Discord offers no presence history to backfill.
- **Voice channel time tracking** — with the **Guild Voice States** intent the
  bot records join/leave/channel-switch as sessions in the `voice_sessions`
  table (start, end, channel), including members already in voice when the bot
  starts (counted from startup). `/stats` shows total time in voice, "in voice
  now" and the member's top voice channels.
- **MEE6-style leveling** — every eligible (non-bot, non-webhook) message
  can earn a random 5–10 XP (60s cooldown per member), and every reaction a
  message receives also earns its author 10 XP (self-reactions excluded); the
  totals are stored permanently in the `user_xp` table. Each level needs more XP
  than the last (level 1 at 100 XP, 2 at 300, 3 at 600, …), and on a
  level-up the bot posts a Components V2 card (no ping) to the configured
  channel. On by default; the channel is picked in the **dashboard**
  (settings section) — until one is set, XP is tracked silently. Members in
  voice earn 10 XP per 10 minutes for the first hour, then +5 XP per 10
  minutes every additional 30 minutes (AFK channel excluded, and only while at
  least 2 non-bot members are in the channel).
  XP is not retroactive by itself, but admins can run the one-time
  `/backfill xp` to grant 10 XP for every already-recorded message.
- **Name-colour roles** — the roles are made by hand; in the dashboard you
  tick which ones are name colours and pick a channel. The bot then posts one
  Components V2 message per role there with a 🎨 marker reaction: reacting
  gives the member that role and removes their other name-colour roles (one
  colour per member), removing the reaction drops it. Needs **Manage Roles**,
  and the colour roles must sit below the bot's highest role.
- **Weekly stats message** — on a configurable day/hour (per guild timezone,
  weeks run Monday–Sunday) the bot posts last week's recap to a configured
  channel: total messages and reactions, top-5 messagers, top-5 channels,
  top-3 reactions given / received, and a per-day message bar chart.
- **Free games announcements** — [FreeStuff](https://freestuffbot.xyz) (API v2)
  pushes new temporarily-free games (Epic, Steam, GOG, itch.io, Ubisoft, EA,
  mobile, ...) to a signed webhook (see "FreeStuff webhook" below). For each
  new one the bot posts a Components V2 card (title, short description,
  ~~price~~ **FREE** until the end time, store, image, link button, optional
  role ping, "via FreeStuff") to a configured channel. Only new announcements
  are delivered, so there is no backlog to catch up on. The same game arriving
  twice is announced only once (matched by platform, store and normalized
  title). Filters, per guild: PC full games only by default with all stores
  enabled; DLC/loot, beta/playtest/demo keys (detected by title, e.g.
  "… Playtest Steam Key"; `includeBeta`), and mobile are opt-in, and
  individual stores can be switched off (store toggles apply to PC games).
  Announced games are tracked in `free_posted`. Settings (channel, ping role,
  stores, DLC/beta/mobile) live in the **dashboard** (settings table
  `free_settings`, "Free games" section) — there is no Discord command to
  change them. The section also shows whether the webhook is enabled and how
  many games were already announced.
- **Slash commands**
  - `/leaderboard [limit]` — all-time boards: top message senders, top
    reaction givers (with their 3 most used emoji), most reacted-to users
  - `/stats [user]` — all-time stats for a member: messages (total, share),
    reactions given/received, their most used emoji, the emojis most used on
    their messages, last message seen, currently played activity ("now
    playing"), top activities by total tracked time, total time in voice
    channels, "in voice now" and top voice channels
  - `/activity <name> [user]` — per-activity stats card (total time, session
    count, average session, per-day bar chart for the last 7 days, breakdown
    by details/status e.g. LoL game mode, recent sessions). `name` autocompletes
    from recorded activities (games, apps, custom statuses like `opencode`)
  - `/backfill messages [channel] [days]` — (admin) seed the database from
    channel history: messages **and** their reactions (it pages through the
    users who reacted to each message, so this is slower than a plain message
    backfill and rate-limited by Discord on big servers; use `days` to bound
    it). All text channels by default. Safe to re-run — messages and reactions
    are deduplicated by Discord id, so anything already counted live is not
    counted twice. Progress is posted ephemerally while it runs.
  - `/backfill xp` — (admin, one-time) grant 10 XP for every message already
    in the database, so levels reflect full history instead of only counting
    from when the bot started tracking XP. Refuses to run twice; if nothing
    is recorded yet it says so (run `/backfill messages` first). No level-up
    cards are posted for the granted XP.
  - `/lock-in user [minutes]` — (admin) time out one member: no messages,
    reactions or voice, and they are disconnected from voice if connected.
    `minutes` defaults to the dashboard's Moderation setting (30). Discord
    lifts the timeout automatically.
  - All settings (including weekly stats and free games) are configured in the
    dashboard only; there are no settings slash commands.
- **Admin dashboard** — a Hono web server (same process) with **Discord OAuth2
  login**; only server administrators (or a configured admin role) get in.
  Sessions are stored in the database (7-day lifetime), so restarting or
  redeploying the bot doesn't log you out.
  Six pages (see [Dashboard pages](#dashboard-pages)), usable on a phone.
  The Overview shows bot status (ping, uptime, DB size, errors, optional
  deployment status), leaderboards (all-time, plus a
  this-week/last-week tab switch, with 🥇🥈🥉 medals for the top 3) and recent
  embed conversions, and refreshes itself. The Settings page has the settings
  forms (stats channel, weekly day/hour/timezone, embed-conversion channels,
  leveling on/off plus its level-up channel), a separate
  "Free games" section (announcement channel, ping role, stores, DLC / beta /
  mobile, status line) and the AI assistant section. JSON API at
  `/api/stats.json` (includes `freeGames` settings).
- **URL converter (embeddo-style)** — in the channels you pick, messages
  containing a supported social link are reposted via a webhook **as the
  original user**, with the link rewritten to an embed-friendly mirror and
  the original message removed so nothing doubles up — in all cases (bare
  link or with surrounding text), **except** links inside code blocks or
  inline code (`...`), which are never converted. Like
  [embeddo](https://github.com/aikenahac/embeddo), the rewrites are:
  `x.com`/`twitter.com` → `fxtwitter.com`, `instagram.com`/`instagr.am` →
  `kkinstagram.com`, `tiktok.com` → `kktiktok.com`, `reddit.com` →
  `vxreddit.com`. Discord's own embedder then fetches the mirror, which gives
  rich embeds *with playable video* (building the embed ourselves lost the
  play button). Platforms not in the list (YouTube, Spotify, …) already get
  good native embeds and are left alone. Requires the **Message Content**
  intent and, in conversion channels, **Manage Webhooks** + **Manage
  Messages**. Skips and conversions are logged (`docker compose logs`,
  `[embeds]` lines).

## Setup

1. Create an application at <https://discord.com/developers/applications>:
   - Bot tab: add a bot, copy the token; enable the privileged intents
     **Message Content**, **Server Members**, **Guild Messages**,
     **Presences** (for activity/game tracking), plus the regular
     **Guild Message Reactions** intent (for reaction stats).
   - OAuth2 tab: add redirect URI `http://localhost:3000/auth/callback`
     (use your public `DASHBOARD_URL` in production), scopes
     `identify guilds guilds.members.read` (the dashboard requests these itself;
     `guilds.members.read` lets it read your roles so `ADMIN_ROLE_ID` works).
   - Invite the bot to your server with the `bot applications.commands` scope.
2. Copy `.env.example` to `.env` and fill it in (`DISCORD_TOKEN`, `CLIENT_ID`,
   `CLIENT_SECRET`, `GUILD_ID`, `DASHBOARD_URL`, `SESSION_SECRET`, ...).
3. Run:

   ```bash
   npm install
   npm run dev        # tsx watch, for development
   # or production:
   npm run build && npm start
   ```

4. Open the dashboard at `http://localhost:3000` and sign in with Discord.
   Pick the weekly-stats channel and the channels for embed conversion on the
   **Settings** page.

### Dashboard pages

| Page | Path | What it shows |
| --- | --- | --- |
| Overview | `/dashboard` | bot health, server totals, your own stats, leaderboards, reactions, embed conversions |
| Emojis | `/dashboard/emojis` | emoji usage, top 10 expandable, per-emoji reactor leaderboard |
| Settings | `/dashboard/settings` | weekly stats, link embeds, leveling (one form), free games, AI assistant |
| Requests | `/dashboard/requests` | chats and feature requests with token usage and estimated cost |
| Logs | `/dashboard/logs` | console output, filterable by level and tag |
| Session | `/dashboard/sessions/<id>` | full transcript of one OpenCode session (prompts, thinking, tool calls with input/output, tokens, errors); linked from each row of the Requests tables |

Overview, Requests and Logs refresh their numbers every 15 seconds while the
tab is visible (`GET /dashboard/live`), without reloading the page. During a
redeploy they show "Reconnecting…" and pick up again when the bot is back.

### Deployment status (optional, Dokploy)

If the bot is deployed with [Dokploy](https://dokploy.com), the dashboard can
show the state of the latest deployment ("Deploying · title", "Deployed 5 min
ago · title", "Deploy failed · title"). Set all three variables in `.env`;
with any of them missing the indicator is hidden:

| Variable | Value |
| --- | --- |
| `DOKPLOY_URL` | base URL of your Dokploy instance, e.g. `https://dokploy.example.com` (no `/api`) |
| `DOKPLOY_API_KEY` | an API key generated in Dokploy (Settings → Profile → API/CLI) |
| `DOKPLOY_COMPOSE_ID` | the id of the compose service (it is in the service's URL in Dokploy) |

The bot calls `GET <DOKPLOY_URL>/api/deployment.allByCompose?composeId=...`
with the `x-api-key` header (5 s timeout, cached for 10 s). `docker-compose.yml`
needs no change: the bot service reads `.env` through `env_file`.

## Run on a server (Docker)

The image is plain `node:26-alpine` — no native modules, because SQLite comes
from Node itself. Build and run:

```bash
cp .env.example .env   # fill in real values, never commit .env
docker compose up -d --build
curl http://localhost:3001/health   # {"ok":true,...}
docker compose logs -f              # watch the bot
docker compose down                 # stop
```

The SQLite database lives in the named Docker volume `bojan-data` (mounted at
`/app/data`, owned by the non-root `node` user), so it survives container
rebuilds and needs no `chown`. Run exactly one replica — SQLite is
single-writer.

After editing `.env`, use `docker compose up -d` (it recreates the container
and reloads `env_file`); `docker compose restart` keeps the old environment.

Without Docker, on any machine with Node >= 22.5:

```bash
npm ci && npm run build && npm start    # with .env in place
# keep it alive with systemd, pm2, supervisord, ...
```

### Connecting your Discord bot

1. <https://discord.com/developers/applications> → New Application → **Bot**
   tab: Add Bot, copy the token → `DISCORD_TOKEN`. Enable the privileged
   intents **Server Members**, **Guild Messages**, **Message Content** and
   **Presences** (needed to see what members are playing).
2. **OAuth2 → General**: copy Application ID → `CLIENT_ID` and Client Secret →
   `CLIENT_SECRET`. Add redirect URI `<your DASHBOARD_URL>/auth/callback`
   (e.g. `http://localhost:3000/auth/callback` locally,
   `https://dash.yourdomain.com/auth/callback` on the server — Discord requires
   HTTPS except for localhost).
3. **OAuth2 → URL Generator**: scopes `bot` + `applications.commands`, bot
   permissions: View Channels, Send Messages, Read Message History,
   **Manage Messages** (the embed converter deletes the original message),
   **Manage Webhooks** (it reposts via webhook), Embed Links, **Attach Files**
   (the weekly stats post uploads a chart image), **Create Public Threads** and
   **Send Messages in Threads** (self-building feature requests, see below), **Add Reactions** (status
   emoji on messages the assistant is working on), **Manage Roles** (name-colour pickers; the colour
   roles must sit below the bot's highest role), **Moderate Members** (`/lock-in`
   timeouts) and **Move Members** (disconnecting a locked-in member from voice).
   Open the URL and invite the bot to your server.
4. `GUILD_ID`: enable Discord Developer Mode, right-click your server →
   Copy Server ID.
5. `SESSION_SECRET`: `openssl rand -hex 32`.
6. On the server set `DASHBOARD_URL` to the public URL and put a reverse proxy
   with TLS in front of port 3000, e.g. Caddy:

   ```
   dash.yourdomain.com {
       reverse_proxy localhost:3000
   }
   ```

   The bot needs no inbound ports — only outbound HTTPS to Discord. Port 3000
   is just the dashboard.

## AI assistant (chat and feature requests)

Any member can @mention the bot. It opens a thread (or, if the mention is already inside a thread, answers once there)
and a headless [OpenCode](https://opencode.ai) `chat` agent answers, with web search. The agent only sees the mention
and the message it replies to at first; afterwards every message in the thread is forwarded to it and it decides
whether to reply. It can read the bot's own code to answer questions about it.

An admin starts a change to the bot with the `/build request:<text>` slash command (when building is enabled). Inside
a thread the request can refer to the discussion (`/build request: do what we discussed`); in a text channel the bot opens
a new thread for it. The bot asks a planning agent to plan it, relays questions and replies, and, once the plan is
approved, lets a build agent implement it, push a `bot/<job>` branch and open a PR. The bot then owns the PR: it waits for the CI check `build`,
squash-merges the PR through the GitHub API once that check passed, and Dokploy redeploys from `main`. When the job is finished the thread returns to chat.
The chat agent never starts a build itself; it tells members that an admin can request changes with `/build`.

Requests are planned in parallel (one request per thread at a time). Approved requests build up to **Parallel builds**
at once (dashboard, 1–5, default 1; more than 1 risks PR conflicts); the rest wait in a FIFO queue and the thread
shows "queued, #N in line". If the bot or agent container restarts mid-run (Dokploy redeploys both on every merge),
the interrupted agent session is resumed (up to 2 times) instead of failing. If an open PR gets a merge conflict
with `main`, the build agent gets one automatic attempt to merge `main` into the branch (no force push); if that
fails, the thread is asked to merge manually. If CI fails, the agent likewise gets one automatic attempt to fix it. If the agent
opened a PR but then failed or reported nothing, the bot finds the PR by its branch and tracks it anyway.

```
Discord thread <-> bot --HTTP (Basic auth)--> opencode container (feature-plan / feature-build agents)
                                                  |  git worktree of this repo, gh CLI
                                                  v
                                       PR -> CI (.github/workflows/ci.yml) -> bot merges -> Dokploy redeploy
```

The agents are defined in `.opencode/agents/` (`chat` can only search/fetch the web and read files, `feature-plan` is
read-only, `feature-build` can edit and run shell, all hidden from the normal agent list). Web search uses the
`tinyfish` provider (no key) by default; set `WEBSEARCH_PROVIDER` (`tavily` / `exa`) and the matching key to change it. The agent container is the `opencode` service in
`docker-compose.yml`, built from `docker/opencode/`. It publishes no ports; the bot reaches it at
`http://opencode:4096` on the compose network.

Enable chat and feature requests separately, pick the models (defaults are the free OpenCode Zen models: chat `opencode/mimo-v2.6-flash-free`, build and plan `opencode/deepseek-v4.1-flash-free`; no API key needed)
and check agent-server status and OpenCode Go plan usage in the dashboard's **AI assistant** section. The
**Chat steps** / **Plan steps** / **Build steps** fields there cap how many agent iterations (tool calls and model
turns) one chat turn, plan turn or build turn may use (defaults 60 / 120 / 300, up to 1000; 0 = unlimited). The bot
writes the saved values into the agents' `steps:` frontmatter in the agent container (`chat` checkout and each job's
worktree, marked `assume-unchanged` so they are never committed), so a change applies to new chats and new requests. The
**Chats & requests** page (`/dashboard/requests`) lists chat threads and every feature request
with tokens and an estimated cost; OpenCode reports no cost for Go models, so it is computed from Go's published list
prices (`https://opencode.ai/inference/go/v1/models`), not what a Go subscription actually charges.

Setup:

1. Add these variables to `.env` (Dokploy: the Environment tab); see `.env.example`. Compose passes only these to the
   agent container.
   - `OPENCODE_API_KEY` (optional): an [OpenCode Go](https://opencode.ai/docs/console/go/) API key, only needed if you set an `opencode-go/*` model in the dashboard. The default free models need no key. The Go usage limit gate applies only to `opencode-go/*` models.
   - `OPENCODE_PASSWORD`: a long random shared secret (`openssl rand -hex 32`), shared by the bot and the agent.
     Clients use HTTP Basic auth with user `opencode`. If empty, the agent container idles and self-building is off.
   - `GH_TOKEN`: a fine-grained personal access token limited to this repository, with Contents: Read and write
     and Pull requests: Read and write, plus Checks: Read and Actions: Read. The agent container uses it to push and open
     PRs, and the bot uses it to find PRs, read the `build` check and merge. Without it the bot only tracks PRs.
   - `REPO_URL`, `GIT_EMAIL`: optional overrides.
2. In the GitHub repo settings: "Allow auto-merge" is not needed. Optionally add a branch protection rule (or ruleset)
   for `main` that requires the `build` status check from the CI workflow. The bot merges only after the `build` check
   passed on the PR's head commit, even if the token owner could bypass the rule.
3. Dokploy: put the values in the compose app's Environment tab (it writes `.env` next to the compose file);
   no domain or port is needed for the `opencode` service. Pushes to `main` redeploy both services; the `opencode-workspace`
   and `opencode-state` volumes keep the clone and session history across redeploys.
4. CI (`.github/workflows/ci.yml`, on pull requests to and pushes to `main`) runs three kinds of jobs: `test (node 22)` and
   `test (node 26)` (`npm ci`, `npm run build`, `npm test`, no output filtering), and `docker` (builds the root `Dockerfile`
   without pushing). A final job named `build` aggregates them: it always runs and fails unless every one of them succeeded.
   `build` is the required status check in the ruleset and the check the bot waits for before merging, so keep that name.

Security: only server administrators can start a feature request (enforced by the bot). The agent container never
receives bot secrets (compose passes it only its own five variables, not the whole `.env`; the bot does see
`GH_TOKEN` and `OPENCODE_API_KEY` through `.env`), has no published port, requires the shared password, and its token can
only touch this repository. The build agent is denied reading `.env*`, pushing to `main`, force-pushing and editing
`.github/workflows` or `.opencode/`; branch protection is still worth keeping enabled.

## Tests

```bash
npm test
```

runs the offline suite in `test/` (Node's built-in `node:test` through `tsx`): database layer, timezone/week
math, URL detection, free-games normalizers/filters, dashboard views and routes, the builder helpers and the
monthly recap, all with inline fixtures and temp databases. It needs no Discord token and no `.env` (dummy
environment variables are set in `test/setup.ts`), and it never calls Discord, GitHub or OpenCode.
`npm run smoke` is kept as an alias. Run a single file with `node --import tsx --test test/levels.test.ts`.

## Layout

```
src/
  index.ts            entry point: db + bot + web + scheduler
  config.ts           env parsing
  db.ts               node:sqlite schema + typed queries
  stats.ts            timezone-aware week math + formatting
  bot.ts              discord.js client, events, slash commands
  scheduler.ts        weekly stats poster
  embeds/providers.ts oEmbed/OpenGraph metadata per platform
  embeds/converter.ts webhook repost + delete original (embeddo-style)
  freegames/types.ts    FreeGame / FreeSettings types, store labels
  freegames/filters.ts  beta detection + per-guild filters
  freegames/cards.ts    Components V2 announcement card
  freegames/actions.ts  shared per-guild announce, title dedupe
  freegames/freestuff.ts FreeStuff webhook signature check + product normalizer
  freegames/form.ts     dashboard form parser
  web/server.ts       Hono dashboard, Discord OAuth2, DB-persisted signed-cookie sessions
  web/views.ts        HTML templates, CSS, live-refresh script, favicon
  web/assets/         static files served under /assets (copied to dist/ by `npm run build`)
  builder/transcript.ts OpenCode session transcript view model for the dashboard
  dokploy.ts          optional Dokploy deployment status for the dashboard
```

Tests live in `test/` (`*.test.ts` per area, `helpers.ts`, `setup.ts`), typechecked by `tsconfig.test.json`.

## Notes

- Single-process design: SQLite via `node:sqlite` is synchronous and fast
  enough for one server; if you ever shard the bot across processes, switch
  `db.ts` to Postgres (the query layer is small and isolated).
- The dashboard binds `0.0.0.0` on `DASHBOARD_PORT`; put it behind a reverse
  proxy with HTTPS if you expose it publicly, and set `DASHBOARD_URL` to the
  public https URL (it is used for the OAuth redirect).

## Credits

The dashboard background (`src/web/assets/clouds.png`) is a 1-bit dithered
rendering of the photo
["Cumulus congestus clouds (27075262952)"](https://commons.wikimedia.org/wiki/File:Cumulus_congestus_clouds_(27075262952).jpg)
by HO JJ (Taipei, Taiwan), published on Wikimedia Commons under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain
dedication). Only the processed image is in this repository.

## FreeStuff webhook (optional)

FreeStuff's free tier has no pull access, so it is webhook-only. To enable it:

1. In the FreeStuff dashboard, create a webhook pointing at
   `DASHBOARD_URL/webhooks/freestuff` (it must be reachable from the internet)
   and copy its public key.
2. Set `FREESTUFF_PUBLIC_KEY` (base64) in `.env` and restart. Unset = the route
   returns 404 and the feature is off.

The route verifies the Ed25519 signature (Standard Webhooks style), rejects
stale timestamps and replayed `Webhook-Id`s, requires compatibility date
`2026-11-15` (otherwise 409 so FreeStuff resends in that format), and answers
204 immediately; announcements are sent afterwards through the same filters as
the other sources. Timed free-weekends, subscription catalogs (Prime, Game
Pass, PlayStation), assets and flagged products are ignored.
