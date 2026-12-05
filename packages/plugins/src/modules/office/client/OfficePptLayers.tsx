import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, Popover } from '@keeco/components/basic';
import { Layers } from 'lucide-react';
import { useState } from 'react';
import type { OfficeElement } from '@keeco/shared/api/types/office';

/**
 * The 全部图层 pane lists every top-level object on the slide in paint order,
 * top-most first, so an object hidden under another can be picked directly.
 * Selecting a row is a selection gesture only; it never edits the file.
 */
export function OfficePptLayers({
  elements,
  selectedIds,
  onSelect,
  disabled = false
}: {
  elements: OfficeElement[];
  selectedIds: string[];
  onSelect: (element: OfficeElement, mode: 'replace' | 'toggle') => void;
  disabled?: boolean;
}) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  // The document paints earlier elements first, so the last one sits on top.
  const ordered = [...elements].reverse();
  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      open={open}
      onOpenChange={setOpen}
      content={
        <div className="office-ppt-layers" role="group" aria-label={interfaceCopy('幻灯片图层')}>
          {ordered.length ? (
            ordered.map((element) => {
              const selected = selectedIds.includes(element.elementId);
              return (
                <Button
                  key={element.elementId}
                  type="text"
                  className="office-ppt-layers-row"
                  aria-pressed={selected}
                  aria-label={interfaceCopy('选择图层 {{v0}}', {
                    v0: element.name || element.text.slice(0, 32) || element.kind
                  })}
                  onClick={(event) =>
                    onSelect(element, event.metaKey || event.ctrlKey ? 'toggle' : 'replace')
                  }
                >
                  <Layers size={13} aria-hidden />
                  <span>
                    {element.name ||
                      element.text.slice(0, 32) ||
                      (element.kind === 'picture' ? interfaceCopy('图片') : interfaceCopy('图形'))}
                  </span>
                </Button>
              );
            })
          ) : (
            <span className="office-ppt-layers-empty">{interfaceCopy('本页没有对象')}</span>
          )}
        </div>
      }
    >
      <Button
        type="text"
        disabled={disabled}
        aria-label={interfaceCopy('全部图层')}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
      >
        <Layers size={15} aria-hidden />
        <span>{interfaceCopy('全部图层')}</span>
      </Button>
    </Popover>
  );
}
