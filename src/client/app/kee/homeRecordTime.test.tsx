import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { HomeTime, parseHomeRecordTime } from './homeRecordTime';

const dayFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  day: 'numeric',
  weekday: 'long'
});

it('returns a Date only for parseable timestamps', () => {
  expect(parseHomeRecordTime(undefined)).toBeNull();
  expect(parseHomeRecordTime('')).toBeNull();
  expect(parseHomeRecordTime(' ')).toBeNull();
  expect(parseHomeRecordTime('not-a-date')).toBeNull();
  expect(parseHomeRecordTime('2026-13-45')).toBeNull();
  expect(parseHomeRecordTime('2026-01-12T09:00:00.000Z')?.toISOString()).toBe(
    '2026-01-12T09:00:00.000Z'
  );
});

it('makes the "time not recorded" fallback reachable', () => {
  const value = 'not-a-date';
  // Old code: `const date = row.time ? new Date(row.time) : null` yields an
  // Invalid Date (truthy), so `date ? journalDay.format(date) : '时间未留存'`
  // always took the throwing branch and the fallback was unreachable.
  const oldDate = value ? new Date(value) : null;
  expect(!!oldDate).toBe(true);
  expect(() => (oldDate ? dayFormat.format(oldDate) : '时间未留存')).toThrow(RangeError);
  const date = parseHomeRecordTime(value);
  expect(date ? dayFormat.format(date) : '时间未留存').toBe('时间未留存');
});

it('renders a valid timestamp and skips a malformed one', () => {
  const html = renderToStaticMarkup(
    <HomeTime value="2026-01-12T09:00:00.000Z" formatter={dayFormat} />
  );
  expect(html).toContain('dateTime="2026-01-12T09:00:00.000Z"');
  expect(html).toContain(dayFormat.format(new Date('2026-01-12T09:00:00.000Z')));
  const malformed = renderToStaticMarkup(<HomeTime value="not-a-date" formatter={dayFormat} />);
  expect(malformed).not.toContain('<time');
  expect(renderToStaticMarkup(<HomeTime value={undefined} formatter={dayFormat} />)).not.toContain(
    '<time'
  );
});
