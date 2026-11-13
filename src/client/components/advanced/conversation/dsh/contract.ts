import type { ReactNode } from 'react';
/** Structural UI contract only. KeeCo owns the durable question and authorization. */
export interface QuestionDraftAnswer {
  selected: string[];
  custom: string;
  skipped: boolean;
}
export interface QuestionDraftProgress {
  index: number;
  drafts: QuestionDraftAnswer[];
  wait?: 'editing' | 'waiting';
}
export interface QuestionAnswer {
  answers: { id: string; selected: string[]; custom?: string }[];
}
export interface QuestionCardSnapshot {
  state: 'open' | 'continued';
  waitState: 'counting' | 'focused' | 'editing' | 'waiting' | 'continued';
  countdown: { remainingMs: number; running: boolean } | undefined;
  channel: 'waterfall' | 'rpc' | 'none';
  closed: boolean;
}
export interface PendingQuestion {
  key: string;
  questions: readonly {
    id: string;
    question: string;
    header?: string;
    detail?: string;
    multiSelect?: boolean;
    options?: { label: string; description?: string; preview?: ReactNode }[];
  }[];
  review: readonly QuestionAnswer['answers'][number][] | undefined;
  dismissal: 'hide' | 'cancel';
  snapshot(): QuestionCardSnapshot;
  liveKeys(): readonly string[];
  takeTime(): void;
  engage(): void;
  holdFocus(): void;
  releaseFocus(): void;
  answer(answer: QuestionAnswer): Promise<void>;
  dismiss(): Promise<void>;
}
export interface DraftState {
  progressByRequest: Record<string, QuestionDraftProgress>;
}
export interface QuestionComposerProps {
  matched: PendingQuestion;
  t(key: string, values?: Record<string, string | number>): string;
  useStore<T>(selector: (state: DraftState) => T): T;
  useQuestionCard<T>(key: string, selector: (snapshot: QuestionCardSnapshot | undefined) => T): T;
  actions: {
    replace(key: string, progress: QuestionDraftProgress): void;
    clear(key: string): void;
    prune(keep: readonly string[]): void;
  };
}
