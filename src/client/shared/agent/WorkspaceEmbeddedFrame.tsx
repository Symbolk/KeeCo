import { Alert, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { WORKSPACE_EMBEDDED_FRAME_POLICY, type ExperiencePresentationMode } from './experience';

export interface WorkspaceEmbeddedFrameProps {
  title: string;
  serviceName: string;
  stableUrl: string;
  embeddedUrl: string;
  presentation: ExperiencePresentationMode;
  onActivity?: () => void | Promise<unknown>;
}

/**
 * Closed presentation frame for ExperienceSpec surfaces. Only embeds
 * ServiceRoute-resolved same-origin relative targets — never arbitrary
 * absolute URLs injected from surface.path.
 *
 * Isolation model: allow-scripts without allow-same-origin so the framed
 * document cannot reach the parent DOM/cookies even on same-origin URLs.
 * CSP frame-src is enforced at the frontend nginx / TLS edge, not here.
 */
export function WorkspaceEmbeddedFrame({
  title,
  serviceName,
  stableUrl,
  embeddedUrl,
  presentation,
  onActivity
}: WorkspaceEmbeddedFrameProps) {
  const [ready, setReady] = useState(false);
  const reported = useRef(false);
  const src = embeddedUrl || stableUrl;

  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    void onActivity?.();
  }, [onActivity]);

  if (!src || !isAuthorizedFrameSrc(src)) {
    return (
      <Alert
        type="error"
        showIcon
        role="alert"
        title="嵌入目标不可用"
        description={`ServiceRoute “${serviceName}” 未提供可嵌入的授权目标。无法安全嵌入时不会回退到其他呈现。`}
      />
    );
  }

  return (
    <div
      role="region"
      aria-label={`${title}（${presentation}）`}
      tabIndex={0}
      data-workspace-frame-root="true"
      style={{ position: 'relative', width: '100%', minWidth: 0, minHeight: '60vh' }}
    >
      {!ready ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            zIndex: 1
          }}
        >
          <Spin description="正在连接服务…" />
        </div>
      ) : null}
      <iframe
        title={title}
        src={src}
        sandbox={WORKSPACE_EMBEDDED_FRAME_POLICY.sandbox}
        referrerPolicy={WORKSPACE_EMBEDDED_FRAME_POLICY.referrerPolicy}
        allow={WORKSPACE_EMBEDDED_FRAME_POLICY.iframeAllow}
        onLoad={() => setReady(true)}
        style={{
          width: '100%',
          minHeight: '60vh',
          border: 0,
          display: 'block',
          background: 'transparent'
        }}
      />
    </div>
  );
}

export function isAuthorizedFrameSrc(src: string): boolean {
  const value = src.trim();
  if (!value) return false;
  if (value.includes('?') || value.includes('#')) return false;
  if (value.startsWith('/')) {
    return (
      !value.startsWith('//') &&
      !value.includes('\\') &&
      !value.split('/').some((segment) => segment === '..' || segment === '.')
    );
  }
  return false;
}

export function assertSecureFrameSandbox(sandbox: string): boolean {
  const tokens = new Set(sandbox.trim().split(/\s+/).filter(Boolean));
  return !(tokens.has('allow-scripts') && tokens.has('allow-same-origin'));
}
