export type SandboxManifestTabKey =
  'image' | 'declaration' | 'resources' | 'environment' | 'grants';

export interface ManifestPointerTarget {
  tab: SandboxManifestTabKey;
  /** Stable field label used by aria-labels / data-field attributes. */
  field: string;
  label: string;
}

/**
 * Map a validation JSON Pointer to the owning L0 tab and a field label.
 * Falls back to the declaration tab when the path is unrecognized.
 */
export function resolveManifestPointer(path: string | undefined): ManifestPointerTarget {
  const pointer = (path ?? '').trim();
  if (!pointer || pointer === '/') {
    return { tab: 'declaration', field: 'manifest', label: '清单' };
  }

  if (
    pointer.startsWith('/metadata') ||
    pointer.startsWith('/spec/image') ||
    pointer.startsWith('/spec/compatibility') ||
    pointer.startsWith('/spec/environments')
  ) {
    if (pointer.startsWith('/metadata/version')) {
      return { tab: 'image', field: 'metadata.version', label: '版本' };
    }
    if (pointer.startsWith('/metadata/displayName')) {
      return { tab: 'image', field: 'metadata.displayName', label: '显示名称' };
    }
    if (pointer.startsWith('/metadata/description')) {
      return { tab: 'image', field: 'metadata.description', label: '描述' };
    }
    if (pointer.startsWith('/metadata/key')) {
      return { tab: 'image', field: 'metadata.key', label: '包标识' };
    }
    if (pointer.startsWith('/spec/image/ref') || pointer === '/spec/image') {
      return { tab: 'image', field: 'spec.image.ref', label: '镜像摘要' };
    }
    if (pointer.startsWith('/spec/compatibility')) {
      return { tab: 'image', field: 'spec.compatibility', label: '兼容性' };
    }
    if (pointer.startsWith('/spec/environments')) {
      return { tab: 'image', field: 'spec.environments', label: '运行环境' };
    }
    return { tab: 'image', field: 'image', label: '镜像' };
  }

  if (pointer.startsWith('/spec/resources') || pointer.startsWith('/spec/security')) {
    if (pointer.startsWith('/spec/resources')) {
      return { tab: 'resources', field: 'spec.resources', label: '资源' };
    }
    return { tab: 'resources', field: 'spec.security', label: '安全' };
  }

  if (
    pointer.startsWith('/spec/process/environment') ||
    pointer.startsWith('/spec/operatorConfig')
  ) {
    if (pointer.startsWith('/spec/process/environment')) {
      return { tab: 'environment', field: 'spec.process.environment', label: '环境变量' };
    }
    return { tab: 'environment', field: 'spec.operatorConfig', label: '运维参数声明' };
  }

  if (
    pointer.startsWith('/spec/process') ||
    pointer.startsWith('/spec/services') ||
    pointer.startsWith('/spec/storage') ||
    pointer.startsWith('/spec/initialization') ||
    pointer.startsWith('/spec/configProjection') ||
    pointer.startsWith('/spec/lifecycle') ||
    pointer.startsWith('/spec/configuration') ||
    pointer.startsWith('/spec/modelEgress') ||
    pointer.startsWith('/spec/enhanced')
  ) {
    if (pointer.startsWith('/spec/process/entrypoint')) {
      return { tab: 'declaration', field: 'spec.process.entrypoint', label: '入口命令' };
    }
    if (pointer.startsWith('/spec/process/useImageDefaults')) {
      return {
        tab: 'declaration',
        field: 'spec.process.useImageDefaults',
        label: '使用镜像默认入口'
      };
    }
    if (pointer.startsWith('/spec/process/workingDirectory')) {
      return {
        tab: 'declaration',
        field: 'spec.process.workingDirectory',
        label: '工作目录'
      };
    }
    if (pointer.startsWith('/spec/services')) {
      return { tab: 'declaration', field: 'spec.services', label: '服务' };
    }
    if (pointer.startsWith('/spec/storage')) {
      return { tab: 'declaration', field: 'spec.storage', label: '存储' };
    }
    if (pointer.startsWith('/spec/initialization')) {
      return { tab: 'declaration', field: 'spec.initialization', label: '初始化' };
    }
    if (pointer.startsWith('/spec/configProjection')) {
      return { tab: 'declaration', field: 'spec.configProjection', label: '配置投影' };
    }
    if (pointer.startsWith('/spec/lifecycle')) {
      return { tab: 'declaration', field: 'spec.lifecycle', label: '生命周期' };
    }
    if (pointer.startsWith('/spec/configuration')) {
      return { tab: 'declaration', field: 'spec.configuration', label: '配置策略' };
    }
    if (pointer.startsWith('/spec/modelEgress')) {
      return { tab: 'declaration', field: 'spec.modelEgress', label: '模型出口' };
    }
    return { tab: 'declaration', field: 'declaration', label: '声明' };
  }

  return { tab: 'declaration', field: 'manifest', label: '清单' };
}
