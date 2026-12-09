#!/usr/bin/env python3
"""Create the bounded, code-only image descriptor signed by the release workflow."""
import json
import os
from pathlib import Path
import re

source = os.environ['GITHUB_SHA']
if not re.fullmatch(r'[0-9a-f]{40}', source):
    raise SystemExit('Invalid source revision')
digest = os.environ['FRONTEND_DIGEST']
if not re.fullmatch(r'sha256:[0-9a-f]{64}', digest):
    raise SystemExit('Invalid frontend image digest')
Path('release.json').write_text(json.dumps({
    'format': 1,
    'repository': 'MikeLockz/smart-sports',
    'workflow': '.github/workflows/release.yml',
    'source': source,
    'images': {
        'frontend': 'ghcr.io/mikelockz/smart-sports-frontend@' + digest
    }
}, indent=2) + '\n')
