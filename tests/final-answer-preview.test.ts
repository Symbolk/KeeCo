import { expect, it } from 'vitest';
import { FinalAnswerPreview } from '../packages/execution-plane/src/harness/final-answer-preview.js';

it.each([1, 2, 7, 8192])('decodes a final summary across %i-character argument chunks', (size) => {
  const parser = new FinalAnswerPreview();
  const text = '标题\n"上海"\\报告😀';
  const json =
    '{"status":"blocked","summary":"标题\\n\\"上海\\"\\\\报告\\ud83d\\ude00","completedStepIndexes":[0]}';
  let result = '';
  for (let i = 0; i < json.length; i += size) result += parser.push(json.slice(i, i + size));
  expect(result).toBe(text);
});
it('excludes nested metadata, property names, and subsequent arguments', () => {
  const parser = new FinalAnswerPreview();
  expect(
    parser.push(
      '{"goalCompletion":{"summary":"internal","criteria":[{"summary":"private"}]},"summary":"Visible'
    )
  ).toBe('Visible');
  expect(parser.push(' answer","completedStepIndexes":[0]}')).toBe(' answer');
  expect(parser.push('{"summary":"second"}')).toBe('');
});
it('withholds incomplete escapes and surrogate pairs until the next chunk', () => {
  const parser = new FinalAnswerPreview();
  expect(parser.push('{"summary":"ok\\u4e')).toBe('ok');
  expect(parser.push('0a\\ud83d')).toBe('上');
  expect(parser.push('\\ude00"}')).toBe('😀');
});
it('does not project non-string summaries or an unbounded argument stream', () => {
  expect(new FinalAnswerPreview().push('{"summary":{"text":"hidden"}}')).toBe('');
  expect(new FinalAnswerPreview().push('[{"summary":"hidden"}]')).toBe('');
  const parser = new FinalAnswerPreview();
  expect(parser.push(' '.repeat(262145))).toBe('');
  expect(parser.push('{"summary":"too late"}')).toBe('');
});
