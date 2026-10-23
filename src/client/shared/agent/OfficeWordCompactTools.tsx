import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import { Button } from '@keeco/components/basic';
import { MoreHorizontal } from 'lucide-react';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

/** Wide compact chrome has a separate font overflow, before the paragraph tools. */
export function OfficeWordCompactTools({
  font,
  fontMore,
  paragraph
}: {
  font?: ReactNode;
  fontMore?: ReactNode;
  paragraph?: ReactNode;
}) {
  useInterfaceLanguage();
  return (
    <>
      {font ? (
        <div
          className="office-word-compact-font-tools"
          role="group"
          aria-label={interfaceCopy('常用文字格式')}
        >
          {font}
          <OfficeToolbarPopover
            placement="bottomRight"
            trigger={(open) => (
              <Button
                type="text"
                size="small"
                aria-label={interfaceCopy('更多文字格式')}
                title={interfaceCopy('更多文字格式')}
                aria-expanded={open}
                onMouseDown={(event) => event.preventDefault()}
              >
                <MoreHorizontal size={14} aria-hidden />
              </Button>
            )}
          >
            <div
              className="office-word-compact-font-more"
              role="group"
              aria-label={interfaceCopy('更多文字格式')}
              onMouseDown={(event) => {
                if ((event.target as HTMLElement).closest('button')) event.preventDefault();
              }}
            >
              {fontMore}
            </div>
          </OfficeToolbarPopover>
        </div>
      ) : null}
      {paragraph ? (
        <div
          className="office-word-compact-list-tools"
          role="group"
          aria-label={interfaceCopy('常用段落工具')}
        >
          {paragraph}
        </div>
      ) : null}
    </>
  );
}
