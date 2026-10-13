import { App } from 'antd';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentLifecycleApi } from '@keeco/shared/api';
import {
  createDockerAgentSpec,
  createDockerPackageManifest
} from '@keeco/shared/authoring/agentWorkflow/model/dockerAgentHubDraft';
import { applyOciConfigInjection } from '@keeco/shared/authoring/agentWorkflow/model/ociConfigInjection';
import { OciConfigInjectionWorkspace } from './OciConfigInjectionWorkspace';

const monacoHarness = vi.hoisted(() => {
  const state: {
    value: string;
    onChange?: (value?: string) => void;
  } = { value: '' };
  const editor = {
    executeEdits: vi.fn((_source: string, edits: Array<{ text: string }>) =>
      state.onChange?.(`${state.value}${edits.map((edit) => edit.text).join('')}`)
    ),
    focus: vi.fn(),
    getSelection: vi.fn(() => ({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1
    }))
  };
  return { editor, state };
});

vi.mock('@keeco/components/advanced/CodeEditor', () => ({
  default: ({
    value,
    onChange,
    onMount
  }: {
    value?: string;
    onChange?: (value?: string) => void;
    onMount?: (editor: typeof monacoHarness.editor) => void;
  }) => {
    monacoHarness.state.value = value ?? '';
    monacoHarness.state.onChange = onChange;
    onMount?.(monacoHarness.editor);
    return <textarea aria-label="运行时注入配置编辑器" readOnly value={value} />;
  }
}));

vi.mock('monaco-yaml', () => ({ configureMonacoYaml: vi.fn() }));
vi.mock('monaco-editor/esm/vs/editor/editor.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-yaml/yaml.worker?worker', () => ({ default: class {} }));

vi.mock('@keeco/shared/hooks', () => ({
  useAgents: () => ({ data: [], isLoading: false })
}));

vi.mock('@keeco/shared/authoring/agentWorkflow/components/PluginConfigSection', () => ({
  PluginConfigSection: ({
    renderVariableRows
  }: {
    renderVariableRows?: (helpers: {
      actions: (kind: 'plugin' | 'skill') => null;
      selected: (kind: 'plugin' | 'skill') => string;
    }) => ReactElement;
  }) => (
    <div>
      插件配置
      {renderVariableRows?.({
        actions: () => null,
        selected: () => '未选择'
      })}
    </div>
  )
}));

const imageReference = `registry.example.com/oci-agent@sha256:${'a'.repeat(64)}`;

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  });
});

beforeEach(() => {
  vi.spyOn(agentLifecycleApi, 'compileRuntimePackageDraft').mockResolvedValue({
    digest: 'compiled-digest',
    compiler: 'sandbox-runtime-package/v1',
    outputs: [
      {
        target: 'docker',
        format: 'yaml',
        content: 'services:\n  agent:\n    image: example.test/agent:latest\n',
        valid: true,
        executable: true
      },
      {
        target: 'kubernetes',
        format: 'yaml',
        content: 'apiVersion: apps/v1\nkind: Deployment\n',
        valid: true,
        executable: false,
        reasonCode: 'kubernetes_executor_not_configured'
      }
    ],
    compatibility: []
  });
});

afterEach(() => {
  cleanup();
  monacoHarness.editor.executeEdits.mockClear();
  monacoHarness.editor.focus.mockClear();
  monacoHarness.editor.getSelection.mockClear();
  vi.restoreAllMocks();
});

function renderWorkspace(runtimeSlot?: ReactElement, onAddVariable = vi.fn()) {
  const spec = createDockerAgentSpec({
    key: 'oci-agent',
    name: 'OCI Agent',
    description: '',
    imageReference
  });
  const manifest = applyOciConfigInjection(
    createDockerPackageManifest({
      key: 'oci-agent',
      name: 'OCI Agent',
      description: '',
      imageReference
    }),
    {
      environmentNames: {
        baseUrl: 'OPENAI_BASE_URL',
        apiKey: 'OPENAI_API_KEY',
        defaultModel: 'OPENAI_MODEL'
      },
      files: [
        {
          path: '/workspace/config.yaml',
          content: 'model: {{ .Values.model.name }}\n',
          source: 'paste'
        }
      ],
      includeTools: false
    }
  );

  function Harness() {
    const [currentManifest, setCurrentManifest] = useState(manifest);
    return (
      <App>
        <OciConfigInjectionWorkspace
          spec={spec}
          manifest={currentManifest}
          agentId="agent-1"
          tenantId="tenant-1"
          imageReference={imageReference}
          imageSource="local"
          modelCatalogId="model-1"
          modelOptions={[{ value: 'model-1', label: 'GPT Test', providerName: 'openai' }]}
          plugins={[]}
          skills={[]}
          onChange={setCurrentManifest}
          onSpecChange={vi.fn()}
          onModelChange={vi.fn()}
          onAddVariable={onAddVariable}
          renderRuntimeDefinition={runtimeSlot ? () => runtimeSlot : undefined}
        />
      </App>
    );
  }

  render(<Harness />);
  return { onAddVariable };
}

