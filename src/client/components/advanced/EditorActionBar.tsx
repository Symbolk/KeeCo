import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type PropsWithChildren
} from 'react';
import './EditorActionBar.css';

/** Stable toolbar host shared by workspace tabs; empty hosts take no space. */
export const EditorActionBar = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function EditorActionBar({ className, ...props }, ref) {
    const element = useRef<HTMLDivElement>(null);
    const [populated, setPopulated] = useState(false);
    useImperativeHandle(ref, () => element.current!, []);
    useLayoutEffect(() => {
      const host = element.current;
      if (!host) return;
      const update = () => setPopulated(host.childElementCount > 0);
      update();
      const observer = new MutationObserver(update);
      observer.observe(host, { childList: true });
      return () => observer.disconnect();
    }, []);
    return (
      <div
        {...props}
        ref={element}
        hidden={props.hidden || !populated}
        role="toolbar"
        className={['keeco-editor-action-bar', className].filter(Boolean).join(' ')}
      />
    );
  }
);

export function EditorActionGroup({
  children,
  priority = 'primary'
}: PropsWithChildren<{ priority?: 'primary' | 'secondary' }>) {
  return (
    <span className="keeco-editor-action-group" data-priority={priority}>
      {children}
    </span>
  );
}
