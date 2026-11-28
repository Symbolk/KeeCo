import { useLayoutEffect, useRef, useState } from 'react';
import type { DocxBlock } from '@keeco/shared/api/types/office';

type WritingFrame = { version: number; blockId: string; visible?: number };

function samePresentation(before: DocxBlock, after: DocxBlock) {
  return (
    before.text === after.text &&
    before.style === after.style &&
    JSON.stringify(before.format) === JSON.stringify(after.format) &&
    JSON.stringify(before.runs) === JSON.stringify(after.runs)
  );
}

/** Reveal only text from a committed revision, bounded independently of model latency. */
export function useOfficeWordWriting(
  blocks: readonly DocxBlock[],
  version: number,
  live: boolean,
  following: boolean
) {
  const previous = useRef<{ version: number; blocks: readonly DocxBlock[] } | undefined>(undefined);
  const followingAtCommit = useRef(following);
  followingAtCommit.current = following;
  const [frame, setFrame] = useState<WritingFrame>();
  useLayoutEffect(() => {
    if (!live) return;
    const base = previous.current;
    if (base?.version === version) return;
    previous.current = { version, blocks };
    const paragraphs = blocks.filter(
      (block) => block.type === 'paragraph' || block.type === 'cell'
    );
    const old = new Map(base?.blocks.map((block) => [block.blockId, block]));
    const target =
      paragraphs.findLast((block) => {
        const before = old.get(block.blockId);
        return !before || !samePresentation(before, block);
      }) ?? paragraphs.at(-1);
    if (!target) {
      setFrame(undefined);
      return;
    }
    const anchor = { version, blockId: target.blockId };
    const before = old.get(target.blockId)?.text ?? '';
    const after = target.text ?? '';
    const from = [...before].length;
    const to = [...after].length;
    if (
      !base ||
      !followingAtCommit.current ||
      target.images?.length ||
      !after.startsWith(before) ||
      to <= from ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setFrame(anchor);
      return;
    }
    const duration = Math.min(760, Math.max(160, (to - from) * 4));
    const start = performance.now();
    let tick = 0;
    let lastPaint = start;
    setFrame({ ...anchor, visible: Math.min(to, from + 1) });
    const reveal = (now: number) => {
      if (now - start >= duration) {
        setFrame(anchor);
        return;
      }
      if (now - lastPaint >= 32) {
        setFrame({
          ...anchor,
          visible: from + Math.max(1, Math.floor(((to - from) * (now - start)) / duration))
        });
        lastPaint = now;
      }
      tick = requestAnimationFrame(reveal);
    };
    tick = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(tick);
  }, [blocks, version, live]);
  return live && frame?.version === version ? frame : undefined;
}

export function officeWordVisibleText(block: DocxBlock, count?: number): DocxBlock {
  if (count === undefined || !block.text) return block;
  let remaining = count;
  const runs = block.runs?.flatMap((run) => {
    if (remaining <= 0) return [];
    const points = [...run.text];
    const text = points.slice(0, remaining).join('');
    remaining -= points.length;
    return [{ ...run, text }];
  });
  return { ...block, text: [...block.text].slice(0, count).join(''), ...(runs ? { runs } : {}) };
}
