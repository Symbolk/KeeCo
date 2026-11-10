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
      onCell: (reference: CellReference) => unknown;
      onRange: (reference: RangeReference) => unknown[][];
      onVariable: () => never;
    });
    parse(formula: string, position: CellReference): unknown;
    static SSF: {
      format(
        format: string | number,
        value: string | number | boolean,
        options?: { date1904?: boolean }
      ): string;
    };
  }
}
