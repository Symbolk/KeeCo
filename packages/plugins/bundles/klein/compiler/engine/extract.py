"""Thin caller of the pinned upstream compiler. Never execute project source."""
import json
import sys
from pathlib import Path

config = json.loads(sys.stdin.readline())
sys.path.insert(0, config['compiler'])
from fcompiler.frontend import collect_sources, analyze_sources
from fcompiler.interfaces import compile_interfaces

# Only the reviewed source trees and their ancestor module-resolution files
# participate. Unrelated frontend applications must not exhaust the analyzer budget.
project = Path(config['source']).resolve(strict=True)
by_path = {}
skipped = []
configs = set()
total = 0
for relative in config['profile']['sourceRoots']:
    directory = project / relative
    if directory.resolve() != directory:
        raise ValueError('Source tree must not traverse a symlink: ' + relative)
    if not directory.is_dir():
        continue
    collected, omitted = collect_sources(directory)
    for item in omitted:
        skipped.append({**item, 'path': relative + '/' + item['path']})
    for item in collected:
        path = relative + '/' + item['path']
        if path not in by_path:
            total += len(item['text'].encode())
            by_path[path] = {**item, 'path': path}
    parent = directory.parent
    while parent.is_relative_to(project):
        for name in ('package.json', 'tsconfig.json', 'jsconfig.json'):
            configs.add(parent / name)
        if parent == project:
            break
        parent = parent.parent
for file in sorted(configs):
    if file.is_file() and not file.is_symlink():
        if file.stat().st_size > 2_000_000:
            raise ValueError('Resolution metadata exceeds size limit')
        path = file.relative_to(project).as_posix()
        content = file.read_text(encoding='utf8')
        total += len(content.encode())
        by_path[path] = {'path': path, 'text': content}
if total > 30_000_000:
    raise ValueError('Selected source trees exceed analyzer budget')
sources = [by_path[path] for path in sorted(by_path)]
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
    raise ValueError('No callable interfaces matched exports; no plugin was generated')
for entry in selected:
    matches = [t for t in catalog['tools'] if t['request']['method'] == entry['method']
               and t['request'].get('path') == entry['path']]
    if len(matches) != 1 or entry['method'] != 'GET':
        raise ValueError('Each export must resolve to exactly one read-only source contract: ' + repr(entry))
    # Profile-owned semantic notes describe existing wire parameters only.
    # They cannot invent arguments or relax the upstream compiler's constraints.
    properties = matches[0]['inputSchema'].get('properties', {})
    path_parameters = {part[1:-1] for part in entry['path'].split('/')
                       if part.startswith('{') and part.endswith('}')}
    if set(properties) != path_parameters:
        raise ValueError('Unsupported browser read arguments: ' + entry['path'])
    tool = matches[0]
    if set(tool['request']) != {'method', 'path'} or tool['response'] != {
            'fields': {'data': ''}, 'mode': 'auto'}:
        raise ValueError('Unsupported browser read contract: ' + entry['path'])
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
