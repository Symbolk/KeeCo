import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';
import { createDockerPackageManifest } from '@tlaic/shared/authoring/agentWorkflow/model/dockerAgentHubDraft';
import {
  OciRuntimeDefinitionEditor,
  type OciRuntimeDefinitionEditorHandle
} from './OciRuntimeDefinitionEditor';

const imageReference = `registry.example.com/agents/sample@sha256:${'a'.repeat(64)}`;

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

afterEach(() => {
  cleanup();
});

function renderEditor() {
  const manifest = createDockerPackageManifest({
    key: 'sample-runtime',
    name: 'OpenClaw',
    description: 'runtime definition fixture',
    imageReference
  });
  return render(
    <OciRuntimeDefinitionEditor
      draft={{
        agentId: 'agent-1',
        packageKey: 'sample-runtime',
        digest: 'digest-1',
        version: 1,
        source: 'draft',
        manifest
      }}
      onBack={vi.fn()}
      onSave={vi.fn()}
    />
  );
}

describe('OciRuntimeDefinitionEditor', () => {
  it('renders runtime fields as one grouped variable table', () => {
    renderEditor();

    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
    expect(screen.getByRole('columnheader', { name: '变量定义' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '变量名' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: '描述' })).toBeNull();
    expect(screen.getByText('配置步骤可引用的服务端口')).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: '基础参数' }).closest('tr')?.className).toContain(
      'oci-runtime-variable-stripe'
    );
    expect(screen.getByRole('rowheader', { name: '镜像' }).closest('tr')?.className).not.toContain(
      'oci-runtime-variable-stripe'
    );
    expect(screen.getByText('agent.port')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '复制并插入 {{ .Values.agent.port }}' })
    ).toBeTruthy();
    expect(screen.getByText('agent.workDir')).toBeTruthy();
    expect(screen.getByText('agent.dataDir')).toBeTruthy();
    expect(screen.getByText('agent.name')).toBeTruthy();
    expect(screen.getByText('OpenClaw')).toBeTruthy();
    expect(screen.getByLabelText('服务端口')).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: '启动方式' })).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: '服务入口' })).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: '部署' })).toBeTruthy();
    expect(screen.getByLabelText('部署环境')).toBeTruthy();
    expect(screen.getByLabelText('沙箱环境')).toBeTruthy();
    expect(screen.queryByLabelText('Entrypoint')).toBeNull();
  });

  it('reveals entrypoint rows when image defaults are turned off', () => {
    renderEditor();

    fireEvent.click(screen.getByLabelText('使用镜像默认启动方式'));

    expect(screen.getByLabelText('Entrypoint')).toBeTruthy();
    expect(screen.getByLabelText('启动参数')).toBeTruthy();
  });

  it('lets authors insert a variable definition from the table', () => {
    const onPickDefinition = vi.fn();
    const manifest = createDockerPackageManifest({
      key: 'sample-runtime',
      name: 'OpenClaw',
      description: 'runtime definition fixture',
      imageReference
    });
    render(
      <OciRuntimeDefinitionEditor
        embedded
        draft={{
          agentId: 'agent-1',
          packageKey: 'sample-runtime',
          digest: 'digest-1',
          version: 1,
          source: 'draft',
          manifest
        }}
        onPickDefinition={onPickDefinition}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '复制并插入 {{ .Values.agent.port }}' }));
    expect(onPickDefinition).toHaveBeenCalledWith('{{ .Values.agent.port }}');
    expect(screen.queryByRole('button', { name: '上一步' })).toBeNull();
  });

  it('can hide value controls for the immersive picker', () => {
    const manifest = createDockerPackageManifest({
      key: 'sample-runtime',
      name: 'OpenClaw',
      description: 'runtime definition fixture',
      imageReference
    });
    render(
      <OciRuntimeDefinitionEditor
        embedded
        hideValues
        draft={{
          agentId: 'agent-1',
          packageKey: 'sample-runtime',
          digest: 'digest-1',
          version: 1,
          source: 'draft',
          manifest
        }}
        onPickDefinition={vi.fn()}
      />
    );

    expect(screen.getByRole('columnheader', { name: '变量定义' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '变量名' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: '变量值' })).toBeNull();
    expect(screen.getByText('agent.port')).toBeTruthy();
    expect(screen.queryByLabelText('服务端口')).toBeNull();
  });

  it('adds an environment variable through the shared editor handle', () => {
    const manifest = createDockerPackageManifest({
      key: 'sample-runtime',
      name: 'OpenClaw',
      description: 'runtime definition fixture',
      imageReference
    });
    const editorRef = createRef<OciRuntimeDefinitionEditorHandle>();
    const onChange = vi.fn();
    render(
      <OciRuntimeDefinitionEditor
        ref={editorRef}
        embedded
        draft={{
          agentId: 'agent-1',
          packageKey: 'sample-runtime',
          digest: 'digest-1',
          version: 1,
          source: 'draft',
          manifest
        }}
        onChange={onChange}
      />
    );
    onChange.mockClear();

    act(() => {
      editorRef.current?.addEnvironmentVariable({
        name: 'API_ENDPOINT',
        value: 'https://api.example.com'
      });
    });

    const nextManifest = onChange.mock.calls.at(-1)?.[0];
    expect(nextManifest.spec.process.environment).toContainEqual({
      name: 'API_ENDPOINT',
      source: 'literal',
      value: 'https://api.example.com'
    });
  });
});
