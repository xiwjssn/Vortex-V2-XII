# VORTEX BOT

A Node.js Messenger bot with a protected Express dashboard, command modules, AppState validation, structured logs, and deployment support for Railway and Wispbyte.

> **Important:** Messenger automation depends on Meta/Messenger behavior and the installed `fca-nx` API. This project does not bypass platform restrictions. Real login has not been verified without a valid user-provided AppState and an available network connection.

## Requirements
- Node.js 22.x (use the Node.js 22 runtime image on Wispbyte)
- npm 10+
- A valid AppState supplied by the account owner

## Local setup
1. Run `npm install`.
2. Set `OWNER_ID` (or comma-separated `OWNER_IDS`) to the initial numeric Messenger Owner ID(s), up to 3, and optionally set `ADMIN_IDS` to comma-separated regular Admin IDs, up to 20. The dashboard Admins section lets the Owner add/remove IDs and saves them in `data/settings.json`. Never commit `.env` or AppState.
3. Set a strong `DASHBOARD_PASSWORD` before exposing the Dashboard publicly. You may set `ADMIN_DASHBOARD_PASSWORD` for a separate read-only admin login. A random `SESSION_SECRET` is generated and saved automatically when omitted.
4. Run `npm start`.
5. Open `http://localhost:3000/login` and submit AppState in the protected Dashboard section. It is saved in `data/appstate.json`; do not commit this file or share its contents.

## Optional environment variables
| Variable | Purpose |
|---|---|
| `DASHBOARD_PASSWORD` | Dashboard owner password. If unset, a strong random password is generated once, saved to `data/dashboard-password`, and printed in the console at first start |
| `SESSION_SECRET` | Optional session-signing secret; generated and stored locally when omitted |
| `APPSTATE_JSON` | Optional AppState JSON array; the Dashboard is recommended |
| `OWNER_ID` | Initial numeric Messenger Owner ID; overridden by saved Owner list when present |
| `OWNER_IDS` | Optional comma-separated initial Owner IDs (maximum 3) |
| `ADMIN_IDS` | Comma-separated numeric Messenger IDs for ordinary admins |
| `ADMIN_DASHBOARD_PASSWORD` | Optional separate password for read-only dashboard admin access; `DASHBOARD_PASSWORD` is the owner login |
| `BOT_NAME` | Display name; defaults to VORTEX |
| `PREFIX` | Command prefix; defaults to `*` |
| `SERVER_PORT` / `PORT` | Web port; `SERVER_PORT` takes priority. On Wispbyte, set `PORT` to the port shown in Console if the panel does not provide `SERVER_PORT` |
| `NODE_ENV` | Set to `production` on Wispbyte; secure cookies are enabled by default in production |
| `COOKIE_SECURE` | Set `false` for Wispbyte's plain HTTP IP:port address; set `true` only when HTTPS is enabled |
| `NODE_OPTIONS` | Recommended on Wispbyte free tier: `--max-old-space-size=384` |

Runtime data is stored in the project's `data/` directory. For persistence on Railway, attach a Volume at the app's `/app/data` directory. No environment variable is needed to set file paths.

## Commands
Commands live in `cmds/` and export `name`, `aliases`, `description`, `execute(api, event)` and optionally `adminOnly`. Prefix examples: `*ping`, `*help`, `*info`, `*uptime`, `*uid`, `*admin`, `*groups` (Arabic alias `*غروبات`), `*kick`, `*reload`. The Owner can run `*غروبات` to review group chats in message requests, Other/possibly spam, and accepted Inbox. Reply with `1`, `2`, or `3` to choose a folder, then a group number, then `1` to accept/confirm or `2` to cancel. Accepting a request moves it to Inbox and sends `𝑹𝑶𝑪𝑲𝑬𝑻 🚀` to the selected group; this command is owner-only and limits the displayed list to 30 groups from the first 100 threads returned by Messenger. The owner or a configured bot admin can also reply to a message containing an image and run `*تغييرالصورة` (aliases: `*تغييرالصوره`, `*صورةالحساب`, `*صورهالحساب`) to set the account profile picture to that image. This command uses the dashboard-configured prefix, accepts supported image types up to 8 MB, and only fetches images from Facebook image hosts. `*admin` lets bot admins view the separate Owner and regular Admin lists; Owners can add/remove regular Admin IDs. The dashboard Admins section stores up to 3 Owners and 20 regular Admins separately in persistent settings. Owners have full bot-command privileges; regular Admins have ordinary admin privileges. Dashboard login roles remain password-based. The `uptime` command (aliases: `up`, `مدة`, `مدة_التشغيل`) shows how long the current bot process has been running. Command output uses paced sending, suppresses repeated outgoing content within a short window, and uses conservative outbound limits (up to 8 sends per minute, with at least 5 seconds between sends to the same conversation). Outbound protection now opens a 30-minute circuit breaker immediately when rate-limit/restriction-like send errors are detected, stops all repeating-message tasks, and blocks outgoing sends during the pause. Two consecutive generic send failures within two minutes also open the circuit breaker. Authentication/checkpoint-like send errors pause sending until a fresh AppState is saved and stop automatic reconnect retries. The Security dashboard displays the current protection state. Duplicate delivery of the same incoming command message ID is ignored. These safeguards reduce accidental spam and runaway retries but cannot guarantee that Messenger will not restrict or block an account, and they do not bypass platform limits. The dashboard also displays live FCA/session health and shows a reauthentication warning when login/checkpoint errors are detected. In that case automatic reconnect retries pause to avoid repeatedly submitting an invalid session; save a fresh AppState from the account owner and connect again. Ordinary connection losses use delayed backoff retries. The green Facebook online indicator is controlled by Facebook and is not guaranteed by a connected bot session. 

