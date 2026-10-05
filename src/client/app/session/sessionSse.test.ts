import { expect, it } from 'vitest';
import { sessionSseParser } from './sessionSse';
it('accepts CRLF boundaries split between reads, multiline data, and multiple frames', () => {
  const data: string[] = [];
  const feed = sessionSseParser((value) => data.push(value));
  feed('event: session\r');
  feed('\ndata: {"kind":\r\ndata: "heartbeat"}\r\n\r');
  expect(data).toEqual([]);
  feed('\nevent: session\ndata: {"kind":"preview"}\n\n');
  expect(data.map((value) => JSON.parse(value).kind)).toEqual(['heartbeat', 'preview']);
});
it('ignores comments and incomplete frames without dropping their following bytes', () => {
  const data: string[] = [];
  const feed = sessionSseParser((value) => data.push(value));
  feed(': ping\n\nevent: session\ndata: {"delta":"你');
  expect(data).toEqual([]);
  feed('好"}\n\n');
  expect(JSON.parse(data[0]!).delta).toBe('你好');
});
