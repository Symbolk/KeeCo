import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

// HTML is opened only from an authorized, pinned file revision, never from prose.
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'";

export function htmlArtifactDocument(source: string): string {
  // This prefix is parsed before any file content, including a hostile <head>.
  // Later CSP declarations may tighten this policy but cannot relax it.
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="referrer" content="no-referrer"><script>
addEventListener('error', function(event) {
  parent.postMessage({type:'keeco-html-error', message:String(event.message || '资源载入失败').slice(0,1000)}, '*');
});
addEventListener('unhandledrejection', function(event) {
  parent.postMessage({type:'keeco-html-error', message:String(event.reason).slice(0,1000)}, '*');
});
</script></head>${source}`;
}

/** Renders already-read file source in an isolated frame without network access. */
export function HtmlArtifactFrame({
  source,
  name,
  onFailure
}: {
  source: string;
  name: string;
  onFailure?: (message: string) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [runtimeError, setRuntimeError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const srcDoc = useMemo(() => htmlArtifactDocument(source), [source]);
  useEffect(() => {
    setRuntimeError('');
  }, [source]);
  // The renderer sends readiness once, so listen before the browser can deliver it.
  useLayoutEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'keeco-html-ready') {
        // The renderer has an opaque sandbox origin; '*' is required, and
        // delivery is restricted to this exact child window.
        frame.current?.contentWindow?.postMessage({ type: 'keeco-html-source', html: srcDoc }, '*');
        return;
      }
      if (event.data?.type !== 'keeco-html-error' || typeof event.data.message !== 'string') return;
      setRuntimeError(event.data.message.slice(0, 1000));
      onFailure?.('网页运行失败，无法渲染。');
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onFailure, srcDoc]);
  return (
    <div className="sess-artifact-frame">
      {runtimeError ? (
        <StatusNotice as="p" tone="error" role="alert" className="sess-artifact-frame-error">
          {interfaceCopy('网页运行出错：')}
          {runtimeError}
        </StatusNotice>
      ) : null}
      <iframe
        key={source}
        ref={frame}
        title={interfaceCopy('网页预览：{{v0}}', { v0: name })}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        src="/api/self/v1/files/render-html"
      />
    </div>
  );
}
