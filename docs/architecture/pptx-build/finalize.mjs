import path from 'node:path';
import { pathToFileURL } from 'node:url';
const skill =
  '/Users/zhpeng/.codex/plugins/cache/openai-primary-runtime/presentations/26.1009.11318/skills/presentations';
const workspace = process.cwd();
const { finalizePresentation } = await import(
  pathToFileURL(path.join(skill, 'container_tools/artifact_tool_utils.mjs')).href
);
const result = await finalizePresentation({
  workspaceDir: workspace,
  candidatePath: path.join(workspace, 'docs/architecture/pptx-build/candidate.pptx'),
  finalPath: path.join(workspace, 'docs/architecture/pptx/KeeCo-灵玑OS-Agent开发与执行.pptx'),
  pythonExecutable:
    '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3',
  integrityValidatorPath: path.join(
    skill,
    'container_tools/inspect_presentation_package_integrity.py'
  ),
  layoutValidatorPath: path.join(skill, 'container_tools/inspect_presentation_layout_geometry.py'),
  layoutArgs: [
    '--expected-slide-size-emu',
    '15240000,8572500',
    '--validate-bullet-geometry',
    '--validate-heading-fit'
  ],
  explicitTotalSlideCount: 10,
  requiredNativeTableOwnerSlides: [],
  requiredNativeChartOwnerSlides: [],
  fontPolicy: { basis: 'design', families: ['PingFang SC'] },
  verifyArtifactToolImport: true,
  receiptPath: path.join(workspace, 'docs/architecture/pptx-build/validation.json')
});
console.log(JSON.stringify(result, null, 2));
