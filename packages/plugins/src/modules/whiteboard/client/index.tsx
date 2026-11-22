import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Context, Service } from '@keeco/cordis';
import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { Pencil } from 'lucide-react';
import { Modal } from '@keeco/components/basic';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { useHostFeature } from '@keeco/shared/host/useHostFeature';
import type { AgentInputComposerCommand } from '@keeco/components/advanced/AgentInputComposer';
import type { WhiteboardEditorProps } from './Editor';
import type { WhiteboardLibraryPosition } from './library';
export type { WhiteboardEditorProps } from './Editor';

declare module '@keeco/cordis' {
  interface Context {
    whiteboardUI: WhiteboardUIRegistry;
  }
}
export class WhiteboardUIRegistry extends Service {
  commands: readonly {
    id: string;
    command: string;
    name: string;
    description: string;
  }[] = [];
  load?: () => Promise<typeof import('./Editor')>;
  constructor(ctx: Context) {
    super(ctx, 'whiteboardUI');
  }
}
export async function createWhiteboardUI() {
  const root = new Context();
  const registry = new WhiteboardUIRegistry(root);
  const fiber = root.plugin({
    name: 'keeco-whiteboard-ui',
    inject: ['whiteboardUI'],
    apply(ctx: Context) {
      ctx.effect(() => {
        registry.load = () => import('./Editor');
        registry.commands = [
          {
            id: 'whiteboard',
            command: '/whiteboard',
            name: '白板',
            description: '绘制草图'
          }
        ];
        return () => {
          registry.load = undefined;
          registry.commands = [];
        };
      });
    }
  });
  await fiber;
  return { version: '0.1.0', registry, dispose: () => fiber.dispose() };
}
let runtime: ReturnType<typeof createWhiteboardUI> | undefined;
const Editor = lazy(async () => {
  const current = await (runtime ??= createWhiteboardUI());
  if (!current.registry.load) throw new Error('白板插件暂不可用。');
  return current.registry.load();
});
class WhiteboardBoundary extends Component<{ children: ReactNode }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? (
      <StatusNotice as="p" tone="error" role="alert">
        白板加载失败：{this.state.error}。其他会话功能仍可使用。
      </StatusNotice>
    ) : (
      this.props.children
    );
  }
}
export function WhiteboardSurface(props: WhiteboardEditorProps) {
  const libraryPosition = useRef<WhiteboardLibraryPosition>({ pages: 1, scrollTop: 0 });
  return (
    <WhiteboardBoundary key={props.boardId ?? 'library'}>
      <Suspense
        fallback={
          <StatusNotice as="p" tone="loading" role="status">
            正在加载白板…
          </StatusNotice>
        }
      >
        <Editor
          key={props.boardId ?? 'library'}
          {...props}
          libraryPosition={props.libraryPosition ?? libraryPosition}
        />
      </Suspense>
    </WhiteboardBoundary>
  );
}

/** Composer hosts share the same editor and its unsaved-work guard. */
export function WhiteboardDialog({
  boardId,
  sessionId,
  onAsk,
  onClose
}: {
  boardId?: string;
  sessionId?: string;
  onAsk: WhiteboardEditorProps['onAsk'];
  onClose: () => void;
}) {
  const [currentId, setCurrentId] = useState(boardId);
  const guard = useRef<(() => boolean | Promise<boolean>) | undefined>(undefined);
  const registerGuard = useCallback<WhiteboardEditorProps['registerGuard']>((_key, next) => {
    guard.current = next;
  }, []);
  return (
    <Modal
      open
      title="白板"
      overlaySize="square"
      bodyLayout="canvas"
      headerHidden
      centered
      transitionName=""
      maskTransitionName=""
      footer={null}
      destroyOnHidden
      mask={{ closable: false }}
      onCancel={() => {
        void Promise.resolve(guard.current?.() ?? true).then((allow) => {
          if (allow) onClose();
        });
      }}
    >
      <WhiteboardSurface
        boardId={currentId}
        sessionId={sessionId}
        tabKey="whiteboard-dialog"
        presentation="dialog"
        registerGuard={registerGuard}
        onOpen={(id) => setCurrentId(id)}
        onAsk={(text, files, attachmentIds) => {
          onAsk(text, files, attachmentIds);
          onClose();
        }}
      />
    </Modal>
  );
}
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void runtime?.then((r) => r.dispose());
  });

/** The UI plugin owns its input contributions; the host only supplies workspace navigation. */
export function useWhiteboardCommands({
  enabled: requestedEnabled,
  scope,
  onOpen,
  onError
}: {
  enabled: boolean;
  scope: string;
  onOpen: (board?: { id: string; title: string }) => void;
  onError: (message: string) => void;
}) {
  const enabled = useHostFeature('whiteboards') && requestedEnabled;
  const [registry, setRegistry] = useState<WhiteboardUIRegistry>();
  const [available, setAvailable] = useState(false);
  const [pending, setPending] = useState(false);
  const creating = useRef(false);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  useEffect(() => {
    let active = true;
    setAvailable(false);
    if (!enabled) return;
    const controller = new AbortController();
    void Promise.all([
      (runtime ??= createWhiteboardUI()),
      apiGet<{ available: boolean }>('/api/v1/whiteboards/capabilities', {
        signal: controller.signal
      })
    ])
      .then(([host, capability]) => {
        if (active) {
          setRegistry(host.registry);
          setAvailable(capability.available);
        }
      })
      .catch(() => {
        /* Unsupported backends contribute no drawing entry. */
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, scope]);
  const open = () => {
    if (!enabled || !available || !registry?.load || creating.current) return;
    creating.current = true;
    setPending(true);
    const startedIn = scope;
    void apiCommand<{ id: string; title: string }>('/api/v1/whiteboards', { title: '未命名白板' })
      .then((board) => {
        if (currentScope.current === startedIn) onOpen(board);
      })
      .catch((error) => {
        if (currentScope.current === startedIn)
          onError(error instanceof Error ? error.message : '白板创建失败，请重试。');
      })
      .finally(() => {
        creating.current = false;
        setPending(false);
      });
  };
  const commands: AgentInputComposerCommand[] =
    enabled && available
      ? (registry?.commands ?? []).map((definition) => ({
          ...definition,
          icon: Pencil,
          pending,
          pendingName: '正在打开…',
          disabled: pending,
          onExecute: open
        }))
      : [];
  return { available: enabled && available && Boolean(registry?.load), commands, open };
}
