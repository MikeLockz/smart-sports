#!/usr/bin/env python3
"""Exercise production compose/network/security-header definitions on a clean CI VM."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import urllib.request


def run(command, timeout=60):
    return subprocess.run(command, check=True, timeout=timeout)


def main():
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
        raise SystemExit('Disposable GitHub-hosted runner required')
    with tempfile.TemporaryDirectory(prefix='smart-sports-compose-check-') as temporary:
        root = Path(temporary)
        run(['docker', 'buildx', 'build', '--load', '-f', 'Dockerfile.frontend', '-t', 'smart-sports-compose-check:frontend', '.'], 300)
        environment = root / 'release.env'
        environment.write_text('SMART_SPORTS_FRONTEND_IMAGE=smart-sports-compose-check:frontend\n')
        run(['docker', 'network', 'create', '--internal', 'lockdev-apps-ingress'])
        compose = ['docker', 'compose', '--env-file', str(environment), '-f', 'compose.production.yml']
        try:
            run(compose + ['config', '-q'])
            run(compose + ['up', '-d', '--no-build', '--wait', '--wait-timeout', '120'], 150)
            frontend = subprocess.check_output(compose + ['ps', '-q', 'smart-sports-frontend'], text=True).strip()
            address = json.loads(subprocess.check_output(['docker', 'inspect', frontend]))[0]['NetworkSettings']['Networks']['lockdev-apps-ingress']['IPAddress']
            for path in ['/healthz', '/', '/debug', '/styles.css', '/app.js', '/debug.js', '/live-client.js', '/player.js', '/vendor/mpegts.js', '/sports-meta.js', '/director.js']:
                with urllib.request.urlopen(f'http://{address}:8080{path}', timeout=5) as response:
                    assert response.status == 200, f'Unexpected status for {path}: {response.status}'
                    assert response.headers.get('X-Content-Type-Options') == 'nosniff'
                    assert response.headers.get('X-Frame-Options') == 'DENY'
                    if path in ('/', '/debug'):
                        body = response.read().decode('utf-8')
                        assert 'Smart Sports' in body
        finally:
            run(compose + ['ps', '--all'])
            run(compose + ['down', '--timeout', '20'], 60)
            run(['docker', 'network', 'rm', 'lockdev-apps-ingress'])


if __name__ == '__main__':
    main()