`kick` is intentionally capability-checked: it only calls `removeUserFromGroup` if the installed client exposes it. It does not pretend success if the method is absent. The FCA-NX client surface can vary by release; verify real account behavior with a valid AppState before relying on production sessions.

## Wispbyte deployment

1. Create a Wispbyte app server and select the **Node.js 22** Docker image.
2. Deploy this repository using Wispbyte's GitHub integration, or upload the project files.
3. In **Startup**, set the startup command to `npm start`. Install the dependencies from `package.json` before the first start if the panel has not installed them automatically.
4. In **Startup → Server Configuration**, set:
   - `PORT`: the exact port shown in the server's Console/Address panel, unless Wispbyte already supplies `SERVER_PORT`.
   - `DASHBOARD_PASSWORD`: a long, unique password.
   - `NODE_ENV`: `production`.
   - `COOKIE_SECURE`: `false` when opening the dashboard over the plain HTTP IP:port address. Set it to `true` only when HTTPS is actually enabled.
   - `NODE_OPTIONS`: `--max-old-space-size=384` to leave memory for native modules and the operating system on the 512 MB free tier.
   - `OWNER_ID`: your numeric Messenger account ID (recommended).
5. Start the server and open `http://<Wispbyte-address>:<assigned-port>/login`. Add AppState through the protected dashboard; it is saved under `data/`.

**Zero-config mode.** No environment variables are required to deploy. `PORT` is picked up from `SERVER_PORT`/`PORT`, `NODE_ENV` becomes `production` automatically, the heap limit (`--max-old-space-size=384`) is part of `npm start`, the session cookie is `secure: 'auto'` (works over plain HTTP and switches to Secure under TLS), `SESSION_SECRET` is generated on first run, and `DASHBOARD_PASSWORD` is generated on first run and printed in the console as:

```
=== VORTEX DASHBOARD PASSWORD (auto-generated once): <password> === saved in data/dashboard-password
```

Set `DASHBOARD_PASSWORD` (panel variable or `.env`) whenever you want to pin your own password.

**Automatic install repair.** `.wispbyte/deploy.sh` runs before Wispbyte's install step and removes a `node_modules` tree left inconsistent by an interrupted install (the panel runs `npm install` from both its deploy step and its start command, which can collide with `ENOTEMPTY: directory not empty, rename '.../@noble/curves'`). It only wipes the tree when it detects a real problem: leftover npm rename temp directories, a missing `node_modules/.package-lock.json`, or a missing `sqlite3` native binding.
6. Back up the `data/` directory regularly. It contains the saved AppState, dashboard session secret, and settings. Never commit it or paste AppState into public logs/issues.

The app already binds its dashboard to `0.0.0.0` and reads `SERVER_PORT` first, then `PORT`. Wispbyte's free tier currently lists 512 MB RAM and 1 GB disk; monitor resource usage if FCA-NX's native dependencies push the server close to its limits. Free servers also require a client-panel login at least once every 14 days to avoid being stopped.

The Railway-specific `railway.json` and `nixpacks.toml` files are retained for existing Railway deployments; Wispbyte uses its Startup settings instead.

**FCA-NX licensing:** the published `fca-nx@7.8.0` package currently declares AGPL-3.0-or-later. Review its license obligations before redistributing this application or offering it as a network service.

## Railway
1. Create a new Railway project from this repository.
2. If `DASHBOARD_PASSWORD` is not set, a random password is generated once and printed in the console; read it from `data/dashboard-password` or set your own before exposing the dashboard publicly. `SESSION_SECRET` is generated automatically if omitted.
3. Attach a Railway Volume at `/app/data` so saved AppState, settings, and the generated session secret persist between deployments.
4. Deploy with `npm start`. `railway.json` configures `GET /health` as healthcheck.
5. Use Railway's HTTPS domain; `NODE_ENV=production` enables secure session cookies.

## Security notes
- Dashboard login is session-based, with HttpOnly/SameSite cookies, login rate limiting, and CSRF token checks on mutating API calls. The `DASHBOARD_PASSWORD` login is the owner role with full controls. If `ADMIN_DASHBOARD_PASSWORD` is configured, that separate login is read-only and cannot edit commands, credentials, settings, connections, or administrator membership.
- AppState is validated before storage and never returned by an API or written to logs. Local data should be kept on a private volume with restricted permissions.
- The owner-only AppState panel includes **Remove session**. It disconnects the bot, removes the locally saved `data/appstate.json` and AppState-refresh statistics, clears session-related runtime counters, and records a marker so the bot does not silently reload `APPSTATE_JSON` after a restart. A new AppState must be saved before reconnecting. It does not remove commands, dashboard settings, admin lists, or revoke the Facebook session on other devices.
- Dashboard command editing runs JavaScript with the bot process's privileges. Only use it with trusted administrators.
- Express's default in-memory session store is suitable for a single-process starter, not a multi-instance production deployment. Use a persistent external session store for horizontal scaling.
- Use Messenger normally, respect rate limits and account restrictions, and stop if the platform rejects access.

## Tests
Run `npm test` for Node's built-in test runner. `npm run check` runs syntax checks on project JavaScript files. Tests use mocks and do not prove real Messenger login works. Real login needs a valid AppState and a live supported FCA package/network.
