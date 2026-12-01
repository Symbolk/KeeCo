import type { ServerResponse } from 'node:http';

export interface MeetingModelReply {
  content?: string;
  page?: unknown;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export function meetingToolResultJson(content: string | readonly { text?: string }[]): string;

export function meetingModelReply(
  body: {
    stream?: boolean;
    messages?: readonly unknown[];
    tools?: readonly unknown[];
  },
  labels?: { chat?: string; notes?: string }
): MeetingModelReply;

export function sendMeetingModelReply(
  response: ServerResponse,
  body: { stream?: boolean; [key: string]: unknown },
  message: MeetingModelReply,
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
): void;
