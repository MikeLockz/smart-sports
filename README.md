# Smart Sports Frontend

Standalone web UI for LockDev Smart Sports, backed by live `sports-director` SSE/control endpoints and `iptvnator-feed` MPEG-TS playback, deployed to VM 110 (`lockdev-apps`, `https://sports.lockdev.com`) using the signed-release + forced-command CI/CD pattern.

## Layout

- **Unified Hero + Live MPEG-TS Theater Card**: Now Playing headline banner, live `mpegts.js` player with Stats HUD and channel switcher, and Curated / Raw PPV stream source switcher in one card.
- **Auto-Director Brain + Previously on the Feed**: Live score composition bar, on-deck halftime jump target, and playback switch history.
- **Live Universe Matchboard**: 8-sport + My Teams filter strip, search/sort/source filters, Director priority progress bar, Score X-Ray modal, and expandable stream drawers.

## Local Checks

```bash
node --check frontend/sports-meta.js frontend/director.js frontend/live-client.js frontend/player.js frontend/app.js
node --test tools/test_frontend.mjs
```

See [docs/HOSTING.md](docs/HOSTING.md) for deployment, DNS, security boundaries, and rollback details.
