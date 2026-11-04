"""Coverage inventory kept outside the reader-facing atlas."""
from pathlib import Path
import json
import hashlib

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
groups={
 'entry':['apps/desktop','apps/mobile','apps/device-host','src/client/app'],
 'session':['packages/h2h','packages/plugins/src/builtin/sessions','packages/plugins/src/builtin/session-management','packages/plugins/src/builtin/session-commands','packages/plugins/src/builtin/interactions'],
 'work':['packages/automation','packages/notifications','packages/plugins/src/builtin/meeting','packages/plugins/src/builtin/meeting-agenda','packages/plugins/src/builtin/personal-todos','packages/plugins/src/builtin/notifications'],
 'projects':['packages/plugins/src/builtin/projects','packages/plugins/src/builtin/project-files','packages/plugins/src/builtin/work-management','packages/plugins/src/builtin/coding','packages/plugins/src/builtin/user-terminal'],
 'content':['packages/document','packages/artifacts','packages/plugins/src/builtin/office','packages/plugins/src/builtin/files','packages/plugins/src/builtin/whiteboard'],
 'data':['packages/highlights','packages/tags','packages/plugins/src/builtin/data','packages/plugins/src/builtin/knowledge','packages/plugins/src/builtin/research','packages/plugins/src/builtin/websearch'],
 'memory':['packages/agent-context','packages/conversion','packages/plugins/src/builtin/memory'],
 'creation':['packages/plugins/src/builtin/agents','packages/plugins/src/builtin/skills','packages/plugins/src/builtin/workflows','packages/plugins/src/builtin/authoring','packages/plugins/src/builtin/external-agents'],
 'store':['packages/app-store','packages/plugin-platform','packages/plugin-metadata','packages/plugins','packages/cordis','packages/cordis-plugin-loader','packages/cordis-plugin-include','packages/imports'],
 'external':['packages/channels','packages/plugins/src/builtin/connectors','packages/plugins/src/builtin/connections'],
 'system':['packages/plugins/src/builtin/system-apps','packages/plugins/src/builtin/browser','packages/plugins/src/builtin/computer','native'],
 'peers':['packages/interaction-node','packages/interaction-runtime','packages/interaction-contracts','packages/interaction-client','packages/interaction-view'],
 'identity':['packages/identity','packages/plugins/src/builtin/directory'],
 'permission':['packages/secrets','packages/plugins/src/builtin/permissions','packages/plugins/src/builtin/credentials'],
 'model':['packages/model-gateway','packages/model-adapters','packages/asr','packages/usage','packages/quota','packages/plugins/src/builtin/model-routing','packages/plugins/src/builtin/speech'],
 'runtime':['packages/harness','packages/agent-runtime','packages/execution-plane','packages/agent-protocol','packages/protocol-a2a','packages/protocol-acp','packages/protocol-mcp'],
 'foundation':['apps/api','apps/cli','packages/storage','packages/config','packages/redis','packages/contracts','packages/ids','packages/cosmokit','packages/schemastery','packages/branding','packages/legacy-history','src/client/components','src/client/shared','migrations'],
 'governance':['packages/monitor','packages/traces','src/client/admin'],
 'quality':['packages/evaluation','packages/experimentation','packages/bench-skillsbench','deploy','scripts','tests','src/documentation']
}
for name in ['ask','compact','execute','goal','permission','plan']:
 groups['session'].append('packages/plugins/src/builtin/command-'+name)
groups['work'].append('packages/plugins/src/builtin/automation')
paths=[p for values in groups.values() for p in values]
assert all((ROOT/p).exists() for p in paths)
packages=sorted('packages/'+p.name for p in (ROOT/'packages').iterdir() if p.is_dir())
apps=sorted('apps/'+p.name for p in (ROOT/'apps').iterdir() if p.is_dir())
builtins=sorted('packages/plugins/src/builtin/'+p.name for p in (ROOT/'packages/plugins/src/builtin').iterdir() if p.is_dir())
unmapped=[p for p in packages+apps+builtins if p not in paths]
assert not unmapped,unmapped
sources=[
 'AGENTS.md','docs/plans/README.md','docs/plans/2026-10-30-design-tokens-and-page-skeletons.md',
 'src/client/app/routes.tsx','src/client/admin/routes.tsx','src/client/shared/menu/registry.ts','src/client/shared/menu/restoredCapabilities.ts','src/client/shared/applications/catalog.ts',
 'packages/plugins/README.md','packages/plugins/src/builtin/catalog.ts','packages/plugins/src/composition/app-store-native-definitions.ts','packages/plugins/src/composition/app-store-os-definitions.ts','packages/plugins/src/composition/profiles/index.ts',
 'packages/plugins/src/builtin/external-agents/README.md','apps/mobile/README.md','apps/device-host/README.md','packages/automation/README.md','packages/plugins/src/builtin/whiteboard/README.md','packages/plugins/src/builtin/memory/engine/README.md','packages/plugins/src/builtin/meeting/README.md','packages/agent-context/README.md','packages/model-gateway/README.md',
 'packages/plugins/src/builtin/data/analysis-contracts.ts','packages/plugins/src/builtin/data/methods.ts','packages/plugins/src/builtin/work-management/specs.ts','packages/plugins/src/builtin/session-commands/index.ts','packages/evaluation/src/types.ts'
]
result={'date':'2026-11-03','scope':'Current workspace source inventory, not end-to-end capability acceptance.','coverage':groups,'counts':{'apps':len(apps),'packages':len(packages),'builtin_modules':len(builtins)},'unmapped':unmapped,'sources':[{'path':p,'sha256':hashlib.sha256((ROOT/p).read_bytes()).hexdigest()} for p in sources]}
(HERE/'evidence.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(result['counts']))
