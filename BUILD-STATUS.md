# Build verification status

- The FCA dependency is now pinned to `fca-nx@7.8.0`; the retired `@dongdev/fca-unofficial` dependency and runtime import are removed.
- Wispbyte deployment guidance documents the Node.js 22 runtime, Startup command, assigned port, dashboard cookie mode, and memory-conscious Node heap setting.
- The repository's GitHub Actions workflow runs `npm install`, `npm test`, and `npm run check` on pushes and pull requests to `main`.
- The updated dependency install and test suite must pass in GitHub Actions before the deployment branch is merged.
- Mock tests do not prove that a real Messenger account can log in. Real FCA-NX login must be verified on the target host with a valid, owner-provided AppState and network access.
- `semver` is now an explicit dependency: without it `prebuild-install` for `sqlite3` failed with `Cannot find module 'semver'` on the Wispbyte host, fell back to `node-gyp`, and the compiler was OOM-killed (`cc: fatal error: Killed signal terminated program cc1`). With `semver` present, `prebuild-install` fetches the prebuilt `napi-v6-linux-x64` binary and no native compilation happens.
- Zero-config deployment: `npm start` carries `--max-old-space-size=384`, session cookies use `secure: 'auto'`, and the dashboard password falls back to the built-in default `vortex5000` (a warning is printed in the console) when `DASHBOARD_PASSWORD` is not supplied, so the same credentials work after every deploy.
- Verified locally on Node 19.9.0 and Node 22.24.0: `npm install` (244 packages), `npm test` (52/52), `npm run check` (48 files), dashboard boots with `SERVER_PORT` only, `GET /health` returns 200, and `/api/login` succeeds over plain HTTP with the generated password.
- Fixed unstyled dashboard on plain-HTTP hosts: helmet's default CSP included `upgrade-insecure-requests`, so the browser rewrote `/css/style.css` and `/js/*.js` to `https://<ip>:<port>` on a TLS-less Wispbyte address and blocked every asset. The directive is now disabled and HSTS is sent only when the request actually arrives over TLS.
- Real Messenger login still requires an owner-provided AppState and has not been executed from this chat; verify the Console logs and dashboard health endpoint after deployment.
