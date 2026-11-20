import { useId, useLayoutEffect, useMemo, useRef } from 'react';
import DOMPurify from 'dompurify';

/** Inline scene is shared by viewing and editing; editable text is never painted in HTML. */
export function OfficePptScene({
  svg,
  label,
  onClick
}: {
  svg: string;
  label: string;
  onClick: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scope = useId().replace(/[^a-z0-9]/gi, '');
  const safe = useMemo(() => {
    const clean = DOMPurify.sanitize(svg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      ADD_TAGS: ['image'],
      ADD_ATTR: ['xml:space'],
      FORBID_TAGS: ['style', 'foreignObject', 'a', 'animate', 'animateTransform', 'set'],
      FORBID_ATTR: ['style']
    });
    const parsed = new DOMParser().parseFromString(clean, 'image/svg+xml');
    const ids = new Map(
      [...parsed.querySelectorAll('[id]')].map((node) => [node.id, `${scope}-${node.id}`])
    );
    for (const node of parsed.querySelectorAll('*')) {
      for (const attribute of [...node.attributes]) {
        let value = attribute.value;
        // Apply the resource policy only to references: DOMPurify's global URI
        // override also rejects ordinary SVG transform and font attributes.
        if (
          (attribute.localName === 'href' &&
            !/^(?:data:image\/(?:png|jpeg|gif|webp|bmp|svg\+xml);base64,|#|\/(?!\/))/i.test(
              value
            )) ||
          (/url\s*\(/i.test(value) && !/^url\(#[^)]+\)$/.test(value))
        ) {
          node.removeAttributeNS(attribute.namespaceURI, attribute.localName);
          continue;
        }
        if (attribute.name === 'id') value = ids.get(value) ?? value;
        else {
          value = value.replace(/url\(#([^)]*)\)/g, (match, id: string) =>
            ids.has(id) ? `url(#${ids.get(id)})` : match
          );
          if (attribute.localName === 'href' && value.startsWith('#'))
            value = `#${ids.get(value.slice(1)) ?? value.slice(1)}`;
        }
        if (value !== attribute.value)
          node.setAttributeNS(attribute.namespaceURI, attribute.name, value);
      }
    }
    return new XMLSerializer().serializeToString(parsed.documentElement);
  }, [svg, scope]);
  useLayoutEffect(() => {
    if (ref.current) ref.current.innerHTML = safe;
  }, [safe]);
  return (
    <div
      ref={ref}
      className="office-preview-slide office-ppt-scene"
      role="img"
      aria-label={label}
      onClick={onClick}
    />
  );
}
