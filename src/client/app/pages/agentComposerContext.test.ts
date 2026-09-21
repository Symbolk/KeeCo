import { describe, expect, it } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import {
  extractInputRequests,
  findComposerTrigger,
  matchCollaborationMemoryCompactCommand,
  replaceComposerTrigger
} from './agentComposerContext';

describe('findComposerTrigger', () => {
  it('recognizes @, /, and + as composer triggers', () => {
    expect(findComposerTrigger('@报')).toMatchObject({ kind: 'mention', query: '报', start: 0 });
    expect(findComposerTrigger('/日历')).toMatchObject({ kind: 'slash', query: '日历', start: 0 });
    expect(findComposerTrigger('+文件')).toMatchObject({ kind: 'plus', query: '文件', start: 0 });
  });

  it('only activates after the start of the value or whitespace', () => {
    expect(findComposerTrigger('1+1')).toBeUndefined();
    expect(findComposerTrigger('hello+world')).toBeUndefined();
    expect(findComposerTrigger('整理 +周')).toMatchObject({ kind: 'plus', query: '周', start: 3 });
  });

  it('replaces the active trigger without dropping the rest of the prompt', () => {
    expect(
      replaceComposerTrigger('整理 +周', findComposerTrigger('整理 +周')!, '@报告智能体')
    ).toBe('整理 @报告智能体 ');
  });
});

describe('matchCollaborationMemoryCompactCommand', () => {
  it('treats slash compact as a memory command instead of a chat prompt', () => {
    expect(matchCollaborationMemoryCompactCommand('/compact')).toBe(true);
    expect(matchCollaborationMemoryCompactCommand('/compact 压缩一下')).toBe(true);
    expect(matchCollaborationMemoryCompactCommand('/压缩')).toBe(true);
    expect(matchCollaborationMemoryCompactCommand('压缩一下')).toBe(false);
    expect(matchCollaborationMemoryCompactCommand('/compacting')).toBe(false);
  });
});

describe('extractInputRequests', () => {
  it('keeps only complete pending input projections', () => {
    const conversation = {
      inputRequests: [
        {
          type: 'input_request',
          status: 'pending',
          interactionId: 'input-safe-1',
          stepId: 'step-1',
          agentName: '会议助手',
          prompt: '请选择时间',
          options: ['现在'],
          expectedVersion: 2,
          deadline: '2026-08-21T12:00:00Z'
        },
        {
          type: 'input_request',
          status: 'answered',
          interactionId: 'stale'
        }
      ]
    } as unknown as CollaborationRunView;
    expect(extractInputRequests(conversation)).toEqual([conversation.inputRequests![0]]);
  });

  it('normalizes a legacy null option list without dropping structured host input', () => {
    const conversation = {
      inputRequests: [
        {
          type: 'input_request',
          status: 'pending',
          interactionId: 'host-input-safe-1',
          stepId: 'host',
          agentName: 'KeeCo',
          prompt: '```ask-human-help\n{}\n```',
          options: null,
          expectedVersion: 1,
          deadline: '2026-08-21T12:00:00Z'
        }
      ]
    } as unknown as CollaborationRunView;

    expect(extractInputRequests(conversation)).toEqual([
      expect.objectContaining({ interactionId: 'host-input-safe-1', options: [] })
    ]);
  });
});
