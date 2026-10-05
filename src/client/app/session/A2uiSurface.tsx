import { useEffect, useRef, useState } from 'react';
import { A2uiSurface as A2uiElement, basicCatalog, type LitComponentApi } from '@a2ui/lit/v0_9';
import { A2uiMessageSchema, MessageProcessor } from '@a2ui/web_core/v0_9';
import { sessionA2uiCatalog } from './A2uiChart';

/** Render the submitted protocol stream with the upstream renderer, not a
 * parallel implementation. A component event can only use a server-admitted action. */
export default function A2uiSurface({
  jsonl,
  storageKey,
  onAction
}: {
  jsonl: string;
  storageKey?: string;
  onAction: (name: string, context: Record<string, unknown>) => void | Promise<void>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const action = useRef(onAction);
  action.current = onAction;
  const [error, setError] = useState<string>();
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const processor = new MessageProcessor<LitComponentApi>(
      [basicCatalog, sessionA2uiCatalog],
      (event) => action.current(event.name, event.context)
    );
    setError(undefined);
    const subscriptions: { unsubscribe(): void }[] = [];
    try {
      processor.processMessages(
        jsonl
          .split(/\r?\n/)
          .filter((line) => line.trim())
          .map((line) => A2uiMessageSchema.parse(JSON.parse(line)))
      );
      if (processor.getSurfaces().size === 0) throw new Error('A2UI has no remaining surface.');
      // History can contain streams admitted before final-state validation.
      // Validate every surface before appending any of them to avoid partial UI.
      for (const surface of processor.getSurfaces().values()) {
        surface.componentsModel.validateTopology({
          allowMissingRoot: false,
          allowDanglingReferences: false,
          allowOrphanComponents: false
        });
      }
      for (const surface of processor.getSurfaces().values()) {
        const key = storageKey ? `${storageKey}:${surface.id}` : undefined;
        if (key) {
          try {
            const saved = JSON.parse(window.sessionStorage.getItem(key) ?? 'null') as {
              jsonl?: string;
              data?: unknown;
            } | null;
            if (
              saved?.jsonl === jsonl &&
              saved.data &&
              typeof saved.data === 'object' &&
              !Array.isArray(saved.data)
            ) {
              surface.dataModel.set('/', saved.data);
            }
          } catch {
            /* An unavailable or stale draft never prevents rendering. */
          }
          subscriptions.push(
            surface.dataModel.subscribe('/', (data) => {
              try {
                window.sessionStorage.setItem(key, JSON.stringify({ jsonl, data }));
              } catch {
                /* The in-memory draft remains editable. */
              }
            })
          );
        }
        const view = new A2uiElement();
        view.surface = surface;
        element.append(view);
      }
    } catch (cause) {
      console.warn('A2UI surface failed to render', cause);
      setError('界面暂时无法显示，请刷新后重试。');
    }
    return () => {
      element.replaceChildren();
      subscriptions.forEach((subscription) => subscription.unsubscribe());
      processor.dispose();
    };
  }, [jsonl, storageKey]);
  return (
    <div className="sess-a2ui" aria-label="A2UI 界面">
      <div ref={host} />
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
