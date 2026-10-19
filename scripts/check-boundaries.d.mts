export interface BoundaryViolation {
  file: string;
  line: number;
  rule: string;
  message: string;
}

export interface BoundaryResult {
  violations: BoundaryViolation[];
  matchedKnown: string[];
  stats: {
    graphFiles: number;
    contractsClosure: number;
    clientClosure: number;
  };
  isNew: (violation: BoundaryViolation) => boolean;
}

export declare const KNOWN_VIOLATIONS: ReadonlyArray<{
  match: string;
  owner: string;
  reason: string;
}>;

export declare function runBoundaryCheck(
  rootDir: string,
  options?: { checkKnownViolations?: boolean }
): Promise<BoundaryResult>;

export declare function renderViolation(violation: BoundaryViolation): string;
