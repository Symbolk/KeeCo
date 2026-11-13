"""Thin caller of the pinned upstream compiler. Never execute project source."""
import json
import sys
from pathlib import Path

config = json.loads(sys.stdin.readline())
sys.path.insert(0, config['compiler'])
from fcompiler.frontend import collect_sources, analyze_sources
from fcompiler.interfaces import compile_interfaces

sources, skipped = collect_sources(config['source'])
roots = tuple(p.rstrip('/') + '/' for p in config['profile']['sourceRoots'])
sources = [s for s in sources if s['path'].startswith(roots)
           or Path(s['path']).name in ('package.json', 'tsconfig.json', 'jsconfig.json')]
report = analyze_sources(sources, inventory=True,
                         defines=config['profile'].get('defines', {}),
                         module_bindings=config['profile'].get('moduleBindings', {}))
report['skipped_files'] = skipped
inventory, graph, catalog = compile_interfaces(report)
# The first generated package supports source-bound reads. Writes need verified
# native bindings and recovery evidence before they can be published as tools.
selected = config['profile']['exports']
catalog['tools'] = [t for t in catalog['tools'] if any(
    t['request']['method'] == e['method'] and t['request'].get('path') == e['path']
    for e in selected)]
if not catalog['tools']:
    raise ValueError('No callable interfaces matched exports; no App was generated')
for entry in selected:
    matches = [t for t in catalog['tools'] if t['request']['method'] == entry['method']
               and t['request'].get('path') == entry['path']]
    if len(matches) != 1 or entry['method'] != 'GET':
        raise ValueError('Each export must resolve to exactly one read-only source contract: ' + repr(entry))
    # Profile-owned semantic notes describe existing wire parameters only.
    # They cannot invent arguments or relax the upstream compiler's constraints.
    properties = matches[0]['inputSchema'].get('properties', {})
    for name, description in entry.get('parameterDescriptions', {}).items():
        if name not in properties or not isinstance(description, str):
            raise ValueError('Parameter description must name an extracted argument')
        properties[name]['description'] = description
root = Path(config['output'])
root.mkdir(parents=True)
for name, value in [('catalog.json', catalog), ('interfaces.json', inventory),
                    ('dependencies.json', graph)]:
    (root / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'coverage': inventory['coverage'], 'sourceHashes': report['source_sha256'],
                  'exports': [t['name'] for t in catalog['tools']]}))
