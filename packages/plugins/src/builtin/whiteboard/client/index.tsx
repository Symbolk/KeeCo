import { Context, Service } from '@keeco/cordis';
import { Component, Suspense, lazy, type ReactNode } from 'react';
import type { WhiteboardEditorProps } from './Editor';
export type { WhiteboardEditorProps } from './Editor';

declare module '@keeco/cordis' {
  interface Context {
    whiteboardUI: WhiteboardUIRegistry;
  }
}
export class WhiteboardUIRegistry extends Service {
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
        return () => {
          registry.load = undefined;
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
      <p role="alert">白板加载失败：{this.state.error}。其他会话功能仍可使用。</p>
    ) : (
      this.props.children
    );
  }
}
export function WhiteboardSurface(props: WhiteboardEditorProps) {
  return (
    <WhiteboardBoundary key={props.boardId ?? 'library'}>
      <Suspense fallback={<p role="status">正在加载白板…</p>}>
        <Editor key={props.boardId ?? 'library'} {...props} />
      </Suspense>
    </WhiteboardBoundary>
  );
}
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void runtime?.then((r) => r.dispose());
  });
