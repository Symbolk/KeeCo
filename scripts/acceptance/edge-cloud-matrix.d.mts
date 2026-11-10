/**
 * Types for the acceptance matrix runner (A05). Declarations only: the runner
 * stays a plain `.mjs` script executable without a build step.
 */

export type MatrixKind = 'test' | 'scenario' | 'manual' | 'blocked';

export interface MatrixItem {
  id: string;
  title: string;
  owner: string;
  kind: MatrixKind;
  command?: string[];
  timeoutMs?: number;
  requires?: string[];
  blocker?: string;
}

export interface MatrixFile {
  version: number;
  items: MatrixItem[];
}

export declare function validateMatrix(matrix: unknown): string[];

export declare function expectedAcceptanceIds(): string[];

export declare function missingAcceptanceIds(items: ReadonlyArray<{ id: string }>): string[];

export declare function missingSupplementIds(items: ReadonlyArray<{ id: string }>): string[];

export declare function unguardedSupplementIds(items: ReadonlyArray<{ id: string }>): string[];

export declare function selectItems<T extends { id: string }>(
  items: T[],
  only: string[] | null
): T[];

export declare function skippedTestCount(output: unknown): number;
