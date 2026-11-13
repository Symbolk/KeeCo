"""Regression checks against the real pinned compiler, with its compatibility patch."""
import argparse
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

unittest.main(argv=[sys.argv[0], *rest])
