export type PptAlignBounds = { xEmu: number; yEmu: number; cxEmu: number; cyEmu: number };
export type PptAlignKind =
  | 'left'
  | 'center'
  | 'right'
  | 'top'
  | 'middle'
  | 'bottom'
  | 'distribute-horizontal'
  | 'distribute-vertical';

/**
 * Return the aligned bounds for the object at `index` against the selection's
 * bounding box. Alignment is a pure geometry rewrite: sizes never change and
 * the reference is the union of every selected object, matching PowerPoint.
 * Distribution keeps the outermost two objects fixed and spaces the rest by
 * equal gaps so the group's extent does not drift.
 */
export function pptAlignBounds(
  members: readonly PptAlignBounds[],
  index: number,
  kind: PptAlignKind
): PptAlignBounds {
  const member = members[index]!;
  if (members.length < 2) return member;
  const minX = Math.min(...members.map((item) => item.xEmu));
  const minY = Math.min(...members.map((item) => item.yEmu));
  const maxX = Math.max(...members.map((item) => item.xEmu + item.cxEmu));
  const maxY = Math.max(...members.map((item) => item.yEmu + item.cyEmu));
  switch (kind) {
    case 'left':
      return { ...member, xEmu: minX };
    case 'center':
      return { ...member, xEmu: minX + Math.round((maxX - minX - member.cxEmu) / 2) };
    case 'right':
      return { ...member, xEmu: maxX - member.cxEmu };
    case 'top':
      return { ...member, yEmu: minY };
    case 'middle':
      return { ...member, yEmu: minY + Math.round((maxY - minY - member.cyEmu) / 2) };
    case 'bottom':
      return { ...member, yEmu: maxY - member.cyEmu };
    case 'distribute-horizontal':
      return { ...member, xEmu: distributedStart(members, index, 'xEmu', 'cxEmu') };
    case 'distribute-vertical':
      return { ...member, yEmu: distributedStart(members, index, 'yEmu', 'cyEmu') };
  }
}

/** Equal-gap distribution along one axis; the two extreme members are anchors. */
function distributedStart(
  members: readonly PptAlignBounds[],
  index: number,
  startKey: 'xEmu' | 'yEmu',
  sizeKey: 'cxEmu' | 'cyEmu'
): number {
  const ordered = members.map((item, original) => ({ item, original }));
  ordered.sort((a, b) => a.item[startKey] - b.item[startKey]);
  const first = ordered[0]!.item;
  const last = ordered.at(-1)!.item;
  const spanStart = first[startKey];
  const spanEnd = last[startKey] + last[sizeKey];
  const occupied = members.reduce((sum, item) => sum + item[sizeKey], 0);
  const gap = (spanEnd - spanStart - occupied) / (members.length - 1);
  let cursor = spanStart;
  for (const { item, original } of ordered) {
    if (original === index) return Math.round(cursor);
    cursor += item[sizeKey] + gap;
  }
  return members[index]![startKey];
}
