# Build verification status

- The FCA dependency is now pinned to `fca-nx@7.8.0`; the retired `@dongdev/fca-unofficial` dependency and runtime import are removed.
- Wispbyte deployment guidance documents the Node.js 22 runtime, Startup command, assigned port, dashboard cookie mode, and memory-conscious Node heap setting.
- The repository's GitHub Actions workflow runs `npm install`, `npm test`, and `npm run check` on pushes and pull requests to `main`.
- The updated dependency install and test suite must pass in GitHub Actions before the deployment branch is merged.
- Mock tests do not prove that a real Messenger account can log in. Real FCA-NX login must be verified on the target host with a valid, owner-provided AppState and network access.
- Wispbyte runtime startup and real Messenger login have not been executed from this chat; verify the Console logs and dashboard health endpoint after deployment.
