import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef, useState } from 'react';
import { Button, Popover, Tooltip } from '@keeco/components/basic';
import { ChevronDown, Shapes } from 'lucide-react';
import { officeShapeCatalog } from './officeShapeCatalog';
import { OfficeShapePreview } from './OfficeShapePreview';

/** Opens the catalog only. Shape insertion is deliberately not wired yet. */
export function OfficeShapeGallery({ inline = false }: { inline?: boolean }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState<Record<string, number>>({});
  return (
    <Popover
      destroyOnHidden
      trigger="click"
      placement="bottomLeft"
      open={open}
      onOpenChange={setOpen}
      content={
        <div
          className="office-shape-gallery"
          role="region"
          aria-label={interfaceCopy('形状库')}
          tabIndex={0}
          onKeyDownCapture={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          {officeShapeCatalog.map((category) => (
            <section key={category.label} aria-label={interfaceCopy(category.label)}>
              <h3>{interfaceCopy(category.label)}</h3>
              <div className="office-shape-grid">
                {category.items.map(({ preset, label }, index) => (
                  <Tooltip
                    key={preset}
                    title={interfaceCopy('{{v0}} · 此功能暂未接入', { v0: label })}
                  >
                    <span
                      tabIndex={(focused[category.label] ?? 0) === index ? 0 : -1}
                      aria-label={interfaceCopy('{{v0}} · 此功能暂未接入', { v0: label })}
                      onKeyDown={(event) => {
                        const count = category.items.length;
                        const next =
                          event.key === 'ArrowRight'
                            ? Math.min(index + 1, count - 1)
                            : event.key === 'ArrowLeft'
                              ? Math.max(index - 1, 0)
                              : event.key === 'ArrowDown'
                                ? Math.min(index + 9, count - 1)
                                : event.key === 'ArrowUp'
                                  ? Math.max(index - 9, 0)
                                  : event.key === 'Home'
                                    ? 0
                                    : event.key === 'End'
                                      ? count - 1
                                      : undefined;
                        if (next === undefined) return;
                        event.preventDefault();
                        setFocused((value) => ({ ...value, [category.label]: next }));
                        (
                          event.currentTarget.parentElement?.children.item(
                            next
                          ) as HTMLElement | null
                        )?.focus();
                      }}
                    >
                      <Button type="text" size="small" disabled aria-label={interfaceCopy(label)}>
                        <OfficeShapePreview preset={preset} />
                      </Button>
                    </span>
                  </Tooltip>
                ))}
              </div>
            </section>
          ))}
        </div>
      }
    >
      <Button
        ref={trigger}
        type="text"
        className={inline ? 'office-shape-inline' : 'office-ppt-command'}
        aria-label={interfaceCopy('形状')}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
      >
        <Shapes size={inline ? 15 : 18} aria-hidden />
        <span>{interfaceCopy('形状')}</span>
        <ChevronDown
          className={inline ? undefined : 'office-ppt-command-arrow'}
          size={10}
          aria-hidden
        />
      </Button>
    </Popover>
  );
}
