import { App } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SandboxRuntimePackageImageInspection } from '@keeco/shared/api';
import { OciImageSelectionStep } from './OciImageSelectionStep';

const digest = `sha256:${'a'.repeat(64)}`;

const inspection: SandboxRuntimePackageImageInspection = {
  requestedReference: 'registry.example.com/app:latest',
  resolvedImageRef: `registry.example.com/app@${digest}`,
  digest,
  architecture: 'amd64',
  os: 'linux',
  metadata: {
    manifestMediaType: 'application/vnd.oci.image.manifest.v1+json',
    manifestSizeBytes: 640,
    artifactType: 'OCI Image',
    config: {
      digest,
      mediaType: 'application/vnd.oci.image.config.v1+json',
      sizeBytes: 120
    },
    layers: [
      {
        position: 1,
        digest,
        mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip',
        sizeBytes: 1024
      }
    ],
    compressedLayerSizeBytes: 14 * 1024 * 1024 * 1024,
    totalDescriptorSizeBytes: 1144,
    labelCount: 0,
    annotationCount: 0,
    historyEntryCount: 1,
    createdAt: '',
    author: '',
    variant: '',
    osVersion: ''
  },
  config: {
    exposedPorts: [],
    env: [],
    entrypoint: [],
    cmd: [],
    workingDir: '',
    user: '',
    stopSignal: '',
    volumes: [],
    labels: {}
  },
  suggestions: {
    image: { ref: `registry.example.com/app@${digest}` },
    process: {
      entrypoint: [],
      arguments: [],
      workingDirectory: '',
      environment: []
    },
    services: [],
    lifecycle: { stopSignal: '' },
    environments: []
  }
};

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

function renderStep(props: Partial<Parameters<typeof OciImageSelectionStep>[0]> = {}) {
  return render(
    <App>
      <OciImageSelectionStep
        initialSource="public_registry"
        onBack={vi.fn()}
        onSubmit={vi.fn()}
        {...props}
      />
    </App>
  );
}

describe('OciImageSelectionStep', () => {
  it('does not show the source heading or pinned-image banner', () => {
    renderStep({ agentExists: true, inspection });

    expect(screen.queryByText('来源信息')).toBeNull();
    expect(screen.queryByText('镜像已固定，可以配置运行方式')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: '镜像来源' })).toBeTruthy();
  });

  it('keeps inspection details off the page until the drawer opens', () => {
    renderStep({ agentExists: true, inspection, onContinue: vi.fn() });

    expect(screen.getByRole('button', { name: '解析详情' })).toBeTruthy();
    expect(screen.queryByText('解析概览')).toBeNull();
    expect(screen.queryByText('目标平台')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '解析详情' }));

    expect(screen.getByRole('dialog', { name: '解析详情' })).toBeTruthy();
    expect(screen.getByText('解析概览')).toBeTruthy();
    expect(screen.getByText('目标平台')).toBeTruthy();
    expect(screen.getByText('linux/amd64')).toBeTruthy();
    expect(screen.getByText('OCI Image')).toBeTruthy();
  });

  it('switches registry fields without inviting the site login password to autofill', () => {
    renderStep();
    fireEvent.click(screen.getByRole('radio', { name: '私网镜像' }));
    expect(screen.getByPlaceholderText('镜像仓库用户名').getAttribute('autocomplete')).toBe('off');
    expect(screen.getByPlaceholderText('密码或 Token').getAttribute('autocomplete')).toBe(
      'new-password'
    );
    expect(screen.getByText('需要用户名与访问令牌')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Docker 压缩包' }));
    expect(screen.queryByPlaceholderText('密码或 Token')).toBeNull();
    expect(screen.getByText('选择或拖入 docker load 可用的 .tar.gz')).toBeTruthy();
  });

  it('hides the inspection button before an image is parsed', () => {
    renderStep();

    expect(screen.queryByRole('button', { name: '解析详情' })).toBeNull();
  });
});
