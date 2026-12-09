# Smart Sports Frontend

Standalone web UI for LockDev Smart Sports, currently fed by mock slate data modeled on `sports-director` (`rules.json`), deployed to VM 110 (`lockdev-apps`, `https://sports.lockdev.com`) using the same signed-release + forced-command CI/CD pattern as `boulder-casual-bike-router`.

## Layout

- **Unified Hero + StreamEast Theater Card**: Now Playing headline banner, 16:9 mock video stage, and clickable Curated / Raw PPV stream source switcher in one card.
- **Auto-Director Brain + Previously on the Feed**: Live score composition bar, on-deck halftime jump target, and relative playback history (`18 min ago · Streamed for 31 min`).
- **Sportsurge Live Universe Matchboard**: 8-sport + My Teams filter strip, search/sort/source filters, Director's Deck priority progress bar, and on-demand expandable stream drawers.

## Local Checks

```bash
node --check frontend/mock-data.js frontend/director.js frontend/app.js
node --test tools/test_frontend.mjs
```

See [docs/HOSTING.md](docs/HOSTING.md) for deployment, DNS, security boundaries, and rollback details.
