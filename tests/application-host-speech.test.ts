import { describe, expect, it } from 'vitest';
import {
  formatApplicationSpeechCue,
  synthesizeApplicationSpeech
} from '../apps/api/src/application-host-speech.js';

describe('host speech subtitle boundary', () => {
  it('wraps long Chinese text without omitting narration', () => {
    const text = '这是一段没有空格的中文口播字幕需要完整显示在视频画面中并且不能裁掉文字';
    const cue = formatApplicationSpeechCue(text);
    expect(cue.split('\n').every((line) => Array.from(line).length <= 18)).toBe(true);
    expect(cue.replaceAll('\n', '')).toBe(text);
  });
  it('keeps mixed narration and prevents model text from adding subtitle control lines', () => {
    const cue = formatApplicationSpeechCue('AI 简报\n\n<b>报道</b>{\\an8}内容');
    expect(cue).not.toMatch(/[<>{}\\]/);
    expect(cue).not.toContain('\n\n');
    expect(cue).toContain('AI 简报');
  });
  it('requires an explicitly configured host speech backend', async () => {
    await expect(
      synthesizeApplicationSpeech(
        { segments: ['中文新闻'] },
        {
          configuration: {},
          signal: new AbortController().signal,
          assertCurrent: async () => {}
        }
      )
    ).rejects.toThrow('app_host_speech_unavailable');
  });
});
