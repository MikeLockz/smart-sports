# Smart Sports Hosting and Deployment

Deployed on Proxmox VM 110 (`lockdev-apps`, LAN `192.168.1.46`, Tailscale `100.97.153.78`) behind shared Traefik ingress at `https://sports.lockdev.com`.

## Placement and Access Policy

- **Canonical URL:** `https://sports.lockdev.com`
- **Exposure:** `lan-and-tailnet` (`apps-lan-tailnet` IP allowlist: `192.168.1.0/24` and `100.64.0.0/10`, plus `apps-headers` security headers and Let's Encrypt DNS-01 TLS).
- **Authentication:** `none` — explicit user exception granted **2026-12-08** for this mock-data sports UI (matching `iptvnator.lockdev.com`). Revisit shared Authelia/LLDAP auth if private state or control endpoints are wired in later.
- **Container hardening:** Rootless Nginx (`UID 101:101`), digest-pinned `nginx:stable-alpine` base, read-only root filesystem, `cap_drop: [ALL]`, `no-new-privileges:true`, `/tmp` tmpfs only, no published host ports, joined solely to `lockdev-apps-ingress`.

## CI/CD Pattern (matches Boulder apps-host + automatic deploy on merge to main)

1. **`checks.yml`**: Runs Node syntax & director unit tests (`tools/test_frontend.mjs`), builds `linux/amd64` `Dockerfile.frontend`, and boots `compose.production.yml` on an isolated `lockdev-apps-ingress` network to verify `/healthz` and security headers.
2. **`release.yml`** (`push` to `main` + `workflow_dispatch`): Automatically starts on merge to `main`, waits for exact-SHA checks to pass, builds and pushes `ghcr.io/mikelockz/smart-sports-frontend:<sha>` with SBOM and provenance, signs both the image and `release.json` with `actions/attest-build-provenance`, and publishes an immutable GitHub Release `apps-<sha>`.
3. **`deploy-apps.yml`** (`workflow_run` after `release.yml` succeeds on `main` + `workflow_dispatch`, environment `smart-sports-production`): Automatically triggers after a successful signed release on `main`, joins Tailscale using OIDC federated identity `tag:smart-sports-deploy`, verifies strict network boundaries (only `100.97.153.78:22` reachable), and submits a bounded `{action, release}` JSON descriptor over forced-command SSH (`deploy-smart-sports@100.97.153.78`) to the root-owned `/usr/local/libexec/lockdev-app-deploy smart-sports` dispatcher.
4. **Host verification**: The dispatcher downloads `release.json` + `release.intoto.jsonl`, verifies the Sigstore/GitHub attestation via `gh attestation verify` against `MikeLockz/smart-sports/.github/workflows/release.yml` at `refs/heads/main`, pulls the exact `@sha256:...` digest, writes `/etc/lockdev-apps/smart-sports/release.env`, runs `docker compose up -d --no-build --wait`, and verifies `/healthz`.

## Rollback

Dispatch **`Deploy Smart Sports apps host`** with `action: rollback` and the previous approved main-branch 40-character SHA.
