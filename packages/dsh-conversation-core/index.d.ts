/** KeeCo's typed boundary to the unmodified DSH runtime. Full source is in upstream/. */
export interface EventEntry {
  readonly type: 'event';
  readonly event: { readonly seq: number; readonly type: string; readonly data: unknown };
}
export interface ViewNode {
  readonly key: string;
  readonly kind: string;
  readonly id: string;
  readonly target: string;
  readonly data: unknown;
}
export class ConversationNodeAssembler {
  constructor(
    events: { entries(): readonly unknown[]; fallbackEntry(): undefined },
    views: { entries(): readonly unknown[] },
    groups?: unknown
  );
  replaceWindow(entries: readonly EventEntry[], hasMore: boolean): 'immediate';
  prepend(entries: readonly EventEntry[], hasMore: boolean): string;
  append(entry: EventEntry): 'none' | 'immediate' | 'animation-frame';
  activateTarget(target: string): boolean;
  flush(): boolean;
  snapshot(target: string): unknown;
}
export interface NodeReference {
  readonly kind: 'node';
  readonly key: string;
  readonly groupPart?: string;
}
export interface GroupReference {
  readonly kind: 'group';
  readonly key: string;
}
export interface ProcessData {
  readonly turn: number;
  readonly closed: boolean;
  readonly summary: {
    readonly counts: readonly { kind: string; count: number }[];
    readonly running?: string;
    readonly runningDetail: string;
    readonly preparing?: boolean;
  };
}
export interface GroupSnapshot {
  readonly key: string;
  readonly data: ProcessData;
  readonly members: readonly NodeReference[];
}
export interface GroupUpdate {
  readonly entries?: readonly (NodeReference | GroupReference)[];
  readonly groups:
    | { readonly kind: 'replace'; readonly snapshots: readonly GroupSnapshot[] }
    | {
        readonly kind: 'apply';
        readonly upserts: readonly GroupSnapshot[];
        readonly removes: readonly string[];
      };
}
export interface GroupInput {
  readonly kind: 'replace';
  readonly order: readonly string[];
  readonly readNode: (key: string) => unknown;
  readonly readTurn: (turn: number) => readonly string[];
  readonly readPosition: (
    key: string
  ) => { turn: number; previous: string | undefined; next: string | undefined } | undefined;
  readonly timeline: {
    turnOrder: readonly number[];
    turns: ReadonlyMap<number, { status: 'closed' | 'open' }>;
  };
}
export class ProcessState {
  accept(input: GroupInput): void;
  output(): GroupUpdate | null;
}
export const processGroupDefinition: unknown;
export class ConversationGroupStore {
  readonly entries: readonly (NodeReference | GroupReference)[];
  groupSource(key: string): {
    getSnapshot(): GroupSnapshot | undefined;
    subscribe(listener: () => void): () => void;
  };
  prepareAndInstall(update: GroupUpdate, read: (key: string) => ViewNode | undefined): void;
  publish(): void;
}

export interface PresentationPolicy {
  readonly foldCompletedTurns: boolean;
  readonly stepGrouping: 'collapsed' | 'history' | 'none';
  readonly liveProcessDetail: boolean;
  readonly settledReasoningPreview: boolean;
  readonly collapseTiming: 'completion' | 'next-input';
  readonly foldedReplies: 'all' | 'final';
}
export const DEFAULT_TRANSCRIPT_VIEW_MODE: 'detailed';
export function presentationPolicyFor(
  mode: 'compact' | 'standard' | 'detailed' | 'verbose',
  timing?: 'completion' | 'next-input',
  replies?: 'all' | 'final'
): PresentationPolicy;
export function processTitle(
  summary: ProcessData['summary'],
  translate: (key: string, values?: Record<string, string>) => string
): string;