describe('OciConfigInjectionWorkspace', () => {
  it('adds Docker Compose and Kubernetes files from the current runtime configuration', async () => {
    renderWorkspace();

    expect(await screen.findByText('/workspace/docker-compose.yaml')).toBeTruthy();
    expect(await screen.findByText('/workspace/kubernetes.yaml')).toBeTruthy();
    expect(screen.getAllByText('自动生成')).toHaveLength(2);
    expect(agentLifecycleApi.compileRuntimePackageDraft).toHaveBeenCalledTimes(1);
  });

  it('keeps the left column limited to create and the file list until a file is opened', () => {
    renderWorkspace();

    expect(screen.queryByText('配置来源')).toBeNull();
    expect(screen.queryByRole('button', { name: /从镜像选择/ })).toBeNull();
    expect(screen.getByRole('button', { name: '新建配置文件' })).toBeTruthy();
    expect(screen.queryByLabelText('运行时注入配置编辑器')).toBeNull();
    expect(screen.getByText('配置文件')).toBeTruthy();
    expect(screen.getByText('选择文件后进入全屏工作台编辑。')).toBeTruthy();
    expect(screen.getByText('/workspace/config.yaml')).toBeTruthy();
    expect(document.getElementById('oci-config-agent-title')?.textContent).toBe('运行定义');
    expect(screen.getByText('系统变量')).toBeTruthy();
    expect(screen.getAllByRole('columnheader', { name: '变量定义' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('columnheader', { name: '变量名' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('columnheader', { name: '变量值' }).length).toBeGreaterThan(0);
    expect(screen.getByText('模型 BaseURL')).toBeTruthy();
    expect(screen.getByRole('button', { name: '复制 {{ .Values.model.baseUrl }}' })).toBeTruthy();
    expect(screen.getAllByText('点击变量定义即可复制，并写入当前配置文件。')).toHaveLength(2);
    expect(screen.queryByText('前继步骤')).toBeNull();
    expect(screen.queryByText('变量组')).toBeNull();
    expect(screen.getByText('技能与插件')).toBeTruthy();
    expect(screen.getByText('model.baseUrl')).toBeTruthy();
    expect(screen.getByText('model.apiKey')).toBeTruthy();
    expect(screen.getByText('plugins')).toBeTruthy();
    expect(screen.getByText('skills')).toBeTruthy();
    expect(screen.getByRole('button', { name: '编辑 /workspace/config.yaml' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '全屏 /workspace/config.yaml' })).toBeNull();
    expect(screen.getAllByText('未选择')).toHaveLength(2);
    expect(screen.queryByText('变量与当前值')).toBeNull();
    expect(screen.queryByText('写入预览')).toBeNull();
    expect(screen.queryByText(/还差：/)).toBeNull();
    expect(screen.queryByText('模型服务地址或凭证没有进入环境变量')).toBeNull();
    expect(screen.queryByText('选择一种方式关联运行时配置文件。')).toBeNull();
    expect(screen.queryByText('这些文件将在容器启动时写入对应路径。')).toBeNull();
    expect(screen.queryByText('凭证不会保存到文件；容器启动时才会把变量替换为真值。')).toBeNull();
  });

  it('shows the selected model name instead of the catalog id', () => {
    renderWorkspace();

    expect(screen.getByRole('combobox', { name: '默认模型' })).toBeTruthy();
    expect(screen.getByText('GPT Test')).toBeTruthy();
    expect(screen.queryByText('model-1')).toBeNull();
  });

  it('opens a source picker dialog instead of expanding the file list', () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '新建配置文件' }));

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('button', { name: /从镜像选择/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /上传文件/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /直接输入/ })).toBeTruthy();
    expect(screen.queryByLabelText('运行时注入配置编辑器')).toBeNull();
  });

  it('opens the editor only after a direct-input template is chosen', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '新建配置文件' }));
    fireEvent.click(screen.getByRole('button', { name: /直接输入/ }));

    expect(screen.queryByLabelText('运行时注入配置编辑器')).toBeNull();
    expect(screen.getByRole('button', { name: /空白文件/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /空白文件/ }));

    const dialog = screen.getByRole('dialog', { name: '全屏编辑' });
    expect(within(dialog).getByLabelText('运行时注入配置编辑器')).toBeTruthy();
    expect(within(dialog).getByDisplayValue('/workspace/config-2.yaml')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '退出全屏' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '基于模板' })).toBeNull();
    expect(screen.queryByText('配置编辑器')).toBeNull();
  });

  it('fills a new file from a direct-edit template after the source step', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '新建配置文件' }));
    fireEvent.click(screen.getByRole('button', { name: /直接输入/ }));
    fireEvent.click(screen.getByRole('button', { name: /^\.env/ }));

    expect(screen.getByDisplayValue('/workspace/.env')).toBeTruthy();
    expect((screen.getByLabelText('运行时注入配置编辑器') as HTMLTextAreaElement).value).toContain(
      'OPENAI_BASE_URL={{ .Values.model.baseUrl }}'
    );
  });

  it('loads image directories on expansion and opens the selected text file in Monaco', async () => {
    vi.spyOn(agentLifecycleApi, 'listRuntimePackageImageFiles')
      .mockResolvedValueOnce({
        directory: '/',
        entries: [
          {
            path: '/app',
            name: 'app',
            kind: 'directory',
            sizeBytes: 0,
            editable: false
          }
        ],
        truncated: false
      })
      .mockResolvedValueOnce({
        directory: '/app',
        entries: [
          {
            path: '/app/config.yaml',
            name: 'config.yaml',
            kind: 'file',
            sizeBytes: 18,
            editable: true
          },
          {
            path: '/app/runtime.bin',
            name: 'runtime.bin',
            kind: 'file',
            sizeBytes: 512 * 1024,
            editable: false
          }
        ],
        truncated: false
      });
    vi.spyOn(agentLifecycleApi, 'lookupRuntimePackageImageFiles').mockResolvedValue([
      { path: '/app/config.yaml', content: 'model: from-image\n' }
    ]);
    renderWorkspace();

    fireEvent.click(screen.getByRole('button', { name: '新建配置文件' }));
    fireEvent.click(screen.getByRole('button', { name: /从镜像选择/ }));
    const appDirectory = await screen.findByText('app');
    const treeNode = appDirectory.closest('.ant-tree-treenode');
    const switcher = treeNode?.querySelector('.ant-tree-switcher');
    if (!switcher) throw new Error('directory switcher missing');
    fireEvent.click(switcher);
    fireEvent.click(await screen.findByText('config.yaml'));

    expect(await screen.findByLabelText('运行时注入配置编辑器')).toBeTruthy();
    expect((screen.getByLabelText('运行时注入配置编辑器') as HTMLTextAreaElement).value).toBe(
      'model: from-image\n'
    );
    expect(agentLifecycleApi.lookupRuntimePackageImageFiles).toHaveBeenCalledWith(
      'agent-1',
      imageReference,
      '/app/config.yaml',
      'local'
    );
    expect(agentLifecycleApi.listRuntimePackageImageFiles).toHaveBeenNthCalledWith(
      1,
      'agent-1',
      imageReference,
      '/',
      'local'
    );
    expect(agentLifecycleApi.listRuntimePackageImageFiles).toHaveBeenNthCalledWith(
      2,
      'agent-1',
      imageReference,
      '/app',
      'local'
    );
  });

  it('keeps files on the left and mounts the runtime table under 运行定义', () => {
    renderWorkspace(<div>运行参数表</div>);

    expect(screen.getByText('配置文件')).toBeTruthy();
    expect(screen.getByText('/workspace/config.yaml')).toBeTruthy();
    expect(document.getElementById('oci-config-agent-title')?.textContent).toBe('运行定义');
    expect(
      document.getElementById('oci-config-agent-title')?.closest('section')?.textContent
    ).toContain('运行参数表');
    expect(screen.getByText('系统变量')).toBeTruthy();
    expect(screen.getByText('技能与插件')).toBeTruthy();
  });

  it('opens the runtime data preview from a dedicated button', () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '编辑 /workspace/config.yaml' }));

    expect(screen.queryByLabelText('配置数据预览')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '预览' }));

    const preview = screen.getByLabelText('配置数据预览');
    expect(preview.textContent).toContain('model: GPT Test');
    expect(preview.textContent).not.toContain('{{ .Values.model.name }}');
    expect(screen.getByRole('button', { name: '返回编辑' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '返回编辑' }));
    expect(screen.queryByLabelText('配置数据预览')).toBeNull();
    expect(screen.getByRole('button', { name: '预览' })).toBeTruthy();
  });

  it('opens a fullscreen editor with a compact variable picker', () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '编辑 /workspace/config.yaml' }));

    const dialog = screen.getByRole('dialog', { name: '全屏编辑' });
    const editor = within(dialog).getByLabelText('运行时注入配置编辑器');
    expect(editor.parentElement?.classList.contains('oci-config-monaco-host')).toBe(true);
    expect(editor.parentElement?.classList.contains('oci-config-monaco-hidden')).toBe(false);
    expect(within(dialog).queryByLabelText('配置数据预览')).toBeNull();
    expect(within(dialog).getByRole('button', { name: '预览' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '退出全屏' })).toBeTruthy();
    const variableShelf = within(dialog).getByLabelText('可插入变量');
    const editorMain = dialog.querySelector('.keeco-editor-workspace-main');
    const editorHeader = dialog.querySelector('.keeco-editor-workspace-toolbar');
    expect(editorHeader?.parentElement).toBe(editorMain);
    expect(variableShelf.parentElement).toBe(editorMain?.parentElement);
    expect(variableShelf.classList.contains('keeco-editor-workspace-sidebar')).toBe(true);
    expect(variableShelf.classList.contains('oci-config-injection-shelf')).toBe(false);
    expect(
      within(dialog).getAllByRole('columnheader', { name: '变量定义' }).length
    ).toBeGreaterThan(0);
    expect(within(dialog).getAllByRole('columnheader', { name: '变量名' }).length).toBeGreaterThan(
      0
    );
    expect(within(dialog).queryByRole('columnheader', { name: '变量值' })).toBeNull();
    expect(within(dialog).getAllByText('model.baseUrl').length).toBeGreaterThan(0);
  });

  it('inserts a variable even when the Clipboard API is unavailable', () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '编辑 /workspace/config.yaml' }));

    const dialog = screen.getByRole('dialog', { name: '全屏编辑' });
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: '复制并插入 {{ .Values.model.baseUrl }}'
      })
    );

    expect(monacoHarness.editor.executeEdits).toHaveBeenCalledWith(
      'oci-config-variable',
      expect.arrayContaining([expect.objectContaining({ text: '{{ .Values.model.baseUrl }}' })])
    );
    expect(
      (within(dialog).getByLabelText('运行时注入配置编辑器') as HTMLTextAreaElement).value
    ).toContain('{{ .Values.model.baseUrl }}');
  });

  it('adds a custom variable and makes it immediately insertable', () => {
    const onAddVariable = vi.fn();
    renderWorkspace(undefined, onAddVariable);
    fireEvent.click(screen.getByRole('button', { name: '编辑 /workspace/config.yaml' }));

    const dialog = screen.getByRole('dialog', { name: '全屏编辑' });
    fireEvent.click(within(dialog).getByRole('button', { name: '新增变量' }));
    fireEvent.change(screen.getByLabelText('新增变量名称'), {
      target: { value: 'api_endpoint' }
    });
    fireEvent.change(screen.getByLabelText('新增变量值'), {
      target: { value: 'https://api.example.com' }
    });
    fireEvent.click(screen.getByRole('button', { name: '新增并可插入' }));

    expect(onAddVariable).toHaveBeenCalledWith({
      name: 'API_ENDPOINT',
      value: 'https://api.example.com'
    });
    expect(within(dialog).getByText('自定义变量')).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: '复制并插入 {{ .Values.env.API_ENDPOINT }}'
      })
    );
    expect(monacoHarness.editor.executeEdits).toHaveBeenCalledWith(
      'oci-config-variable',
      expect.arrayContaining([expect.objectContaining({ text: '{{ .Values.env.API_ENDPOINT }}' })])
    );
  });
});
