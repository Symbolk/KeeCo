"""Reuse upstream request binding and browser transport on a host-owned Page.

Only evaluate is delegated. BrowserSession.__enter__ is intentionally never
called: this adapter cannot launch Chrome, navigate, or obtain a CDP endpoint.
"""
import json
import sys
from pathlib import Path

config = json.loads(sys.stdin.readline())
sys.path.insert(0, config['compiler'])
from fcompiler.capabilities import CapabilityRuntime
from fcompiler.capability_browser import BrowserSession

class BorrowedPage:
    def evaluate(self, expression, **_):
        print(json.dumps({'kind': 'evaluate', 'expression': expression}), flush=True)
        result = json.loads(sys.stdin.readline())
        if 'error' in result:
            raise RuntimeError(result['error'])
        return result['value']

catalog = json.loads(Path(config['catalog']).read_text())
if any(t['request']['method'] != 'GET' for t in catalog['tools']):
    raise ValueError('Native write bindings have not been verified for this package')
session = BrowserSession({'base_url': config['origin']})
session.cdp = BorrowedPage()
result = CapabilityRuntime(catalog, session).call(config['tool'], config['arguments'])
print(json.dumps({'kind': 'result', 'value': result}), flush=True)
