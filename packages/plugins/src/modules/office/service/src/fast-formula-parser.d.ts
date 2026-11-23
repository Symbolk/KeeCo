declare module 'fast-formula-parser' {
  interface CellReference {
    row: number;
    col: number;
    sheet?: string;
  }
  interface RangeReference {
    from: CellReference;
    to: CellReference;
    sheet?: string;
  }
  export default class FormulaParser {
    constructor(options: {
      functions?: Record<string, (...parameters: unknown[]) => unknown>;
      onCell: (reference: CellReference) => unknown;
      onRange: (reference: RangeReference) => unknown[][];
      onVariable: () => never;
    });
    parse(formula: string, position: CellReference): unknown;
    static Types: { NUMBER: number };
    static FormulaHelpers: {
      flattenParams(
        parameters: unknown[],
        valueType: number,
        allowUnion: boolean,
        hook: (value: unknown) => void
      ): void;
    };
    static SSF: {
      format(
        format: string | number,
        value: string | number | boolean,
        options?: { date1904?: boolean }
      ): string;
    };
  }
}
