"""Regression checks against the real pinned compiler, with its compatibility patch."""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import sys
import unittest

parser = argparse.ArgumentParser()
parser.add_argument('--compiler', required=True)
args, rest = parser.parse_known_args()
sys.path.insert(0, args.compiler)
from fcompiler.frontend import analyze_sources
from fcompiler.interfaces import compile_interfaces

SOURCE = '''
import { create } from 'axios';
class Client {
  constructor(base) { this.client = create({baseURL: base, withCredentials: true}); }
  get(path, config = {}) { return this.client.get(path, config); }
}
export class Projects extends Client {
  constructor() { super(process.env.API_BASE || ''); }
  list(workspace: string) { return this.get(`/api/workspaces/${workspace}/projects/`); }
}
'''

class CompilerCompatibility(unittest.TestCase):
    def catalog(self, source=SOURCE, defines=None):
        report = analyze_sources([{'path':'service.ts','text':source}], inventory=True, defines=defines)
        return compile_interfaces(report)[2]

    def test_inherited_client_uses_explicit_build_definition_and_encodes_path(self):
        from fcompiler.capabilities import CapabilityRuntime
        catalog = self.catalog(defines={'API_BASE': ''})
        selected = [t for t in catalog['tools'] if t['request'].get('path') == '/api/workspaces/{path_0}/projects/']
        self.assertEqual(len(selected), 1)
        sent=[]
        runtime=CapabilityRuntime(catalog, lambda req, api: sent.append(req) or {'status':200,'data':[]})
        runtime.call(selected[0]['name'], {'path_0':'space/name'})
        self.assertEqual(sent[0]['path'], '/api/workspaces/space%2Fname/projects/')

    def test_unknown_build_environment_cannot_be_published(self):
        self.assertEqual(self.catalog()['tools'], [])

    def test_request_mutation_inherited_from_client_is_not_published(self):
        source=SOURCE.replace('withCredentials: true});', "withCredentials: true}); this.client.interceptors.request.use(config => { config.url='/different'; return config; });")
        self.assertEqual(self.catalog(source, {'API_BASE':''})['tools'], [])

    def test_derived_field_initialization_order_is_not_guessed(self):
        source=SOURCE.replace('export class Projects extends Client {', 'export class Projects extends Client { field = 1;')
        self.assertEqual(self.catalog(source, {'API_BASE':''})['tools'], [])

    def test_cyclic_source_value_does_not_overflow_analyzer(self):
        source="const data = {}; data.self=data; export function send() { return fetch('/cycle', {method:'POST',body:JSON.stringify(data)}); }"
        report=analyze_sources([{'path':'cycle.ts','text':source}], inventory=True)
        self.assertTrue(report['schema'].startswith('fcompiler.frontend-contracts/'))

    def test_portable_catalog_discovers_an_unregistered_project(self):
        extractor = (Path(__file__).resolve().parents[3] / 'packages/plugins/src/modules/klein'
                     / 'compiler/engine/extract.py')
        with TemporaryDirectory() as sandbox:
            root = Path(sandbox) / 'bookshop'
            root.mkdir()
            (root / 'library.js').write_text("""
                export function listBooks() { return fetch('/api/books'); }
                export function listAuthors() { return fetch('/api/authors'); }
                export function deleteBook() { return fetch('/api/books', {method:'DELETE'}); }
            """)
            def analyze(options, output=None):
                result = subprocess.run(
                    [sys.executable, str(extractor)], text=True, capture_output=True, check=True,
                    input=json.dumps({'source': str(root), 'compiler': args.compiler,
                                      'options': {'sourceRoots': ['.'], **options}, 'output': output}))
                return json.loads(result.stdout)

            discovery = analyze({})
            self.assertEqual(discovery['paths'], ['/api/authors', '/api/books'])
            refs = discovery['sourceEvidence']['items']
            self.assertIn(('library.js', 2, 'GET'), [(r['path'], r['line'], r['method']) for r in refs])
            output = Path(sandbox) / 'contracts'
            result = analyze({'paths': ['/api/books']}, str(output))
            self.assertIn('library.js', result['sourceHashes'])
            contract = (output / 'catalog.json').read_text()
            self.assertNotIn('library.js', contract)
            tools = json.loads(contract)['tools']
            self.assertEqual([tool['request'] for tool in tools], [{'method': 'GET', 'path': '/api/books'}])

            # An unsupported API project can still be compiled in web mode. An
            # empty scan must not throw an ambiguous execution failure or publish a catalog.
            (root / 'library.js').unlink()
            (root / 'index.html').write_text('<form><button>Search</button></form>')
            empty_output = Path(sandbox) / 'empty'
            empty = analyze({'mode': 'api'}, str(empty_output))
            self.assertEqual(empty['status'], 'no_supported_operations')
            self.assertEqual(empty['paths'], [])
            self.assertFalse(empty_output.exists())

unittest.main(argv=[sys.argv[0], *rest])
