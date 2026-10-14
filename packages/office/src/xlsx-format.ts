import { posix } from 'node:path';
import {
  OfficeError,
  applyBytePatches,
  attr,
  directChildren,
  escapeXmlText,
  parseXml,
  walkElements,
  zipFromParts,
  type XmlElement
} from '@keeco/office-kernel';
import { OoxmlPackage } from './ooxml-package.js';

const SHEET = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const WORKSHEET_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
const DC = 'http://purl.org/dc/elements/1.1/';
const CORE_PROPERTIES = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties';
const MAX_SHEETS = 30;
const WINDOW_ROWS = 50;
const WINDOW_COLUMNS = 20;

interface SheetEntry {
  id: string;
  name: string;
  part: string;
}

interface SheetCell {
  cell: string;
  row: number;
  column: number;
  value: string;
  rawValue: string;
  formula: string;
  type: string;
  style: number;
}

interface ParsedSheet {
  cells: SheetCell[];
  rowCount: number;
  columnCount: number;
  expandedCells: number;
  protected: boolean;
  formula: boolean;
  sortConstraint: boolean;
  mergedCells: string[];
  frozenRows: number;
  frozenColumns: number;
  hiddenRows: number[];
  filter: ActiveFilter | null;
}

/** A value filter read back from an autoFilter element: the absolute key
 * column plus the raw criterion values. Only the first criteria column is
 * reported — this mount never writes more than one. */
interface ActiveFilter {
  range: string;
  column: number;
  values: string[];
}

export interface XlsxInspectTarget {
  sheetId: string;
  cell?: string;
  rowStart?: number;
  columnStart?: number;
  rowCount?: number;
  columnCount?: number;
}

interface XlsxResult {
  document: Uint8Array;
  metadata: Record<string, unknown>;
}

type CellEdit =
  | { type: 'addSheet'; name: string }
  | { type: 'renameSheet'; sheetId: string; name: string }
  | { type: 'deleteSheet'; sheetId: string }
  | { type: 'setTableCell'; sheetId: string; cell: string; value?: string; number?: number }
  | { type: 'setCellFormula'; sheetId: string; cell: string; formula: string }
  | { type: 'setColumnWidth'; sheetId: string; column: string; width: number }
  | { type: 'setRowHeight'; sheetId: string; row: number; height: number }
  | { type: 'mergeCells'; sheetId: string; range: string }
  | { type: 'unmergeCells'; sheetId: string; range: string }
  | { type: 'setAutoFilter'; sheetId: string; range: string; enabled: boolean }
  | {
      type: 'sortRange';
      sheetId: string;
      range: string;
      sortColumn: number;
      descending?: boolean;
      header?: boolean;
    }
  | {
      type: 'filterRange';
      sheetId: string;
      range: string;
      column?: number;
      values: string[] | null;
    }
  | {
      type: 'setRangeValues';
      sheetId: string;
      range: string;
      values: Array<Array<string | number | boolean | null>>;
      parseFormulas?: boolean;
    }
  | { type: 'setCellStyle'; sheetId: string; cell: string; style: XlsxStylePatch }
  | { type: 'setRangeStyle'; sheetId: string; range: string; style: XlsxStylePatch }
  | { type: 'freezePanes'; sheetId: string; frozenRows: number; frozenColumns: number };
type CellValueEdit = Extract<CellEdit, { type: 'setTableCell' | 'setCellFormula' }>;

/** Cell style patch carried by setCellStyle / setRangeStyle. `null` clears a
 * property back to the unstyled default; an omitted property keeps the
 * cell's current value. The writable fields are exactly the ones styleViews
 * exposes per cell, so a round trip never invents unreadable state. */
export interface XlsxStylePatch {
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  strike?: boolean | null;
  fontSizePt?: number | null;
  fontName?: string | null;
  textColor?: string | null;
  fillColor?: string | null;
  align?: string | null;
  vertical?: string | null;
  wrapText?: boolean | null;
  border?: string | null;
  numberFormat?: string | null;
}

function parseCellEdits(raw: unknown): CellEdit[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100)
    throw new OfficeError('operationInvalid', 'Spreadsheet commands must be a bounded array.');
  let rangeCells = 0;
  return raw.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item))
      throw new OfficeError('operationInvalid', 'Spreadsheet command is invalid.');
    const command = item as Record<string, unknown>;
    if (
      ![
        'setTableCell',
        'setCellFormula',
        'setColumnWidth',
        'setRowHeight',
        'mergeCells',
        'unmergeCells',
        'setAutoFilter',
        'setRangeValues',
        'sortRange',
        'filterRange',
        'setCellStyle',
        'setRangeStyle',
        'freezePanes',
        'addSheet',
        'renameSheet',
        'deleteSheet'
      ].includes(String(command['type']))
    )
      throw new OfficeError('operationUnsupported', 'Spreadsheet command is not implemented yet.');
    if (command['type'] === 'addSheet' || command['type'] === 'renameSheet') {
      if (
        Object.keys(command).some(
          (key) =>
            !['type', 'name', ...(command['type'] === 'renameSheet' ? ['sheetId'] : [])].includes(
              key
            )
        ) ||
        !validSheetName(command['name']) ||
        (command['type'] === 'renameSheet' &&
          (typeof command['sheetId'] !== 'string' || !/^s[1-9][0-9]*$/.test(command['sheetId'])))
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet sheet name or target is invalid.');
      return command as CellEdit;
    }
    if (command['type'] === 'deleteSheet') {
      if (
        Object.keys(command).some((key) => !['type', 'sheetId'].includes(key)) ||
        typeof command['sheetId'] !== 'string' ||
        !/^s[1-9][0-9]*$/.test(command['sheetId'])
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet sheet target is invalid.');
      return command as CellEdit;
    }
    if (typeof command['sheetId'] !== 'string' || !/^s[1-9][0-9]*$/.test(command['sheetId']))
      throw new OfficeError('operationInvalid', 'Spreadsheet sheet target is invalid.');
    if (command['type'] === 'freezePanes') {
      if (
        Object.keys(command).some(
          (key) => !['type', 'sheetId', 'frozenRows', 'frozenColumns'].includes(key)
        ) ||
        boundedInteger(command['frozenRows'], 0, 100) === null ||
        boundedInteger(command['frozenColumns'], 0, 40) === null
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet frozen panes are invalid.');
      return command as CellEdit;
    }
    if (
      command['type'] === 'mergeCells' ||
      command['type'] === 'unmergeCells' ||
      command['type'] === 'setAutoFilter' ||
      command['type'] === 'setRangeValues'
    ) {
      const bounds = typeof command['range'] === 'string' ? rangeBounds(command['range']) : null;
      if (
        Object.keys(command).some(
          (key) =>
            ![
              'type',
              'sheetId',
              'range',
              ...(command['type'] === 'setAutoFilter' ? ['enabled'] : []),
              ...(command['type'] === 'setRangeValues' ? ['values', 'parseFormulas'] : [])
            ].includes(key)
        ) ||
        (command['type'] === 'setAutoFilter' && typeof command['enabled'] !== 'boolean') ||
        !bounds
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet range is invalid.');
      if (command['type'] === 'setRangeValues') {
        const values = command['values'];
        if (
          !Array.isArray(values) ||
          values.length !== bounds.bottom - bounds.top + 1 ||
          (command['parseFormulas'] !== undefined &&
            typeof command['parseFormulas'] !== 'boolean') ||
          values.some(
            (row) =>
              !Array.isArray(row) ||
              row.length !== bounds.right - bounds.left + 1 ||
              row.some((value: unknown) => {
                if (value === null || typeof value === 'boolean') return false;
                if (typeof value === 'number') return !Number.isFinite(value);
                if (typeof value !== 'string') return true;
                if ([...value].length > 32_767 || !validCellText(value)) return true;
                return (
                  command['parseFormulas'] === true &&
                  value.startsWith('=') &&
                  (value.slice(1).trim() === '' || value.length > 8_192)
                );
              })
          )
        )
          throw new OfficeError('operationInvalid', 'Spreadsheet range values are invalid.');
      }
      rangeCells += (bounds.right - bounds.left + 1) * (bounds.bottom - bounds.top + 1);
      if (rangeCells > 20_000)
        throw new OfficeError(
          'operationInvalid',
          'Spreadsheet batch range exceeds the cell limit.'
        );
      return command as CellEdit;
    }
    if (command['type'] === 'sortRange') {
      const bounds = typeof command['range'] === 'string' ? rangeBounds(command['range']) : null;
      if (
        Object.keys(command).some(
          (key) => !['type', 'sheetId', 'range', 'sortColumn', 'descending', 'header'].includes(key)
        ) ||
        !bounds ||
        boundedInteger(command['sortColumn'], 1, bounds.right - bounds.left + 1) === null ||
        (command['descending'] !== undefined && typeof command['descending'] !== 'boolean') ||
        (command['header'] !== undefined && typeof command['header'] !== 'boolean')
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet sort target is invalid.');
      rangeCells += (bounds.right - bounds.left + 1) * (bounds.bottom - bounds.top + 1);
      if (rangeCells > 20_000)
        throw new OfficeError(
          'operationInvalid',
          'Spreadsheet batch range exceeds the cell limit.'
        );
      return command as CellEdit;
    }
    if (command['type'] === 'filterRange') {
      const bounds = typeof command['range'] === 'string' ? rangeBounds(command['range']) : null;
      const values = command['values'];
      const validValues =
        Array.isArray(values) &&
        values.length >= 1 &&
        values.length <= 1_000 &&
        values.every(
          (item) => typeof item === 'string' && [...item].length <= 32_767 && validCellText(item)
        ) &&
        new Set(values).size === values.length;
      if (
        Object.keys(command).some(
          (key) => !['type', 'sheetId', 'range', 'column', 'values'].includes(key)
        ) ||
        !bounds ||
        (values === null && command['column'] !== undefined) ||
        (values !== null &&
          (boundedInteger(command['column'], 1, bounds.right - bounds.left + 1) === null ||
            !validValues ||
            bounds.bottom <= bounds.top))
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet filter target is invalid.');
      rangeCells += (bounds.right - bounds.left + 1) * (bounds.bottom - bounds.top + 1);
      if (rangeCells > 20_000)
        throw new OfficeError(
          'operationInvalid',
          'Spreadsheet batch range exceeds the cell limit.'
        );
      return command as CellEdit;
    }
    if (command['type'] === 'setCellStyle' || command['type'] === 'setRangeStyle') {
      const target =
        command['type'] === 'setCellStyle'
          ? typeof command['cell'] === 'string'
            ? cellPosition(command['cell'])
            : null
          : typeof command['range'] === 'string'
            ? rangeBounds(command['range'])
            : null;
      if (
        Object.keys(command).some(
          (key) =>
            ![
              'type',
              'sheetId',
              'style',
              ...(command['type'] === 'setCellStyle' ? ['cell'] : ['range'])
            ].includes(key)
        ) ||
        !target ||
        !validStylePatch(command['style'])
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet style target or patch is invalid.');
      if (target && 'left' in target)
        rangeCells += (target.right - target.left + 1) * (target.bottom - target.top + 1);
      else rangeCells += 1;
      if (rangeCells > 20_000)
        throw new OfficeError(
          'operationInvalid',
          'Spreadsheet batch range exceeds the cell limit.'
        );
      return command as CellEdit;
    }
    if (command['type'] === 'setColumnWidth') {
      if (
        Object.keys(command).some((key) => !['type', 'sheetId', 'column', 'width'].includes(key)) ||
        typeof command['column'] !== 'string' ||
        !columnPosition(command['column']) ||
        typeof command['width'] !== 'number' ||
        !Number.isFinite(command['width']) ||
        command['width'] < 0 ||
        command['width'] > 255
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet column width is invalid.');
      return command as CellEdit;
    }
    if (command['type'] === 'setRowHeight') {
      if (
        Object.keys(command).some((key) => !['type', 'sheetId', 'row', 'height'].includes(key)) ||
        boundedInteger(command['row'], 1, 1_048_576) === null ||
        typeof command['height'] !== 'number' ||
        !Number.isFinite(command['height']) ||
        command['height'] < 0 ||
        command['height'] > 409
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet row height is invalid.');
      return command as CellEdit;
    }
    if (typeof command['cell'] !== 'string' || !cellPosition(command['cell']))
      throw new OfficeError('operationInvalid', 'Spreadsheet cell target is invalid.');
    if (command['type'] === 'setTableCell') {
      if (
        Object.keys(command).some(
          (key) => !['type', 'sheetId', 'cell', 'value', 'number'].includes(key)
        ) ||
        (typeof command['value'] === 'string') === (typeof command['number'] === 'number') ||
        (typeof command['value'] === 'string' &&
          ([...command['value']].length > 32_767 || !validCellText(command['value']))) ||
        (typeof command['number'] === 'number' && !Number.isFinite(command['number']))
      )
        throw new OfficeError('operationInvalid', 'Spreadsheet cell value is invalid.');
    } else if (
      Object.keys(command).some((key) => !['type', 'sheetId', 'cell', 'formula'].includes(key)) ||
      typeof command['formula'] !== 'string' ||
      command['formula'].replace(/^=/, '').trim() === '' ||
      command['formula'].length > 8_192 ||
      !validCellText(command['formula'])
    )
      throw new OfficeError('operationInvalid', 'Spreadsheet formula is invalid.');
    return command as CellEdit;
  });
}

function validSheetName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    [...value].length <= 31 &&
    validCellText(value) &&
    ![...value].some((symbol) => ['[', ']', ':', '*', '?', '/', '\\'].includes(symbol)) &&
    !value.startsWith("'") &&
    !value.endsWith("'")
  );
}

function validCellText(value: string): boolean {
  return [...value].every((symbol) => {
    const code = symbol.codePointAt(0)!;
    return (
      (code >= 32 || code === 9 || code === 10 || code === 13) &&
      !(code >= 0xd800 && code <= 0xdfff) &&
      code !== 0xfffe &&
      code !== 0xffff
    );
  });
}

const STYLE_PATCH_FIELDS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'fontSizePt',
  'fontName',
  'textColor',
  'fillColor',
  'align',
  'vertical',
  'wrapText',
  'border',
  'numberFormat'
] as const;

function validStylePatch(raw: unknown): raw is XlsxStylePatch {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
  const patch = raw as Record<string, unknown>;
  const keys = Object.keys(patch);
  if (
    keys.length < 1 ||
    keys.some((key) => !(STYLE_PATCH_FIELDS as readonly string[]).includes(key))
  )
    return false;
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) continue;
    switch (key) {
      case 'bold':
      case 'italic':
      case 'underline':
      case 'strike':
      case 'wrapText':
        if (typeof value !== 'boolean') return false;
        break;
      case 'fontSizePt':
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 409)
          return false;
        break;
      case 'fontName':
        if (
          typeof value !== 'string' ||
          value === '' ||
          [...value].length > 31 ||
          !validCellText(value)
        )
          return false;
        break;
      case 'textColor':
      case 'fillColor':
        if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) return false;
        break;
      case 'align':
        if (
          ![
            'general',
            'left',
            'center',
            'right',
            'fill',
            'justify',
            'centerContinuous',
            'distributed'
          ].includes(String(value))
        )
          return false;
        break;
      case 'vertical':
        if (!['top', 'center', 'bottom', 'justify', 'distributed'].includes(String(value)))
          return false;
        break;
      case 'border':
        if (value !== 'thin') return false;
        break;
      case 'numberFormat':
        if (
          typeof value !== 'string' ||
          value === '' ||
          [...value].length > 127 ||
          !validCellText(value)
        )
          return false;
        break;
    }
  }
  return true;
}

function child(parent: XmlElement, local: string): XmlElement | undefined {
  return directChildren(parent, SHEET, local)[0];
}

function text(element: XmlElement): string {
  let result = '';
  for (const node of element.children) {
    if (node.kind === 'text') result += node.text;
    else if (node.kind === 'element') result += text(node);
  }
  return result;
}

function cellPosition(value: string): { row: number; column: number } | null {
  const match = /^([A-Za-z]{1,3})([1-9][0-9]{0,6})$/.exec(value);
  if (!match) return null;
  let column = 0;
  for (const letter of match[1]!.toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
  const row = Number(match[2]);
  return column <= 16_384 && row <= 1_048_576 ? { row, column } : null;
}

function columnPosition(value: string): number | null {
  if (!/^[A-Za-z]{1,3}$/.test(value)) return null;
  let column = 0;
  for (const letter of value.toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
  return column <= 16_384 ? column : null;
}

interface RangeBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function rangeBounds(value: string): RangeBounds | null {
  const parts = value.split(':');
  if (parts.length > 2) return null;
  const first = cellPosition(parts[0] ?? '');
  const last = cellPosition(parts[1] ?? parts[0] ?? '');
  if (!first || !last || last.row < first.row || last.column < first.column) return null;
  const width = last.column - first.column + 1;
  if (last.row - first.row + 1 > Math.floor(5_000 / width)) return null;
  return { left: first.column, top: first.row, right: last.column, bottom: last.row };
}

function cellName(row: number, column: number): string {
  let value = column;
  let name = '';
  while (value > 0) {
    value -= 1;
    name = String.fromCharCode(65 + (value % 26)) + name;
    value = Math.floor(value / 26);
  }
  return `${name}${row}`;
}

function boundedInteger(value: unknown, min: number, max: number): number | null {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max
    ? (value as number)
    : null;
}

function parseTarget(raw: unknown): XlsxInspectTarget | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw))
    throw new OfficeError('operationInvalid', 'Spreadsheet target must be an object.');
  const target = raw as Record<string, unknown>;
  if (
    Object.keys(target).some(
      (key) =>
        !['sheetId', 'cell', 'rowStart', 'columnStart', 'rowCount', 'columnCount'].includes(key)
    ) ||
    typeof target['sheetId'] !== 'string' ||
    !/^s[1-9][0-9]*$/.test(target['sheetId']) ||
    (target['cell'] !== undefined &&
      (typeof target['cell'] !== 'string' || !cellPosition(target['cell'])))
  )
    throw new OfficeError('operationInvalid', 'Spreadsheet target is invalid.');
  for (const [key, max] of [
    ['rowStart', 1_048_576],
    ['columnStart', 16_384],
    ['rowCount', WINDOW_ROWS],
    ['columnCount', WINDOW_COLUMNS]
  ] as const) {
    if (target[key] !== undefined && boundedInteger(target[key], 1, max) === null)
      throw new OfficeError('operationInvalid', 'Spreadsheet window is invalid.');
  }
  if (
    target['cell'] !== undefined &&
    ['rowStart', 'columnStart', 'rowCount', 'columnCount'].some((key) => target[key] !== undefined)
  )
    throw new OfficeError('operationInvalid', 'Spreadsheet cell and window selectors conflict.');
  return target as unknown as XlsxInspectTarget;
}

function workbookSheets(archive: OoxmlPackage): SheetEntry[] {
  const workbook = parseXml(archive.part('xl/workbook.xml'));
  const relations = parseXml(archive.part('xl/_rels/workbook.xml.rels'));
  if (
    workbook.ns !== SHEET ||
    workbook.localName !== 'workbook' ||
    relations.ns !== PACKAGE_REL ||
    relations.localName !== 'Relationships'
  )
    throw new OfficeError('packageInvalid', 'Workbook package roots are invalid.');
  const rels = new Map<string, string>();
  for (const relationship of directChildren(relations, PACKAGE_REL, 'Relationship')) {
    const id = attr(relationship, 'Id');
    const type = attr(relationship, 'Type');
    const target = attr(relationship, 'Target');
    if (!type?.endsWith('/worksheet')) continue;
    if (!id || !target || attr(relationship, 'TargetMode') === 'External' || /[\\:?#]/.test(target))
      throw new OfficeError('packageInvalid', 'Worksheet relationship is invalid.');
    const part = target.startsWith('/')
      ? posix.normalize(target).slice(1)
      : posix.normalize(posix.join('xl', target));
    if (!part.startsWith('xl/worksheets/') || rels.has(id) || !archive.has(part))
      throw new OfficeError('packageInvalid', 'Worksheet relationship escapes its package.');
    rels.set(id, part);
  }
  const sheets = child(workbook, 'sheets');
  if (!sheets) throw new OfficeError('packageInvalid', 'Workbook has no sheets list.');
  const entries = directChildren(sheets, SHEET, 'sheet');
  if (entries.length < 1 || entries.length > MAX_SHEETS)
    throw new OfficeError(
      'unsupportedFeature',
      'Workbook sheet count exceeds the supported limit.'
    );
  const used = new Set<string>();
  return entries.map((sheet) => {
    const numeric = attr(sheet, 'sheetId');
    const name = attr(sheet, 'name');
    const relation = attr(sheet, 'id', REL);
    const part = relation ? rels.get(relation) : undefined;
    if (!numeric || !/^[1-9][0-9]*$/.test(numeric) || !name || !part || used.has(numeric))
      throw new OfficeError('unsupportedFeature', 'Workbook contains an unsupported worksheet.');
    used.add(numeric);
    return { id: `s${numeric}`, name, part };
  });
}

function sharedStrings(archive: OoxmlPackage): string[] {
  if (!archive.has('xl/sharedStrings.xml')) return [];
  const root = parseXml(archive.part('xl/sharedStrings.xml'));
  if (root.ns !== SHEET || root.localName !== 'sst')
    throw new OfficeError('packageInvalid', 'Shared strings root is invalid.');
  const items = directChildren(root, SHEET, 'si');
  if (items.length > 100_000)
    throw new OfficeError('unsupportedFeature', 'Shared string table exceeds the read budget.');
  return items.map((item) => {
    let value = '';
    walkElements(item, (element) => {
      if (element.ns === SHEET && element.localName === 't') value += text(element);
    });
    return value;
  });
}

function color(element: XmlElement | undefined): string | undefined {
  if (!element) return undefined;
  const rgb = attr(element, 'rgb');
  return rgb && /^[0-9a-fA-F]{8}$/.test(rgb) ? `#${rgb.slice(2).toUpperCase()}` : undefined;
}

function flag(element: XmlElement | undefined): boolean | undefined {
  return element ? !['0', 'false'].includes(attr(element, 'val') ?? '1') : undefined;
}

function styleViews(archive: OoxmlPackage): Array<Record<string, unknown>> {
  if (!archive.has('xl/styles.xml')) return [{}];
  const root = parseXml(archive.part('xl/styles.xml'));
  if (root.ns !== SHEET || root.localName !== 'styleSheet')
    throw new OfficeError('packageInvalid', 'Workbook styles root is invalid.');
  const fonts = child(root, 'fonts') ? directChildren(child(root, 'fonts')!, SHEET, 'font') : [];
  const fills = child(root, 'fills') ? directChildren(child(root, 'fills')!, SHEET, 'fill') : [];
  const borders = child(root, 'borders')
    ? directChildren(child(root, 'borders')!, SHEET, 'border')
    : [];
  const numberFormats = new Map<number, string>();
  const formats = child(root, 'numFmts');
  for (const item of formats ? directChildren(formats, SHEET, 'numFmt') : []) {
    const id = Number(attr(item, 'numFmtId'));
    const code = attr(item, 'formatCode');
    if (Number.isInteger(id) && id >= 0 && code !== undefined) numberFormats.set(id, code);
  }
  const xfs = child(root, 'cellXfs');
  const items = xfs ? directChildren(xfs, SHEET, 'xf') : [];
  if (items.length > 100_000)
    throw new OfficeError('unsupportedFeature', 'Workbook style table exceeds the read budget.');
  if (items.length === 0) return [{}];
  return items.map((xf) => {
    const view: Record<string, unknown> = {};
    const font = fonts[Number(attr(xf, 'fontId') ?? 0)];
    if (font) {
      for (const [field, local] of [
        ['bold', 'b'],
        ['italic', 'i'],
        ['underline', 'u'],
        ['strike', 'strike']
      ] as const) {
        const value = flag(child(font, local));
        if (value !== undefined) view[field] = value;
      }
      const sizeElement = child(font, 'sz');
      const size = sizeElement ? Number(attr(sizeElement, 'val')) : NaN;
      if (Number.isFinite(size) && size > 0) view['fontSizePt'] = size;
      const name = child(font, 'name');
      if (name && attr(name, 'val')) view['fontName'] = attr(name, 'val');
      const textColor = color(child(font, 'color'));
      if (textColor) view['textColor'] = textColor;
    }
    const fill = fills[Number(attr(xf, 'fillId') ?? 0)];
    const pattern = fill ? child(fill, 'patternFill') : undefined;
    if (pattern && attr(pattern, 'patternType') === 'solid') {
      const fillColor = color(child(pattern, 'fgColor'));
      if (fillColor) view['fillColor'] = fillColor;
    }
    const alignment = child(xf, 'alignment');
    if (alignment) {
      const horizontal = attr(alignment, 'horizontal');
      const vertical = attr(alignment, 'vertical');
      if (horizontal) view['align'] = horizontal;
      if (vertical) view['vertical'] = vertical;
      const wrap = attr(alignment, 'wrapText');
      if (wrap !== undefined) view['wrapText'] = !['0', 'false'].includes(wrap);
    }
    const border = borders[Number(attr(xf, 'borderId') ?? 0)];
    if (
      border &&
      ['left', 'right', 'top', 'bottom'].some((edge) => {
        const side = child(border, edge);
        return side && attr(side, 'style') === 'thin';
      })
    )
      view['border'] = 'thin';
    const numberId = Number(attr(xf, 'numFmtId') ?? 0);
    if (numberFormats.has(numberId)) view['numberFormat'] = numberFormats.get(numberId);
    else view['numberFormatId'] = numberId;
    return view;
  });
}

function sheetData(archive: OoxmlPackage, entry: SheetEntry, strings: string[]): ParsedSheet {
  const root = parseXml(archive.part(entry.part));
  if (root.ns !== SHEET || root.localName !== 'worksheet')
    throw new OfficeError('packageInvalid', 'Worksheet root is invalid.');
  const data = child(root, 'sheetData');
  const cells: SheetCell[] = [];
  let rowCount = 0;
  let columnCount = 0;
  let expandedCells = 0;
  let formula = false;
  let sortConstraint = false;
  let implicitRow = 0;
  const hiddenRows: number[] = [];
  for (const row of data ? directChildren(data, SHEET, 'row') : []) {
    const rowNumber = attr(row, 'r') === undefined ? implicitRow + 1 : Number(attr(row, 'r'));
    if (!Number.isInteger(rowNumber) || rowNumber <= implicitRow || rowNumber > 1_048_576)
      throw new OfficeError('packageInvalid', 'Worksheet row index is invalid.');
    implicitRow = rowNumber;
    const hidden = attr(row, 'hidden');
    if (hidden === '1' || hidden === 'true') hiddenRows.push(rowNumber);
    rowCount = Math.max(rowCount, rowNumber);
    let implicitColumn = 0;
    let rowColumns = 0;
    for (const cell of directChildren(row, SHEET, 'c')) {
      const reference = attr(cell, 'r');
      const position = reference
        ? cellPosition(reference)
        : { row: rowNumber, column: implicitColumn + 1 };
      if (!position || position.row !== rowNumber || position.column <= implicitColumn)
        throw new OfficeError('packageInvalid', 'Worksheet cell reference is invalid.');
      implicitColumn = position.column;
      rowColumns = Math.max(rowColumns, position.column);
      columnCount = Math.max(columnCount, position.column);
      const valueNode = child(cell, 'v');
      const formulaNode = child(cell, 'f');
      const type = attr(cell, 't') ?? 'n';
      const rawValue = valueNode ? text(valueNode) : '';
      let value = rawValue;
      if (type === 's') {
        const index = Number(rawValue);
        if (!Number.isInteger(index) || index < 0 || index >= strings.length)
          throw new OfficeError('packageInvalid', 'Shared string index is invalid.');
        value = strings[index]!;
      } else if (type === 'inlineStr') {
        value = '';
        const inline = child(cell, 'is');
        if (inline)
          walkElements(inline, (element) => {
            if (element.ns === SHEET && element.localName === 't') value += text(element);
          });
      } else if (type === 'b')
        value = rawValue === '1' ? 'TRUE' : rawValue === '0' ? 'FALSE' : rawValue;
      else if (!['n', 'str', 'e', 'd'].includes(type))
        throw new OfficeError('unsupportedFeature', 'Worksheet uses an unsupported cell type.');
      const style = attr(cell, 's') === undefined ? 0 : Number(attr(cell, 's'));
      if (!Number.isInteger(style) || style < 0)
        throw new OfficeError('packageInvalid', 'Worksheet cell style index is invalid.');
      const formulaText = formulaNode ? text(formulaNode) : '';
      if (formulaNode) formula = true;
      if (value === '' && formulaText === '' && style === 0) continue;
      cells.push({
        cell: cellName(rowNumber, position.column),
        row: rowNumber,
        column: position.column,
        value,
        rawValue,
        formula: formulaText,
        type,
        style
      });
    }
    expandedCells += rowColumns;
  }
  walkElements(root, (element) => {
    if (element.ns !== SHEET) return;
    if (
      ['hyperlink', 'conditionalFormatting', 'dataValidation', 'drawing'].includes(
        element.localName
      )
    )
      sortConstraint = true;
  });
  const mergedCells = child(root, 'mergeCells')
    ? directChildren(child(root, 'mergeCells')!, SHEET, 'mergeCell').map(
        (element) => attr(element, 'ref') ?? ''
      )
    : [];
  const view = child(root, 'sheetViews')?.children.find(
    (item): item is XmlElement =>
      item.kind === 'element' && item.ns === SHEET && item.localName === 'sheetView'
  );
  const pane = view ? child(view, 'pane') : undefined;
  const frozen = pane && attr(pane, 'state') === 'frozen';
  let filter: ActiveFilter | null = null;
  const filterElement = child(root, 'autoFilter');
  if (filterElement) {
    const ref = attr(filterElement, 'ref') ?? '';
    const refBounds = rangeBounds(ref);
    const columnElement = directChildren(filterElement, SHEET, 'filterColumn').find(
      (element) => child(element, 'filters') !== undefined
    );
    if (refBounds && columnElement) {
      const columnId = Number(attr(columnElement, 'colId'));
      const values = directChildren(child(columnElement, 'filters')!, SHEET, 'filter').map(
        (element) => attr(element, 'val') ?? ''
      );
      if (Number.isInteger(columnId) && columnId >= 0)
        filter = { range: ref, column: refBounds.left + columnId, values };
    }
  }
  return {
    cells,
    rowCount,
    columnCount,
    expandedCells,
    protected: child(root, 'sheetProtection') !== undefined,
    formula,
    sortConstraint,
    mergedCells,
    frozenRows: frozen ? Number(attr(pane!, 'ySplit') ?? 0) : 0,
    frozenColumns: frozen ? Number(attr(pane!, 'xSplit') ?? 0) : 0,
    hiddenRows,
    filter
  };
}

// This intentionally covers only deterministic numeric expressions. An unsupported
// formula must remain deferred instead of displaying an unverified OOXML cache.
function calculatedSheetValues(sheet: ParsedSheet, visibleCells: SheetCell[]): Map<string, string> {
  const cells = new Map(sheet.cells.map((cell) => [cell.cell, cell]));
  const calculated = new Map<string, string>();
  const active = new Set<string>();
  let remainingReferences = 100_000;

  function evaluateCell(address: string): number | undefined {
    if (--remainingReferences < 0) return undefined;
    const cell = cells.get(address);
    if (!cell) return 0;
    if (!cell.formula) {
      if (cell.type !== 'n') return undefined;
      if (cell.rawValue === '') return 0;
      const number = Number(cell.rawValue);
      return Number.isFinite(number) ? number : undefined;
    }
    if (cell.type !== 'n') return undefined;
    if (active.has(address) || active.size >= 16) return undefined;
    const cached = calculated.get(address);
    if (cached !== undefined) return Number(cached);
    if (cell.formula.length > 256) return undefined;
    active.add(address);
    const result = evaluateExpression(cell.formula);
    active.delete(address);
    if (result === undefined || !Number.isFinite(result)) return undefined;
    const normalized = String(Number(result.toPrecision(15)));
    calculated.set(address, normalized);
    return Number(normalized);
  }

  function evaluateExpression(formula: string): number | undefined {
    let position = 0;
    let references = 0;
    const skipSpace = () => {
      while (/\s/.test(formula[position] ?? '') && position < formula.length) position++;
    };
    function primary(depth: number): number | undefined {
      if (depth > 16) return undefined;
      skipSpace();
      if (formula[position] === '(') {
        position++;
        const result = expression(depth + 1);
        skipSpace();
        if (formula[position++] !== ')') return undefined;
        return result;
      }
      const rest = formula.slice(position);
      const sum = /^SUM\s*\(/i.exec(rest);
      if (sum) {
        position += sum[0].length;
        let total = 0;
        let argumentsRead = 0;
        while (argumentsRead++ < 255) {
          skipSpace();
          // References passed to SUM ignore text/booleans; expressions retain
          // their normal arithmetic semantics. Unsupported formulas/errors do
          // not become zero, and the original formula remains deferred.
          const reference =
            /^(\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6})(?:\s*:\s*(\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}))?\s*(?=[,)])/.exec(
              formula.slice(position)
            );
          let value: number | undefined;
          if (reference) {
            const range = rangeBounds(
              `${reference[1]}${reference[2] ? `:${reference[2]}` : ''}`.replaceAll('$', '')
            );
            if (!range) return undefined;
            position += reference[0].length;
            value = 0;
            for (let row = range.top; row <= range.bottom; row++) {
              for (let column = range.left; column <= range.right; column++) {
                const address = cellName(row, column);
                const cell = cells.get(address);
                if (cell && !cell.formula && ['s', 'str', 'inlineStr', 'b'].includes(cell.type)) {
                  if (--remainingReferences < 0) return undefined;
                  continue;
                }
                const number = evaluateCell(address);
                if (number === undefined) return undefined;
                value += number;
              }
            }
          } else value = expression(depth + 1);
          if (value === undefined || !Number.isFinite(value)) return undefined;
          total += value;
          if (!Number.isFinite(total)) return undefined;
          skipSpace();
          const separator = formula[position++];
          if (separator === ')') return total;
          if (separator !== ',') return undefined;
        }
        return undefined;
      }
      const numeric = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
      if (numeric) {
        position += numeric[0].length;
        const value = Number(numeric[0]);
        return Number.isFinite(value) ? value : undefined;
      }
      const reference = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})/.exec(rest);
      if (!reference || ++references > 128) return undefined;
      position += reference[0].length;
      const address = `${reference[1]!.toUpperCase()}${reference[2]}`;
      if (!cellPosition(address)) return undefined;
      return evaluateCell(address);
    }
    function unary(depth: number): number | undefined {
      skipSpace();
      const operator = formula[position];
      if (operator === '+' || operator === '-') {
        position++;
        const value = unary(depth + 1);
        return value === undefined || depth > 16 ? undefined : operator === '-' ? -value : value;
      }
      return primary(depth);
    }
    function term(depth: number): number | undefined {
      let value = unary(depth);
      while (value !== undefined) {
        skipSpace();
        const operator = formula[position];
        if (operator !== '*' && operator !== '/') break;
        position++;
        const right = unary(depth);
        if (right === undefined || (operator === '/' && right === 0)) return undefined;
        value = operator === '*' ? value * right : value / right;
        if (!Number.isFinite(value)) return undefined;
      }
      return value;
    }
    function expression(depth: number): number | undefined {
      let value = term(depth);
      while (value !== undefined) {
        skipSpace();
        const operator = formula[position];
        if (operator !== '+' && operator !== '-') break;
        position++;
        const right = term(depth);
        if (right === undefined) return undefined;
        value = operator === '+' ? value + right : value - right;
        if (!Number.isFinite(value)) return undefined;
      }
      return value;
    }
    const result = expression(0);
    skipSpace();
    return position === formula.length ? result : undefined;
  }

  return new Map(
    visibleCells
      .filter((cell) => cell.formula)
      .flatMap((cell) => {
        const value = evaluateCell(cell.cell);
        return value === undefined ? [] : [[cell.cell, calculated.get(cell.cell)!] as const];
      })
  );
}

function windowFor(target: XlsxInspectTarget | null): {
  rowStart: number;
  columnStart: number;
  rowCount: number;
  columnCount: number;
} {
  const cell = target?.cell ? cellPosition(target.cell) : null;
  const rowStart = cell?.row ?? target?.rowStart ?? 1;
  const columnStart = cell?.column ?? target?.columnStart ?? 1;
  return {
    rowStart,
    columnStart,
    rowCount: Math.min(cell ? 1 : (target?.rowCount ?? WINDOW_ROWS), 1_048_577 - rowStart),
    columnCount: Math.min(cell ? 1 : (target?.columnCount ?? WINDOW_COLUMNS), 16_385 - columnStart)
  };
}

function expansionSafe(sheet: ParsedSheet, window: ReturnType<typeof windowFor>): boolean {
  return (
    Math.max(sheet.rowCount, window.rowStart + window.rowCount - 1) <= 100_000 &&
    sheet.expandedCells + window.rowCount * (window.columnStart + window.columnCount - 1) <=
      1_000_000
  );
}

function workbookSafety(archive: OoxmlPackage): {
  protected: boolean;
  namedReferences: boolean;
  packageConstraint: boolean;
  commentConstraint: boolean;
} {
  const root = parseXml(archive.part('xl/workbook.xml'));
  const names = child(root, 'definedNames');
  const namedReferences = Boolean(
    names &&
    directChildren(names, SHEET, 'definedName').some(
      (element) => attr(element, 'name') !== '_xlnm._FilterDatabase'
    )
  );
  const parts = archive.names();
  return {
    protected: child(root, 'workbookProtection') !== undefined,
    namedReferences,
    packageConstraint: parts.some((name) =>
      ['xl/charts/', 'xl/pivot', 'xl/tables/', 'xl/externalLinks/'].some((prefix) =>
        name.startsWith(prefix)
      )
    ),
    commentConstraint: parts.some((name) =>
      ['xl/comments', 'xl/threadedComments'].some((prefix) => name.startsWith(prefix))
    )
  };
}

function xmlAttribute(value: string): string {
  return escapeXmlText(value).replaceAll('"', '&quot;');
}

function openMarkup(element: XmlElement, changes: Record<string, string>): string {
  const attributes = new Map(element.attrs.map((item) => [item.rawName, item.value]));
  for (const [name, value] of Object.entries(changes)) attributes.set(name, value);
  const rendered = [...attributes]
    .map(([name, value]) => ` ${name}="${xmlAttribute(value)}"`)
    .join('');
  return `<${element.rawName}${rendered}${element.end === element.openEnd ? '/>' : '>'}`;
}

function columnMarkup(element: XmlElement, changes: Record<string, string>): string {
  const open = openMarkup(element, changes);
  return open.endsWith('/>') ? open : `${open.slice(0, -1)}/>`;
}

interface ColumnRange {
  min: number;
  max: number;
  element: XmlElement;
}

function columnRanges(root: XmlElement): { container?: XmlElement; ranges: ColumnRange[] } {
  const containers = directChildren(root, SHEET, 'cols');
  if (containers.length > 1)
    throw new OfficeError('packageInvalid', 'Worksheet has multiple column groups.');
  const container = containers[0];
  if (!container) return { ranges: [] };
  const ranges: ColumnRange[] = [];
  let previous = 0;
  for (const node of container.children) {
    if (node.kind !== 'element') {
      if (node.kind === 'text' && node.text.trim() === '') continue;
      throw new OfficeError('operationUnsupported', 'Column group has unsupported content.');
    }
    if (node.ns !== SHEET || node.localName !== 'col' || node.children.length > 0)
      throw new OfficeError('operationUnsupported', 'Column group has unsupported content.');
    const min = Number(attr(node, 'min'));
    const max = Number(attr(node, 'max'));
    if (
      !Number.isInteger(min) ||
      !Number.isInteger(max) ||
      min <= previous ||
      max < min ||
      max > 16_384
    )
      throw new OfficeError('packageInvalid', 'Worksheet column range is invalid.');
    ranges.push({ min, max, element: node });
    previous = max;
  }
  return { container, ranges };
}

function dimensionView(
  source: Uint8Array,
  window: ReturnType<typeof windowFor>
): { columnWidths: Record<string, number>; rowHeights: Record<number, number> } {
  const root = parseXml(source);
  const defaults = child(root, 'sheetFormatPr');
  const defaultColumn = Number(attr(defaults ?? root, 'defaultColWidth') ?? 8.43);
  const defaultRow = Number(attr(defaults ?? root, 'defaultRowHeight') ?? 15);
  if (!Number.isFinite(defaultColumn) || !Number.isFinite(defaultRow))
    throw new OfficeError('packageInvalid', 'Worksheet default dimensions are invalid.');
  const columns = columnRanges(root).ranges;
  const columnWidths: Record<string, number> = {};
  const rowHeights: Record<number, number> = {};
  for (
    let column = window.columnStart;
    column < window.columnStart + window.columnCount;
    column += 1
  ) {
    const setting = columns.find((range) => column >= range.min && column <= range.max);
    const width = setting ? Number(attr(setting.element, 'width') ?? defaultColumn) : defaultColumn;
    if (!Number.isFinite(width) || width < 0 || width > 255)
      throw new OfficeError('packageInvalid', 'Worksheet column width is invalid.');
    columnWidths[cellName(1, column).replace(/[0-9]+$/, '')] = width;
  }
  const data = child(root, 'sheetData');
  const heights = new Map<number, number>();
  let implicit = 0;
  for (const row of data ? directChildren(data, SHEET, 'row') : []) {
    const number = attr(row, 'r') === undefined ? implicit + 1 : Number(attr(row, 'r'));
    if (!Number.isInteger(number) || number <= implicit || number > 1_048_576)
      throw new OfficeError('packageInvalid', 'Worksheet row index is invalid.');
    implicit = number;
    if (number < window.rowStart || number >= window.rowStart + window.rowCount) continue;
    const height = Number(attr(row, 'ht') ?? defaultRow);
    if (!Number.isFinite(height) || height < 0 || height > 409)
      throw new OfficeError('packageInvalid', 'Worksheet row height is invalid.');
    heights.set(number, height);
  }
  for (let row = window.rowStart; row < window.rowStart + window.rowCount; row += 1)
    rowHeights[row] = heights.get(row) ?? defaultRow;
  return { columnWidths, rowHeights };
}

function patchColumnWidth(source: Uint8Array, column: number, width: number): Uint8Array {
  const root = parseXml(source);
  const data = child(root, 'sheetData');
  if (!data) throw new OfficeError('operationUnsupported', 'Worksheet has no editable sheet data.');
  const { container, ranges } = columnRanges(root);
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const target = ranges.find((range) => column >= range.min && column <= range.max);
  if (target) {
    const before =
      target.min < column
        ? columnMarkup(target.element, { min: String(target.min), max: String(column - 1) })
        : '';
    const selected = columnMarkup(target.element, {
      min: String(column),
      max: String(column),
      width: String(width),
      customWidth: '1'
    });
    const after =
      target.max > column
        ? columnMarkup(target.element, { min: String(column + 1), max: String(target.max) })
        : '';
    return applyBytePatches(source, [
      {
        start: target.element.start,
        end: target.element.end,
        bytes: encode(before + selected + after)
      }
    ]);
  }
  const name = container?.prefix
    ? `${container.prefix}:col`
    : root.prefix
      ? `${root.prefix}:col`
      : 'col';
  const markup = `<${name} min="${column}" max="${column}" width="${width}" customWidth="1"/>`;
  if (!container) {
    const group = root.prefix ? `${root.prefix}:cols` : 'cols';
    return applyBytePatches(source, [
      { start: data.start, end: data.start, bytes: encode(`<${group}>${markup}</${group}>`) }
    ]);
  }
  if (container.end === container.openEnd) {
    return applyBytePatches(source, [
      {
        start: container.start,
        end: container.end,
        bytes: encode(`${openMarkup(container, {}).slice(0, -2)}>${markup}</${container.rawName}>`)
      }
    ]);
  }
  const next = ranges.find((range) => range.min > column);
  const offset = next?.element.start ?? container.closeStart;
  return applyBytePatches(source, [{ start: offset, end: offset, bytes: encode(markup) }]);
}

function patchRowHeight(source: Uint8Array, rowNumber: number, height: number): Uint8Array {
  const root = parseXml(source);
  const data = child(root, 'sheetData');
  if (!data) throw new OfficeError('operationUnsupported', 'Worksheet has no editable sheet data.');
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  let previous = 0;
  let selected: XmlElement | undefined;
  let next: XmlElement | undefined;
  for (const row of directChildren(data, SHEET, 'row')) {
    const number = attr(row, 'r') === undefined ? previous + 1 : Number(attr(row, 'r'));
    if (!Number.isInteger(number) || number <= previous || number > 1_048_576)
      throw new OfficeError('packageInvalid', 'Worksheet row index is invalid.');
    previous = number;
    if (number === rowNumber) selected = row;
    if (number > rowNumber && !next) next = row;
  }
  if (selected)
    return applyBytePatches(source, [
      {
        start: selected.start,
        end: selected.openEnd,
        bytes: encode(openMarkup(selected, { ht: String(height), customHeight: '1' }))
      }
    ]);
  const name = data.prefix ? `${data.prefix}:row` : 'row';
  const markup = `<${name} r="${rowNumber}" ht="${height}" customHeight="1"/>`;
  if (data.end === data.openEnd)
    return applyBytePatches(source, [
      {
        start: data.start,
        end: data.end,
        bytes: encode(`${openMarkup(data, {}).slice(0, -2)}>${markup}</${data.rawName}>`)
      }
    ]);
  const offset = next?.start ?? data.closeStart;
  return applyBytePatches(source, [{ start: offset, end: offset, bytes: encode(markup) }]);
}

const WORKSHEET_CHILD_ORDER = [
  'sheetPr',
  'dimension',
  'sheetViews',
  'sheetFormatPr',
  'cols',
  'sheetData',
  'sheetCalcPr',
  'sheetProtection',
  'protectedRanges',
  'scenarios',
  'autoFilter',
  'sortState',
  'dataConsolidate',
  'customSheetViews',
  'mergeCells',
  'phoneticPr',
  'conditionalFormatting',
  'dataValidations',
  'hyperlinks',
  'printOptions',
  'pageMargins',
  'pageSetup',
  'headerFooter',
  'rowBreaks',
  'colBreaks',
  'customProperties',
  'cellWatches',
  'ignoredErrors',
  'smartTags',
  'drawing',
  'legacyDrawing',
  'legacyDrawingHF',
  'picture',
  'oleObjects',
  'controls',
  'webPublishItems',
  'tableParts',
  'extLst'
];

function insertWorksheetChild(
  source: Uint8Array,
  root: XmlElement,
  local: string,
  markup: string
): Uint8Array {
  const position = WORKSHEET_CHILD_ORDER.indexOf(local);
  if (position < 0 || root.end === root.openEnd)
    throw new OfficeError('operationUnsupported', 'Worksheet structure cannot be safely extended.');
  let offset = root.closeStart;
  for (const node of root.children) {
    if (node.kind !== 'element') continue;
    const index = node.ns === SHEET ? WORKSHEET_CHILD_ORDER.indexOf(node.localName) : -1;
    if (index < 0)
      throw new OfficeError('operationUnsupported', 'Worksheet has an unknown direct extension.');
    if (index > position) {
      offset = node.start;
      break;
    }
  }
  return applyBytePatches(source, [
    { start: offset, end: offset, bytes: new TextEncoder().encode(markup) }
  ]);
}

function childMarkup(prefix: string, local: string, attributes: Record<string, string>): string {
  const name = prefix ? `${prefix}:${local}` : local;
  const attrs = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${xmlAttribute(value)}"`)
    .join('');
  return `<${name}${attrs}/>`;
}

function patchMergeCells(
  source: Uint8Array,
  command: Extract<CellEdit, { type: 'mergeCells' | 'unmergeCells' }>,
  parsed: ParsedSheet
): Uint8Array {
  const bounds = rangeBounds(command.range)!;
  if (
    !expansionSafe(parsed, {
      rowStart: bounds.top,
      columnStart: bounds.left,
      rowCount: bounds.bottom - bounds.top + 1,
      columnCount: bounds.right - bounds.left + 1
    })
  )
    throw new OfficeError('unsupportedFeature', 'Sparse worksheet exceeds the safe edit range.');
  const root = parseXml(source);
  const containers = directChildren(root, SHEET, 'mergeCells');
  if (containers.length > 1)
    throw new OfficeError('packageInvalid', 'Worksheet has multiple merge groups.');
  const container = containers[0];
  const existing = container ? directChildren(container, SHEET, 'mergeCell') : [];
  if (
    container &&
    container.children.some((node) =>
      node.kind === 'element'
        ? node.ns !== SHEET || node.localName !== 'mergeCell'
        : node.kind !== 'text' || node.text.trim() !== ''
    )
  )
    throw new OfficeError('operationUnsupported', 'Merge group has unsupported content.');
  let matching: XmlElement | undefined;
  for (const merge of existing) {
    const current = attr(merge, 'ref');
    const other = current ? rangeBounds(current) : null;
    if (!other)
      throw new OfficeError(
        'operationUnsupported',
        'Existing merge range exceeds the safe edit limit.'
      );
    if (merge.children.length > 0)
      throw new OfficeError('operationUnsupported', 'Merge entry has unsupported content.');
    if (
      bounds.left <= other.right &&
      bounds.right >= other.left &&
      bounds.top <= other.bottom &&
      bounds.bottom >= other.top
    ) {
      if (
        command.type !== 'unmergeCells' ||
        bounds.left !== other.left ||
        bounds.right !== other.right ||
        bounds.top !== other.top ||
        bounds.bottom !== other.bottom
      )
        throw new OfficeError('operationInvalid', 'Range overlaps an existing merged cell.');
      matching = merge;
    }
  }
  if (command.type === 'unmergeCells') {
    if (!matching || !container) return source;
    if (existing.length === 1)
      return applyBytePatches(source, [
        { start: container.start, end: container.end, bytes: new Uint8Array() }
      ]);
    return applyBytePatches(source, [
      {
        start: container.start,
        end: container.openEnd,
        bytes: new TextEncoder().encode(
          openMarkup(container, { count: String(existing.length - 1) })
        )
      },
      { start: matching.start, end: matching.end, bytes: new Uint8Array() }
    ]);
  }
  for (const cell of parsed.cells) {
    if (
      cell.row < bounds.top ||
      cell.row > bounds.bottom ||
      cell.column < bounds.left ||
      cell.column > bounds.right ||
      (cell.row === bounds.top && cell.column === bounds.left)
    )
      continue;
    if (cell.value !== '' || cell.formula !== '')
      throw new OfficeError('operationInvalid', 'Merging would overwrite cell content.');
  }
  const ref = `${cellName(bounds.top, bounds.left)}:${cellName(bounds.bottom, bounds.right)}`;
  const prefix = container?.prefix ?? root.prefix;
  const markup = childMarkup(prefix, 'mergeCell', { ref });
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (!container) {
    const group = prefix ? `${prefix}:mergeCells` : 'mergeCells';
    return insertWorksheetChild(
      source,
      root,
      'mergeCells',
      `<${group} count="1">${markup}</${group}>`
    );
  }
  if (container.end === container.openEnd)
    return applyBytePatches(source, [
      {
        start: container.start,
        end: container.end,
        bytes: encode(
          `${openMarkup(container, { count: '1' }).slice(0, -2)}>${markup}</${container.rawName}>`
        )
      }
    ]);
  return applyBytePatches(source, [
    {
      start: container.start,
      end: container.openEnd,
      bytes: encode(openMarkup(container, { count: String(existing.length + 1) }))
    },
    { start: container.closeStart, end: container.closeStart, bytes: encode(markup) }
  ]);
}

function patchFrozenPanes(
  source: Uint8Array,
  frozenRows: number,
  frozenColumns: number
): Uint8Array {
  const root = parseXml(source);
  const containers = directChildren(root, SHEET, 'sheetViews');
  if (containers.length > 1)
    throw new OfficeError('packageInvalid', 'Worksheet has multiple view groups.');
  const container = containers[0];
  const views = container ? directChildren(container, SHEET, 'sheetView') : [];
  if (
    views.length > 1 ||
    (container &&
      container.children.some((node) =>
        node.kind === 'element'
          ? node.ns !== SHEET || node.localName !== 'sheetView'
          : node.kind !== 'text' || node.text.trim() !== ''
      ))
  )
    throw new OfficeError('operationUnsupported', 'Worksheet has complex view structures.');
  const view = views[0];
  if (
    view &&
    view.children.some((node) =>
      node.kind === 'element'
        ? node.ns !== SHEET || !['pane', 'selection'].includes(node.localName)
        : node.kind !== 'text' || node.text.trim() !== ''
    )
  )
    throw new OfficeError('operationUnsupported', 'Worksheet view has unsupported content.');
  if (frozenRows === 0 && frozenColumns === 0 && !view) return source;
  const prefix = view?.prefix ?? container?.prefix ?? root.prefix;
  let body: string;
  if (frozenRows + frozenColumns > 0) {
    const pane = frozenColumns === 0 ? 'bottomLeft' : frozenRows === 0 ? 'topRight' : 'bottomRight';
    const active = cellName(frozenRows + 1, frozenColumns + 1);
    body =
      childMarkup(prefix, 'pane', {
        ...(frozenColumns ? { xSplit: String(frozenColumns) } : {}),
        ...(frozenRows ? { ySplit: String(frozenRows) } : {}),
        topLeftCell: active,
        activePane: pane,
        state: 'frozen'
      }) + childMarkup(prefix, 'selection', { pane, activeCell: active, sqref: active });
  } else {
    body = childMarkup(prefix, 'selection', { activeCell: 'A1', sqref: 'A1' });
  }
  const name = prefix ? `${prefix}:sheetView` : 'sheetView';
  const markup = view
    ? `${openMarkup(view, {}).replace(/\/>$/, '>')}${body}</${view.rawName}>`
    : `<${name} workbookViewId="0">${body}</${name}>`;
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (view)
    return applyBytePatches(source, [{ start: view.start, end: view.end, bytes: encode(markup) }]);
  if (container && container.end === container.openEnd)
    return applyBytePatches(source, [
      {
        start: container.start,
        end: container.end,
        bytes: encode(`${openMarkup(container, {}).slice(0, -2)}>${markup}</${container.rawName}>`)
      }
    ]);
  if (container)
    return applyBytePatches(source, [
      { start: container.closeStart, end: container.closeStart, bytes: encode(markup) }
    ]);
  const group = prefix ? `${prefix}:sheetViews` : 'sheetViews';
  return insertWorksheetChild(source, root, 'sheetViews', `<${group}>${markup}</${group}>`);
}

function patchAutoFilter(source: Uint8Array, range: RangeBounds, enabled: boolean): Uint8Array {
  const root = parseXml(source);
  const filters = directChildren(root, SHEET, 'autoFilter');
  if (filters.length > 1)
    throw new OfficeError('packageInvalid', 'Worksheet has multiple auto filters.');
  const existing = filters[0];
  if (!enabled) {
    if (!existing) return source;
    if (existing.children.length > 0)
      throw new OfficeError(
        'operationUnsupported',
        'Clear the active filter before removing the auto filter.'
      );
    return applyBytePatches(source, [
      { start: existing.start, end: existing.end, bytes: new Uint8Array() }
    ]);
  }
  if (existing && existing.children.length > 0)
    throw new OfficeError(
      'operationUnsupported',
      'Existing filter criteria cannot be silently replaced.'
    );
  const ref = `${cellName(range.top, range.left)}:${cellName(range.bottom, range.right)}`;
  const markup = childMarkup(existing?.prefix ?? root.prefix, 'autoFilter', { ref });
  if (existing)
    return applyBytePatches(source, [
      { start: existing.start, end: existing.end, bytes: new TextEncoder().encode(markup) }
    ]);
  return insertWorksheetChild(source, root, 'autoFilter', markup);
}

interface SheetFilterPatch {
  sheet: Uint8Array;
  created: boolean;
}

// A value filter never rewrites a single cell byte: the criteria live in the
// autoFilter element and non-matching rows only gain (or lose) the hidden flag
// on their <row> shell, so hiding stays separate from the write range and
// clearing the filter restores every row. The first row of the range is the
// header — like a spreadsheet autofilter it never hides.
function filterCriteriaMarkup(
  prefix: string,
  ref: string,
  column: number,
  values: string[]
): string {
  const tag = (local: string): string => (prefix ? `${prefix}:${local}` : local);
  return (
    `<${tag('autoFilter')} ref="${xmlAttribute(ref)}">` +
    `<${tag('filterColumn')} colId="${column - 1}">` +
    `<${tag('filters')}>` +
    values.map((value) => `<${tag('filter')} val="${xmlAttribute(value)}"/>`).join('') +
    `</${tag('filters')}></${tag('filterColumn')}></${tag('autoFilter')}>`
  );
}

function patchRowHidden(
  source: Uint8Array,
  bounds: RangeBounds,
  hidden: (row: number) => boolean
): Uint8Array {
  const root = parseXml(source);
  const data = child(root, 'sheetData');
  if (!data) throw new OfficeError('operationUnsupported', 'Worksheet has no editable sheet data.');
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  let implicitRow = 0;
  for (const row of directChildren(data, SHEET, 'row')) {
    const number = attr(row, 'r') === undefined ? implicitRow + 1 : Number(attr(row, 'r'));
    implicitRow = number;
    if (number <= bounds.top || number > bounds.bottom) continue;
    const wasHidden = ['1', 'true'].includes(attr(row, 'hidden') ?? '');
    if (wasHidden === hidden(number)) continue;
    // Rebuild the open tag from parsed attributes so an implicit r becomes
    // explicit; hidden is dropped and re-added at the end of the tag.
    const open = openMarkup(row, { r: String(number) }).replace(/ hidden="[^"]*"/, '');
    const markup = hidden(number)
      ? open.endsWith('/>')
        ? `${open.slice(0, -2)} hidden="1"/>`
        : `${open.slice(0, -1)} hidden="1">`
      : open;
    patches.push({ start: row.start, end: row.openEnd, bytes: encode(markup) });
  }
  if (patches.length === 0) return source;
  return applyBytePatches(source, patches);
}

function patchFilterRange(
  source: Uint8Array,
  bounds: RangeBounds,
  column: number,
  values: string[] | null,
  keyByRow: Map<number, SheetCell>
): SheetFilterPatch {
  const root = parseXml(source);
  const filters = directChildren(root, SHEET, 'autoFilter');
  if (filters.length > 1)
    throw new OfficeError('packageInvalid', 'Worksheet has multiple auto filters.');
  const existing = filters[0];
  const ref = `${cellName(bounds.top, bounds.left)}:${cellName(bounds.bottom, bounds.right)}`;
  if (existing && attr(existing, 'ref') !== ref)
    throw new OfficeError(
      'operationInvalid',
      'Filter range does not match the existing auto filter range.'
    );
  if (values === null) {
    if (!existing) return { sheet: source, created: false };
    let sheet = source;
    if (existing.children.length > 0)
      sheet = applyBytePatches(source, [
        {
          start: existing.start,
          end: existing.end,
          bytes: new TextEncoder().encode(childMarkup(existing.prefix, 'autoFilter', { ref }))
        }
      ]);
    // Clearing restores every row of the range to visible.
    return { sheet: patchRowHidden(sheet, bounds, () => false), created: false };
  }
  const allowed = new Set(values);
  const prefix = existing?.prefix ?? root.prefix;
  const markup = filterCriteriaMarkup(prefix, ref, column, values);
  const sheet = existing
    ? applyBytePatches(source, [
        { start: existing.start, end: existing.end, bytes: new TextEncoder().encode(markup) }
      ])
    : insertWorksheetChild(source, root, 'autoFilter', markup);
  return {
    sheet: patchRowHidden(sheet, bounds, (row) => {
      const key = keyByRow.get(row);
      return !key || !allowed.has(key.value);
    }),
    created: !existing
  };
}

// ---------------------------------------------------------------------------
// Cell styles (setCellStyle / setRangeStyle)
// ---------------------------------------------------------------------------

/** Exact-code built-in number formats (ECMA-376 §18.8.30). Any other code is
 * written as a custom numFmt with an id >= 164, exactly like Excel. */
const BUILTIN_NUMBER_FORMATS: ReadonlyMap<string, number> = new Map(
  Object.entries({
    General: 0,
    '@': 49,
    '0': 1,
    '0.00': 2,
    '#,##0': 3,
    '#,##0.00': 4,
    '0%': 9,
    '0.00%': 10,
    '0.00E+00': 11,
    '# ?/?': 12,
    '# ??/??': 13,
    'm/d/yyyy': 14,
    'd-mmm-yy': 15,
    'd-mmm': 16,
    'mmm-yy': 17,
    'h:mm AM/PM': 18,
    'h:mm:ss AM/PM': 19,
    'h:mm': 20,
    'h:mm:ss': 21,
    'm/d/yyyy h:mm': 22,
    'mm:ss': 45,
    '[h]:mm:ss': 46,
    'mmss.0': 47,
    '##0.0E+0': 48
  })
);
const CUSTOM_NUMBER_FORMAT_BASE = 164;

interface StyleTable {
  source: Uint8Array;
  root: XmlElement;
  fontsContainer: XmlElement;
  fillsContainer: XmlElement;
  bordersContainer: XmlElement;
  cellXfsContainer: XmlElement;
  numFmtsContainer?: XmlElement;
  fonts: XmlElement[];
  fills: XmlElement[];
  borders: XmlElement[];
  cellXfs: XmlElement[];
  numFmts: Map<number, string>;
}

function styleTableOf(archive: OoxmlPackage): StyleTable {
  if (!archive.has('xl/styles.xml'))
    throw new OfficeError('operationUnsupported', 'Workbook has no style table to edit.');
  const source = archive.part('xl/styles.xml');
  const root = parseXml(source);
  if (root.ns !== SHEET || root.localName !== 'styleSheet')
    throw new OfficeError('packageInvalid', 'Workbook styles root is invalid.');
  const fontsContainer = child(root, 'fonts');
  const fillsContainer = child(root, 'fills');
  const bordersContainer = child(root, 'borders');
  const cellXfsContainer = child(root, 'cellXfs');
  if (!fontsContainer || !fillsContainer || !bordersContainer || !cellXfsContainer)
    throw new OfficeError('operationUnsupported', 'Workbook style table is incomplete.');
  return reparseStyleTable(
    source,
    root,
    fontsContainer,
    fillsContainer,
    bordersContainer,
    cellXfsContainer
  );
}

function reparseStyleTable(
  source: Uint8Array,
  root: XmlElement,
  fontsContainer: XmlElement,
  fillsContainer: XmlElement,
  bordersContainer: XmlElement,
  cellXfsContainer: XmlElement
): StyleTable {
  const numFmtsContainer = child(root, 'numFmts');
  const numFmts = new Map<number, string>();
  if (numFmtsContainer)
    for (const item of directChildren(numFmtsContainer, SHEET, 'numFmt')) {
      const id = Number(attr(item, 'numFmtId'));
      const code = attr(item, 'formatCode');
      if (Number.isInteger(id) && id >= 0 && code !== undefined) numFmts.set(id, code);
    }
  return {
    source,
    root,
    fontsContainer,
    fillsContainer,
    bordersContainer,
    cellXfsContainer,
    ...(numFmtsContainer ? { numFmtsContainer } : {}),
    fonts: directChildren(fontsContainer, SHEET, 'font'),
    fills: directChildren(fillsContainer, SHEET, 'fill'),
    borders: directChildren(bordersContainer, SHEET, 'border'),
    cellXfs: directChildren(cellXfsContainer, SHEET, 'xf'),
    numFmts
  };
}

/** Refresh the parsed containers after styles.xml bytes changed. */
function refreshStyleTable(table: StyleTable): void {
  const root = parseXml(table.source);
  const fontsContainer = child(root, 'fonts');
  const fillsContainer = child(root, 'fills');
  const bordersContainer = child(root, 'borders');
  const cellXfsContainer = child(root, 'cellXfs');
  if (!fontsContainer || !fillsContainer || !bordersContainer || !cellXfsContainer)
    throw new OfficeError('packageInvalid', 'Workbook style table is invalid after edit.');
  const fresh = reparseStyleTable(
    table.source,
    root,
    fontsContainer,
    fillsContainer,
    bordersContainer,
    cellXfsContainer
  );
  Object.assign(table, fresh);
}

interface CanonicalFont {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  sizePt?: number;
  name?: string;
  color?: string;
}

interface ResolvedStyle {
  /** -1 marks a custom code that still needs a numFmt entry. */
  numFmtId: number;
  numFmtCode?: string;
  font: CanonicalFont;
  fill?: string;
  borderThin: boolean;
  horizontal?: string;
  vertical?: string;
  wrapText?: boolean;
  xfId: string;
  /** Carried when the patch leaves a component untouched and the current
   * entry cannot be represented canonically (gradient fill, partial border,
   * font with scheme/vertAlign) — the id is preserved byte-for-byte. */
  fontKeepId?: number;
  fillKeepId?: number;
  borderKeepId?: number;
}

const FONT_CHILD_LOCALS = new Set(['b', 'i', 'u', 'strike', 'sz', 'color', 'name']);
const FONT_PATCH_FIELDS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'fontSizePt',
  'fontName',
  'textColor'
] as const;

/** Undefined when the font carries children outside the writable set
 * (vertAlign, scheme, charset…) — such fonts are never canonicalized. */
function canonicalFont(element: XmlElement | undefined): CanonicalFont | undefined {
  if (!element) return {};
  for (const node of element.children) {
    if (node.kind !== 'element' || node.ns !== SHEET || !FONT_CHILD_LOCALS.has(node.localName))
      return undefined;
  }
  const canonical: CanonicalFont = {};
  const bold = flag(child(element, 'b'));
  if (bold !== undefined) canonical.bold = bold;
  const italic = flag(child(element, 'i'));
  if (italic !== undefined) canonical.italic = italic;
  const underline = flag(child(element, 'u'));
  if (underline !== undefined) canonical.underline = underline;
  const strike = flag(child(element, 'strike'));
  if (strike !== undefined) canonical.strike = strike;
  const size = child(element, 'sz');
  const sizeValue = size ? Number(attr(size, 'val')) : NaN;
  if (Number.isFinite(sizeValue) && sizeValue > 0) canonical.sizePt = sizeValue;
  const name = child(element, 'name');
  const nameValue = name ? attr(name, 'val') : undefined;
  if (nameValue) canonical.name = nameValue;
  const textColor = color(child(element, 'color'));
  if (textColor) canonical.color = textColor;
  return canonical;
}

function canonicalFillOf(element: XmlElement | undefined): string | undefined {
  const pattern = element ? child(element, 'patternFill') : undefined;
  if (!pattern || attr(pattern, 'patternType') !== 'solid') return undefined;
  return color(child(pattern, 'fgColor'));
}

function thinBorderOf(element: XmlElement | undefined): boolean {
  if (!element) return false;
  return (['left', 'right', 'top', 'bottom'] as const).every((edge) => {
    const side = child(element, edge);
    return side !== undefined && attr(side, 'style') === 'thin';
  });
}

function desiredStyleOf(
  xf: XmlElement | undefined,
  table: StyleTable,
  patch: XlsxStylePatch
): ResolvedStyle {
  const numFmtId = xf ? Number(attr(xf, 'numFmtId') ?? 0) : 0;
  const fontId = xf ? Number(attr(xf, 'fontId') ?? 0) : 0;
  const fillId = xf ? Number(attr(xf, 'fillId') ?? 0) : 0;
  const borderId = xf ? Number(attr(xf, 'borderId') ?? 0) : 0;
  const alignment = xf ? child(xf, 'alignment') : undefined;
  const currentFont = canonicalFont(table.fonts[fontId]);
  const fontPatched = FONT_PATCH_FIELDS.some((key) => patch[key] !== undefined);
  const font: CanonicalFont = { ...(currentFont ?? {}) };
  if (patch.bold !== undefined)
    if (patch.bold === null) delete font.bold;
    else font.bold = patch.bold;
  if (patch.italic !== undefined)
    if (patch.italic === null) delete font.italic;
    else font.italic = patch.italic;
  if (patch.underline !== undefined)
    if (patch.underline === null) delete font.underline;
    else font.underline = patch.underline;
  if (patch.strike !== undefined)
    if (patch.strike === null) delete font.strike;
    else font.strike = patch.strike;
  if (patch.fontSizePt !== undefined)
    if (patch.fontSizePt === null) delete font.sizePt;
    else font.sizePt = patch.fontSizePt;
  if (patch.fontName !== undefined)
    if (patch.fontName === null) delete font.name;
    else font.name = patch.fontName;
  if (patch.textColor !== undefined)
    if (patch.textColor === null) delete font.color;
    else font.color = patch.textColor;
  const desired: ResolvedStyle = {
    numFmtId,
    font,
    borderThin: thinBorderOf(table.borders[borderId]),
    xfId: (xf ? attr(xf, 'xfId') : undefined) ?? '0',
    ...(fontPatched || currentFont !== undefined ? {} : { fontKeepId: fontId })
  };
  const horizontal = alignment ? attr(alignment, 'horizontal') : undefined;
  const vertical = alignment ? attr(alignment, 'vertical') : undefined;
  const wrap = alignment ? attr(alignment, 'wrapText') : undefined;
  if (horizontal) desired.horizontal = horizontal;
  if (vertical) desired.vertical = vertical;
  if (wrap !== undefined) desired.wrapText = !['0', 'false'].includes(wrap);
  if (patch.align !== undefined)
    if (patch.align === null) delete desired.horizontal;
    else desired.horizontal = patch.align;
  if (patch.vertical !== undefined)
    if (patch.vertical === null) delete desired.vertical;
    else desired.vertical = patch.vertical;
  if (patch.wrapText !== undefined)
    if (patch.wrapText === null) delete desired.wrapText;
    else desired.wrapText = patch.wrapText;
  const currentFill = canonicalFillOf(table.fills[fillId]);
  if (patch.fillColor !== undefined) {
    if (patch.fillColor !== null) desired.fill = patch.fillColor.toUpperCase();
  } else if (currentFill) desired.fill = currentFill;
  else if (fillId > 0) desired.fillKeepId = fillId;
  if (patch.border !== undefined) desired.borderThin = patch.border === 'thin';
  else if (borderId > 0 && !desired.borderThin) desired.borderKeepId = borderId;
  if (patch.numberFormat !== undefined) {
    if (patch.numberFormat === null) desired.numFmtId = 0;
    else {
      const builtin = BUILTIN_NUMBER_FORMATS.get(patch.numberFormat);
      if (builtin !== undefined) desired.numFmtId = builtin;
      else {
        desired.numFmtId = -1;
        desired.numFmtCode = patch.numberFormat;
      }
    }
  } else {
    const carried = table.numFmts.get(numFmtId);
    if (carried !== undefined) desired.numFmtCode = carried;
  }
  return desired;
}

function sameFont(left: CanonicalFont, right: CanonicalFont): boolean {
  return (
    left.bold === right.bold &&
    left.italic === right.italic &&
    left.underline === right.underline &&
    left.strike === right.strike &&
    left.sizePt === right.sizePt &&
    left.name === right.name &&
    left.color === right.color
  );
}

function fontMarkup(font: CanonicalFont, prefix: string): string {
  const name = (local: string): string => (prefix ? `${prefix}:${local}` : local);
  const parts: string[] = [];
  if (font.bold) parts.push(`<${name('b')}/>`);
  if (font.italic) parts.push(`<${name('i')}/>`);
  if (font.strike) parts.push(`<${name('strike')}/>`);
  if (font.underline) parts.push(`<${name('u')} val="single"/>`);
  if (font.sizePt !== undefined) parts.push(`<${name('sz')} val="${font.sizePt}"/>`);
  if (font.color) parts.push(`<${name('color')} rgb="FF${font.color.slice(1)}"/>`);
  if (font.name) parts.push(`<${name('name')} val="${xmlAttribute(font.name)}"/>`);
  return `<${name('font')}>${parts.join('')}</${name('font')}>`;
}

const CONTAINER_CHILD_LOCALS: Record<string, string> = {
  numFmts: 'numFmt',
  fonts: 'font',
  fills: 'fill',
  borders: 'border',
  cellXfs: 'xf'
};

/** Append one child to a styles.xml container and bump its count attribute.
 * Re-parses the table afterwards so later appends see fresh offsets. */
function appendContainerChild(table: StyleTable, container: XmlElement, markup: string): void {
  const encoder = new TextEncoder();
  const childLocal = CONTAINER_CHILD_LOCALS[container.localName]!;
  const count = directChildren(container, SHEET, childLocal).length + 1;
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  if (container.end === container.openEnd) {
    // Self-closing container: expand it in one replacement.
    const open = new TextDecoder().decode(
      table.source.subarray(container.start, container.openEnd)
    );
    const replacement = `${open
      .replace(/ count="\d+"/, ` count="${count}"`)
      .replace(/\/>$/, '>')}${markup}</${container.rawName}>`;
    patches.push({
      start: container.start,
      end: container.end,
      bytes: encoder.encode(replacement)
    });
  } else {
    const open = new TextDecoder().decode(
      table.source.subarray(container.start, container.openEnd)
    );
    const nextOpen = / count="\d+"/.test(open)
      ? open.replace(/ count="\d+"/, ` count="${count}"`)
      : `${open.replace(/\/?>$/, '')} count="${count}">`;
    if (nextOpen !== open)
      patches.push({
        start: container.start,
        end: container.openEnd,
        bytes: encoder.encode(nextOpen)
      });
    patches.push({
      start: container.closeStart,
      end: container.closeStart,
      bytes: encoder.encode(markup)
    });
  }
  table.source = applyBytePatches(table.source, patches);
  refreshStyleTable(table);
}

/** Qualify a local name with the container's namespace prefix, so appended
 * markup stays in the spreadsheetml namespace whatever prefix the file uses. */
function qualify(prefix: string, local: string): string {
  return prefix ? `${prefix}:${local}` : local;
}

/** Append a numFmt entry, creating the numFmts container (the first
 * styleSheet child per the CT_Stylesheet sequence) when absent. */
function appendNumberFormat(table: StyleTable, code: string): number {
  let next = CUSTOM_NUMBER_FORMAT_BASE;
  for (const id of table.numFmts.keys()) if (id >= next) next = id + 1;
  const prefix = (table.numFmtsContainer ?? table.root).prefix;
  const name = (local: string): string => qualify(prefix, local);
  const markup = `<${name('numFmt')} numFmtId="${next}" formatCode="${xmlAttribute(code)}"/>`;
  if (table.numFmtsContainer) appendContainerChild(table, table.numFmtsContainer, markup);
  else
    table.source = applyBytePatches(table.source, [
      {
        start: table.root.openEnd,
        end: table.root.openEnd,
        bytes: new TextEncoder().encode(
          `<${name('numFmts')} count="1">${markup}</${name('numFmts')}>`
        )
      }
    ]);
  refreshStyleTable(table);
  return next;
}

/** Resolve a desired style to a cellXfs index, appending font/fill/border/
 * numFmt/xf entries only when no existing entry already matches. */
function resolveStyle(table: StyleTable, desired: ResolvedStyle): number {
  let numFmtId = desired.numFmtId;
  if (numFmtId === -1) {
    const code = desired.numFmtCode!;
    let existing: number | undefined;
    for (const [id, known] of table.numFmts) if (known === code) existing = id;
    numFmtId = existing ?? appendNumberFormat(table, code);
  }
  let fontId = desired.fontKeepId;
  if (fontId === undefined) {
    fontId = table.fonts.findIndex((element) => {
      const canonical = canonicalFont(element);
      return canonical !== undefined && sameFont(canonical, desired.font);
    });
    if (fontId < 0) {
      fontId = table.fonts.length;
      appendContainerChild(
        table,
        table.fontsContainer,
        fontMarkup(desired.font, table.fontsContainer.prefix)
      );
    }
  }
  let fillId = desired.fillKeepId;
  if (fillId === undefined) {
    fillId = 0;
    if (desired.fill) {
      fillId = table.fills.findIndex((element) => canonicalFillOf(element) === desired.fill);
      if (fillId < 0) {
        fillId = table.fills.length;
        const name = (local: string): string => qualify(table.fillsContainer.prefix, local);
        appendContainerChild(
          table,
          table.fillsContainer,
          `<${name('fill')}><${name('patternFill')} patternType="solid">` +
            `<${name('fgColor')} rgb="FF${desired.fill.slice(1)}"/></${name('patternFill')}></${name('fill')}>`
        );
      }
    }
  }
  let borderId = desired.borderKeepId;
  if (borderId === undefined) {
    borderId = 0;
    if (desired.borderThin) {
      borderId = table.borders.findIndex((element) => thinBorderOf(element));
      if (borderId < 0) {
        borderId = table.borders.length;
        const name = (local: string): string => qualify(table.bordersContainer.prefix, local);
        const side =
          `<${name('left')} style="thin"><${name('color')} auto="1"/></${name('left')}>` +
          `<${name('right')} style="thin"><${name('color')} auto="1"/></${name('right')}>` +
          `<${name('top')} style="thin"><${name('color')} auto="1"/></${name('top')}>` +
          `<${name('bottom')} style="thin"><${name('color')} auto="1"/></${name('bottom')}>`;
        appendContainerChild(
          table,
          table.bordersContainer,
          `<${name('border')}>${side}<${name('diagonal')}/></${name('border')}>`
        );
      }
    }
  }
  const xfName = (local: string): string => qualify(table.cellXfsContainer.prefix, local);
  const alignment =
    desired.horizontal !== undefined ||
    desired.vertical !== undefined ||
    desired.wrapText !== undefined
      ? `<${xfName('alignment')}${desired.horizontal ? ` horizontal="${desired.horizontal}"` : ''}${
          desired.vertical ? ` vertical="${desired.vertical}"` : ''
        }${desired.wrapText !== undefined ? ` wrapText="${desired.wrapText ? 1 : 0}"` : ''}/>`
      : '';
  const existingXf = table.cellXfs.findIndex((element) =>
    xfMatches(element, {
      numFmtId,
      fontId,
      fillId,
      borderId,
      xfId: Number(desired.xfId),
      ...(desired.horizontal !== undefined ? { horizontal: desired.horizontal } : {}),
      ...(desired.vertical !== undefined ? { vertical: desired.vertical } : {}),
      ...(desired.wrapText !== undefined ? { wrapText: desired.wrapText } : {})
    })
  );
  if (existingXf >= 0) return existingXf;
  const markup =
    `<${xfName('xf')} numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}"` +
    ` xfId="${desired.xfId}"${numFmtId !== 0 ? ' applyNumberFormat="1"' : ''}` +
    `${fontId !== 0 ? ' applyFont="1"' : ''}${fillId !== 0 ? ' applyFill="1"' : ''}` +
    `${borderId !== 0 ? ' applyBorder="1"' : ''}${alignment ? ' applyAlignment="1"' : ''}` +
    `>${alignment}</${xfName('xf')}>`;
  appendContainerChild(table, table.cellXfsContainer, markup);
  return table.cellXfs.length - 1;
}

const XF_MATCH_ATTRS = new Set([
  'numFmtId',
  'fontId',
  'fillId',
  'borderId',
  'xfId',
  'applyNumberFormat',
  'applyFont',
  'applyFill',
  'applyBorder',
  'applyAlignment'
]);

function xfMatches(
  element: XmlElement,
  target: {
    numFmtId: number;
    fontId: number;
    fillId: number;
    borderId: number;
    xfId: number;
    horizontal?: string;
    vertical?: string;
    wrapText?: boolean;
  }
): boolean {
  if (element.attrs.some((item) => !XF_MATCH_ATTRS.has(item.localName))) return false;
  if (
    Number(attr(element, 'numFmtId') ?? 0) !== target.numFmtId ||
    Number(attr(element, 'fontId') ?? 0) !== target.fontId ||
    Number(attr(element, 'fillId') ?? 0) !== target.fillId ||
    Number(attr(element, 'borderId') ?? 0) !== target.borderId ||
    Number(attr(element, 'xfId') ?? 0) !== target.xfId
  )
    return false;
  if (
    element.children.some(
      (node) => node.kind === 'element' && (node.ns !== SHEET || node.localName !== 'alignment')
    )
  )
    return false;
  const alignment = child(element, 'alignment');
  if (
    alignment?.attrs.some(
      (item) => !['horizontal', 'vertical', 'wrapText'].includes(item.localName)
    )
  )
    return false;
  const horizontal = alignment ? attr(alignment, 'horizontal') : undefined;
  const vertical = alignment ? attr(alignment, 'vertical') : undefined;
  const wrap = alignment ? attr(alignment, 'wrapText') : undefined;
  return (
    (horizontal ?? undefined) === target.horizontal &&
    (vertical ?? undefined) === target.vertical &&
    (wrap !== undefined ? !['0', 'false'].includes(wrap) : undefined) === target.wrapText
  );
}

/** Rewrite the style index of every cell in the range, creating styled empty
 * cells where the range covers gaps (Excel styles the whole selection). */
function patchRangeStyle(
  source: Uint8Array,
  bounds: RangeBounds,
  styleOf: (current: number) => number
): Uint8Array {
  const root = parseXml(source);
  const data = child(root, 'sheetData');
  if (!data) throw new OfficeError('operationUnsupported', 'Worksheet has no editable sheet data.');
  if (
    data.children.some((node) =>
      node.kind === 'element'
        ? node.ns !== SHEET || node.localName !== 'row'
        : node.kind !== 'text' || node.text.trim() !== ''
    )
  )
    throw new OfficeError('operationUnsupported', 'Worksheet data has unsupported content.');
  const decoder = new TextDecoder();
  const defaultStyle = styleOf(0);
  const restyleTag = (raw: string, next: number): string => {
    const tagEnd = raw.indexOf('>');
    const tag = raw.slice(0, tagEnd + 1);
    const body = raw.slice(tagEnd + 1);
    const styled =
      next === 0
        ? tag.replace(/ s="\d+"/, '')
        : / s="\d+"/.test(tag)
          ? tag.replace(/ s="\d+"/, ` s="${next}"`)
          : tag.endsWith('/>')
            ? `${tag.slice(0, -2)} s="${next}"/>`
            : `${tag.slice(0, -1)} s="${next}">`;
    return styled + body;
  };
  const cellEditable = (cell: XmlElement): boolean =>
    !cell.attrs.some((item) => !['r', 's', 't'].includes(item.localName)) &&
    !cell.children.some((node) =>
      node.kind === 'element'
        ? node.ns !== SHEET || !['f', 'v', 'is'].includes(node.localName)
        : node.kind === 'other' || (node.kind === 'text' && node.text.trim() !== '')
    ) &&
    !child(cell, 'f')?.attrs.length;
  const rowMarkup = (rowNumber: number, existing?: XmlElement): string => {
    const prefix = existing?.prefix ?? data.prefix;
    const cells = existing ? directChildren(existing, SHEET, 'c') : [];
    if (
      existing &&
      existing.children.some((node) =>
        node.kind === 'element'
          ? node.ns !== SHEET || node.localName !== 'c'
          : node.kind !== 'text' || node.text.trim() !== ''
      )
    )
      throw new OfficeError('operationUnsupported', 'Worksheet row has unsupported content.');
    const result: string[] = [];
    let previousColumn = 0;
    let nextTarget = bounds.left;
    const fillTarget = (column: number): void => {
      if (defaultStyle !== 0)
        result.push(
          `<${prefix ? `${prefix}:c` : 'c'} r="${cellName(rowNumber, column)}" s="${defaultStyle}"/>`
        );
    };
    for (const cell of cells) {
      const reference = attr(cell, 'r');
      const position = reference
        ? cellPosition(reference)
        : { row: rowNumber, column: previousColumn + 1 };
      if (!position || position.row !== rowNumber || position.column <= previousColumn)
        throw new OfficeError('packageInvalid', 'Worksheet cell reference is invalid.');
      previousColumn = position.column;
      while (nextTarget < position.column && nextTarget <= bounds.right) {
        fillTarget(nextTarget);
        nextTarget += 1;
      }
      if (position.column < bounds.left || position.column > bounds.right) {
        if (reference) result.push(decoder.decode(source.subarray(cell.start, cell.end)));
        else {
          const open = openMarkup(cell, { r: cellName(rowNumber, position.column) });
          result.push(
            cell.end === cell.openEnd
              ? open
              : open + decoder.decode(source.subarray(cell.openEnd, cell.end))
          );
        }
        continue;
      }
      if (!cellEditable(cell))
        throw new OfficeError('operationUnsupported', 'Range cell has unsupported metadata.');
      const current = attr(cell, 's') === undefined ? 0 : Number(attr(cell, 's'));
      const next = styleOf(current);
      result.push(
        next === current
          ? decoder.decode(source.subarray(cell.start, cell.end))
          : restyleTag(decoder.decode(source.subarray(cell.start, cell.end)), next)
      );
      nextTarget = position.column + 1;
    }
    while (nextTarget <= bounds.right) {
      fillTarget(nextTarget);
      nextTarget += 1;
    }
    if (!existing && result.length === 0) return '';
    const name = existing?.rawName ?? (prefix ? `${prefix}:row` : 'row');
    const open = existing
      ? openMarkup(existing, { r: String(rowNumber) }).replace(/\/>$/, '>')
      : `<${name} r="${rowNumber}">`;
    return `${open}${result.join('')}</${name}>`;
  };
  const output: string[] = [];
  let previousRow = 0;
  let nextTarget = bounds.top;
  for (const row of directChildren(data, SHEET, 'row')) {
    const number = attr(row, 'r') === undefined ? previousRow + 1 : Number(attr(row, 'r'));
    if (!Number.isInteger(number) || number <= previousRow || number > 1_048_576)
      throw new OfficeError('packageInvalid', 'Worksheet row index is invalid.');
    previousRow = number;
    while (nextTarget < number && nextTarget <= bounds.bottom) {
      output.push(rowMarkup(nextTarget));
      nextTarget += 1;
    }
    if (number < bounds.top || number > bounds.bottom) {
      output.push(decoder.decode(source.subarray(row.start, row.end)));
      continue;
    }
    output.push(rowMarkup(number, row));
    nextTarget = number + 1;
  }
  while (nextTarget <= bounds.bottom) {
    output.push(rowMarkup(nextTarget));
    nextTarget += 1;
  }
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (data.end === data.openEnd)
    return applyBytePatches(source, [
      {
        start: data.start,
        end: data.end,
        bytes: encode(`${openMarkup(data, {}).slice(0, -2)}>${output.join('')}</${data.rawName}>`)
      }
    ]);
  return applyBytePatches(source, [
    { start: data.openEnd, end: data.closeStart, bytes: encode(output.join('')) }
  ]);
}

// Sort keys follow the spreadsheet convention: numbers, then text, then
// booleans, then errors; blanks always land last regardless of direction.
interface SortKey {
  rank: number;
  number: number;
  text: string;
}

function sortKeyOf(cell: SheetCell | undefined): SortKey {
  if (!cell || (cell.value === '' && cell.formula === '')) return { rank: 4, number: 0, text: '' };
  if (cell.type === 'b') return { rank: 2, number: cell.rawValue === '1' ? 1 : 0, text: '' };
  if (cell.type === 'e') return { rank: 3, number: 0, text: cell.value };
  if (cell.type !== 's' && cell.type !== 'inlineStr') {
    const numeric = Number(cell.value);
    if (cell.value !== '' && Number.isFinite(numeric))
      return { rank: 0, number: numeric, text: '' };
  }
  return { rank: 1, number: 0, text: cell.value };
}

function compareSortKeys(left: SortKey, right: SortKey, descending: boolean): number {
  if (left.rank !== right.rank) {
    if (left.rank === 4) return 1;
    if (right.rank === 4) return -1;
    return descending ? right.rank - left.rank : left.rank - right.rank;
  }
  let delta: number;
  if (left.rank === 0 || left.rank === 2) delta = left.number - right.number;
  else delta = left.text < right.text ? -1 : left.text > right.text ? 1 : 0;
  return descending ? -delta : delta;
}

// Sorting moves whole rows of the contiguous region so row relationships
// stay intact: every region cell (value, formula text and cell style alike)
// keeps its bytes and only the row part of its reference is rewritten.
// Formula text is deliberately left verbatim — like a spreadsheet sort, a
// relative reference is reinterpreted from the row's new position, and the
// recalculation pass after apply refreshes caches against that arrangement.
function patchSortRange(
  source: Uint8Array,
  bounds: RangeBounds,
  regionLeft: number,
  regionRight: number,
  sortColumn: number,
  descending: boolean,
  firstRow: number,
  keyByRow: Map<number, SheetCell>
): Uint8Array {
  const root = parseXml(source);
  const data = child(root, 'sheetData');
  if (!data) throw new OfficeError('operationUnsupported', 'Worksheet has no editable sheet data.');
  if (
    data.children.some((node) =>
      node.kind === 'element'
        ? node.ns !== SHEET || node.localName !== 'row'
        : node.kind !== 'text' || node.text.trim() !== ''
    )
  )
    throw new OfficeError('operationUnsupported', 'Worksheet data has unsupported content.');
  const decoder = new TextDecoder();
  const cellSortable = (cell: XmlElement): boolean =>
    !cell.attrs.some((item) => !['r', 's', 't'].includes(item.localName)) &&
    !cell.children.some((node) =>
      node.kind === 'element'
        ? node.ns !== SHEET || !['f', 'v', 'is'].includes(node.localName)
        : node.kind === 'other' || (node.kind === 'text' && node.text.trim() !== '')
    ) &&
    !child(cell, 'f')?.attrs.length;
  interface SortableCell {
    column: number;
    element: XmlElement;
  }
  interface SortableRow {
    number: number;
    open: string;
    openExpanded: string;
    outside: Array<{ column: number; raw: string }>;
    region: SortableCell[];
  }
  const rows = new Map<number, SortableRow>();
  let previousRow = 0;
  for (const row of directChildren(data, SHEET, 'row')) {
    const number = attr(row, 'r') === undefined ? previousRow + 1 : Number(attr(row, 'r'));
    if (!Number.isInteger(number) || number <= previousRow || number > 1_048_576)
      throw new OfficeError('packageInvalid', 'Worksheet row index is invalid.');
    previousRow = number;
    if (number < bounds.top || number > bounds.bottom) continue;
    if (
      row.children.some((node) =>
        node.kind === 'element'
          ? node.ns !== SHEET || node.localName !== 'c'
          : node.kind !== 'text' || node.text.trim() !== ''
      )
    )
      throw new OfficeError('operationUnsupported', 'Worksheet row has unsupported content.');
    const outside: Array<{ column: number; raw: string }> = [];
    const region: SortableCell[] = [];
    let previousColumn = 0;
    for (const cell of directChildren(row, SHEET, 'c')) {
      const reference = attr(cell, 'r');
      const position = reference
        ? cellPosition(reference)
        : { row: number, column: previousColumn + 1 };
      if (!position || position.row !== number || position.column <= previousColumn)
        throw new OfficeError('packageInvalid', 'Worksheet cell reference is invalid.');
      previousColumn = position.column;
      if (!cellSortable(cell))
        throw new OfficeError('operationUnsupported', 'Sort cell has unsupported metadata.');
      if (position.column < regionLeft || position.column > regionRight)
        outside.push({
          column: position.column,
          raw: decoder.decode(source.subarray(cell.start, cell.end))
        });
      else region.push({ column: position.column, element: cell });
    }
    rows.set(number, {
      number,
      open: openMarkup(row, { r: String(number) }),
      openExpanded: openMarkup(row, { r: String(number) }).replace(/\/>$/, '>'),
      outside,
      region
    });
  }
  const order = Array.from(
    { length: bounds.bottom - firstRow + 1 },
    (_, index) => firstRow + index
  );
  const ranking = order
    .map((number, index) => ({ number, index, key: sortKeyOf(keyByRow.get(number)) }))
    .sort((left, right) => {
      const delta = compareSortKeys(left.key, right.key, descending);
      return delta !== 0 ? delta : left.index - right.index;
    });
  const rewriteCell = (cell: SortableCell, rowNumber: number): string => {
    const target = cellName(rowNumber, cell.column);
    if (attr(cell.element, 'r') !== undefined)
      return decoder
        .decode(source.subarray(cell.element.start, cell.element.end))
        .replace(/ r="[^"]*"/, ` r="${target}"`);
    const raw = decoder.decode(source.subarray(cell.element.start, cell.element.end));
    const tagEnd = raw.indexOf('>');
    const tag = raw.slice(0, tagEnd + 1);
    const body = raw.slice(tagEnd + 1);
    return tag.endsWith('/>')
      ? `${tag.slice(0, -2)} r="${target}"/>${body}`
      : `${tag.slice(0, -1)} r="${target}">${body}`;
  };
  const rowName = data.prefix ? `${data.prefix}:row` : 'row';
  const output: string[] = [];
  // Positions inside the span that have no row element yet still receive
  // travelling cells; they need a fresh shell emitted in document order.
  const pending: Array<{ number: number; markup: string }> = [];
  for (let number = firstRow; number <= bounds.bottom; number += 1) {
    if (rows.has(number)) continue;
    const incoming = rows.get(ranking[number - firstRow]!.number);
    const regionMarkup = (incoming?.region ?? []).map((cell) => rewriteCell(cell, number));
    if (regionMarkup.length === 0) continue;
    pending.push({
      number,
      markup: `<${rowName} r="${number}">${regionMarkup.join('')}</${rowName}>`
    });
  }
  let pendingIndex = 0;
  const flushPending = (before: number): void => {
    while (pendingIndex < pending.length && pending[pendingIndex]!.number < before) {
      output.push(pending[pendingIndex]!.markup);
      pendingIndex += 1;
    }
  };
  let previousOutputRow = 0;
  for (const row of directChildren(data, SHEET, 'row')) {
    const number = attr(row, 'r') === undefined ? previousOutputRow + 1 : Number(attr(row, 'r'));
    previousOutputRow = number;
    flushPending(number);
    if (number < firstRow || number > bounds.bottom) {
      output.push(decoder.decode(source.subarray(row.start, row.end)));
      continue;
    }
    const incoming = rows.get(ranking[number - firstRow]!.number);
    const position = rows.get(number);
    const regionMarkup = (incoming?.region ?? []).map((cell) => rewriteCell(cell, number));
    const before = (position?.outside ?? [])
      .filter((cell) => cell.column < regionLeft)
      .map((cell) => cell.raw);
    const after = (position?.outside ?? [])
      .filter((cell) => cell.column > regionRight)
      .map((cell) => cell.raw);
    // A row shell keeps the attributes (height, style) of the position it
    // occupies; only the region cells travelling through the sort move.
    if (before.length === 0 && regionMarkup.length === 0 && after.length === 0) {
      if (position)
        output.push(position.open.endsWith('/>') ? position.open : `${position.open}</${rowName}>`);
      continue;
    }
    const open = position ? position.openExpanded : `<${rowName} r="${number}">`;
    output.push(`${open}${before.join('')}${regionMarkup.join('')}${after.join('')}</${rowName}>`);
  }
  flushPending(Number.MAX_SAFE_INTEGER);
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (data.end === data.openEnd)
    return applyBytePatches(source, [
      {
        start: data.start,
        end: data.end,
        bytes: encode(`${openMarkup(data, {}).slice(0, -2)}>${output.join('')}</${data.rawName}>`)
      }
    ]);
  return applyBytePatches(source, [
    { start: data.openEnd, end: data.closeStart, bytes: encode(output.join('')) }
  ]);
}

const WORKBOOK_CHILD_ORDER = [
  'fileVersion',
  'fileSharing',
  'workbookPr',
  'workbookProtection',
  'bookViews',
  'sheets',
  'functionGroups',
  'externalReferences',
  'definedNames',
  'calcPr',
  'oleSize',
  'customWorkbookViews',
  'pivotCaches',
  'smartTagPr',
  'smartTagTypes',
  'webPublishing',
  'fileRecoveryPr',
  'webPublishObjects',
  'extLst'
];

function insertWorkbookChild(
  source: Uint8Array,
  root: XmlElement,
  local: string,
  markup: string
): Uint8Array {
  const position = WORKBOOK_CHILD_ORDER.indexOf(local);
  if (position < 0 || root.end === root.openEnd)
    throw new OfficeError('operationUnsupported', 'Workbook structure cannot be safely extended.');
  let offset = root.closeStart;
  for (const node of root.children) {
    if (node.kind !== 'element') continue;
    const index = node.ns === SHEET ? WORKBOOK_CHILD_ORDER.indexOf(node.localName) : -1;
    if (index < 0)
      throw new OfficeError('operationUnsupported', 'Workbook has an unknown direct extension.');
    if (index > position) {
      offset = node.start;
      break;
    }
  }
  return applyBytePatches(source, [
    { start: offset, end: offset, bytes: new TextEncoder().encode(markup) }
  ]);
}

function workbookStructureSafety(
  archive: OoxmlPackage,
  catalog: SheetEntry[]
): { protected: boolean; structureSafe: boolean } {
  const safety = workbookSafety(archive);
  const strings = sharedStrings(archive);
  const sheets = catalog.map((sheet) => sheetData(archive, sheet, strings));
  const protectedWorkbook = safety.protected || sheets.some((sheet) => sheet.protected);
  return {
    protected: protectedWorkbook,
    structureSafe:
      !protectedWorkbook &&
      !safety.namedReferences &&
      !safety.packageConstraint &&
      !archive.has('xl/calcChain.xml') &&
      sheets.every((sheet) => !sheet.formula)
  };
}

function nextWorksheetIdentity(
  archive: OoxmlPackage,
  catalog: SheetEntry[]
): {
  sheetId: string;
  part: string;
} {
  const max = catalog.reduce((value, sheet) => {
    const id = BigInt(sheet.id.slice(1));
    return id > value ? id : value;
  }, 0n);
  if (max >= 2_147_483_647n)
    throw new OfficeError('operationUnsupported', 'Workbook sheet IDs exceed the safe range.');
  for (let index = 1; index <= 10_000; index += 1) {
    const part = `xl/worksheets/sheet${index}.xml`;
    if (!archive.has(part)) return { sheetId: String(max + 1n), part };
  }
  throw new OfficeError('operationUnsupported', 'Workbook worksheet parts exceed the safe range.');
}

function appendWorkbookSheet(
  source: Uint8Array,
  sheetId: string,
  name: string,
  relationId: string
): Uint8Array {
  const root = parseXml(source);
  if (root.ns !== SHEET || root.localName !== 'workbook')
    throw new OfficeError('packageInvalid', 'Workbook root is invalid.');
  const sheets = directChildren(root, SHEET, 'sheets');
  if (sheets.length !== 1)
    throw new OfficeError('packageInvalid', 'Workbook sheet list is invalid.');
  const existing = directChildren(sheets[0]!, SHEET, 'sheet')[0];
  if (!existing) throw new OfficeError('packageInvalid', 'Workbook has no worksheet.');
  const relationAttribute = existing.attrs.find(
    (item) => item.ns === REL && item.localName === 'id'
  )?.rawName;
  if (!relationAttribute)
    throw new OfficeError('packageInvalid', 'Workbook sheet relationship is invalid.');
  const prefix = existing.prefix ? `${existing.prefix}:` : '';
  const markup = `<${prefix}sheet name="${xmlAttribute(name)}" sheetId="${sheetId}" ${relationAttribute}="${xmlAttribute(relationId)}"/>`;
  const group = sheets[0]!;
  const bytes = new TextEncoder();
  if (group.end === group.openEnd)
    return applyBytePatches(source, [
      {
        start: group.start,
        end: group.end,
        bytes: bytes.encode(`${openMarkup(group, {}).slice(0, -2)}>${markup}</${group.rawName}>`)
      }
    ]);
  return applyBytePatches(source, [
    { start: group.closeStart, end: group.closeStart, bytes: bytes.encode(markup) }
  ]);
}

function appendWorksheetRelationship(
  source: Uint8Array,
  part: string
): { document: Uint8Array; relationId: string } {
  const root = parseXml(source);
  if (root.ns !== PACKAGE_REL || root.localName !== 'Relationships')
    throw new OfficeError('packageInvalid', 'Workbook relationships root is invalid.');
  const used = new Set(
    directChildren(root, PACKAGE_REL, 'Relationship').map((item) => attr(item, 'Id') ?? '')
  );
  let relationId = '';
  for (let index = 1; index <= 10_000; index += 1) {
    const candidate = `rId${index}`;
    if (!used.has(candidate)) {
      relationId = candidate;
      break;
    }
  }
  if (!relationId)
    throw new OfficeError('operationUnsupported', 'Workbook relationship IDs are exhausted.');
  const prefix = root.prefix ? `${root.prefix}:` : '';
  const markup = `<${prefix}Relationship Id="${relationId}" Type="${REL}/worksheet" Target="worksheets/${part.slice('xl/worksheets/'.length)}"/>`;
  const bytes = new TextEncoder();
  const document =
    root.end === root.openEnd
      ? applyBytePatches(source, [
          {
            start: root.start,
            end: root.end,
            bytes: bytes.encode(`${openMarkup(root, {}).slice(0, -2)}>${markup}</${root.rawName}>`)
          }
        ])
      : applyBytePatches(source, [
          { start: root.closeStart, end: root.closeStart, bytes: bytes.encode(markup) }
        ]);
  return { document, relationId };
}

function appendWorksheetContentType(source: Uint8Array, part: string): Uint8Array {
  const root = parseXml(source);
  if (root.ns !== CONTENT_TYPES || root.localName !== 'Types')
    throw new OfficeError('packageInvalid', 'Workbook content types root is invalid.');
  if (
    directChildren(root, CONTENT_TYPES, 'Override').some(
      (item) => attr(item, 'PartName') === `/${part}`
    )
  )
    throw new OfficeError('packageInvalid', 'Workbook worksheet content type already exists.');
  const prefix = root.prefix ? `${root.prefix}:` : '';
  const markup = `<${prefix}Override PartName="/${part}" ContentType="${WORKSHEET_CONTENT_TYPE}"/>`;
  const bytes = new TextEncoder();
  if (root.end === root.openEnd)
    return applyBytePatches(source, [
      {
        start: root.start,
        end: root.end,
        bytes: bytes.encode(`${openMarkup(root, {}).slice(0, -2)}>${markup}</${root.rawName}>`)
      }
    ]);
  return applyBytePatches(source, [
    { start: root.closeStart, end: root.closeStart, bytes: bytes.encode(markup) }
  ]);
}

function renameWorkbookSheet(
  source: Uint8Array,
  index: number,
  previous: string,
  name: string
): Uint8Array {
  const root = parseXml(source);
  if (root.ns !== SHEET || root.localName !== 'workbook')
    throw new OfficeError('packageInvalid', 'Workbook root is invalid.');
  const group = child(root, 'sheets');
  const sheet = group ? directChildren(group, SHEET, 'sheet')[index] : undefined;
  if (!sheet || attr(sheet, 'name') !== previous)
    throw new OfficeError('packageInvalid', 'Workbook sheet list changed unexpectedly.');
  const patches = [
    {
      start: sheet.start,
      end: sheet.openEnd,
      bytes: new TextEncoder().encode(openMarkup(sheet, { name }))
    }
  ];
  const names = child(root, 'definedNames');
  const filters = names
    ? directChildren(names, SHEET, 'definedName').filter(
        (item) =>
          attr(item, 'name') === '_xlnm._FilterDatabase' &&
          attr(item, 'localSheetId') === String(index)
      )
    : [];
  if (filters.length > 1)
    throw new OfficeError('packageInvalid', 'Workbook has duplicate filter names.');
  const filter = filters[0];
  if (filter) {
    if (filter.children.some((item) => item.kind === 'element' || item.kind === 'other'))
      throw new OfficeError('operationUnsupported', 'Filter name has unsupported content.');
    const current = text(filter);
    if (current.length > 4096)
      throw new OfficeError('operationUnsupported', 'Filter name exceeds the safe edit limit.');
    const quoted = /^'((?:[^']|'')*)'!(.+)$/su.exec(current);
    const delimiter = quoted ? -1 : current.indexOf('!');
    const referenced = quoted
      ? quoted[1]!.replaceAll("''", "'")
      : delimiter > 0
        ? current.slice(0, delimiter)
        : '';
    const range = quoted ? quoted[2]! : delimiter > 0 ? current.slice(delimiter + 1) : '';
    if (referenced.toLocaleLowerCase('en-US') !== previous.toLocaleLowerCase('en-US') || !range)
      throw new OfficeError('operationUnsupported', 'Filter name does not match its worksheet.');
    patches.push({
      start: filter.openEnd,
      end: filter.closeStart,
      bytes: new TextEncoder().encode(escapeXmlText(`'${name.replaceAll("'", "''")}'!${range}`))
    });
  }
  return applyBytePatches(source, patches);
}

function deleteWorkbookSheet(
  source: Uint8Array,
  index: number,
  expected: SheetEntry
): { document: Uint8Array; relationshipId: string } {
  const root = parseXml(source);
  if (root.ns !== SHEET || root.localName !== 'workbook')
    throw new OfficeError('packageInvalid', 'Workbook root is invalid.');
  const groups = directChildren(root, SHEET, 'sheets');
  if (groups.length !== 1)
    throw new OfficeError('packageInvalid', 'Workbook sheet list is invalid.');
  const entries = directChildren(groups[0]!, SHEET, 'sheet');
  const selected = entries[index];
  const relationshipId = selected ? attr(selected, 'id', REL) : undefined;
  if (
    !selected ||
    attr(selected, 'sheetId') !== expected.id.slice(1) ||
    attr(selected, 'name') !== expected.name ||
    !relationshipId ||
    entries.filter((entry) => attr(entry, 'id', REL) === relationshipId).length !== 1
  )
    throw new OfficeError('packageInvalid', 'Workbook sheet list changed unexpectedly.');
  const visible = entries
    .map((entry, position) => ({ entry, position }))
    .filter(({ entry, position }) => {
      const state = attr(entry, 'state') ?? 'visible';
      if (!['visible', 'hidden', 'veryHidden'].includes(state))
        throw new OfficeError('operationUnsupported', 'Workbook sheet visibility is unsupported.');
      return position !== index && state === 'visible';
    });
  if (visible.length === 0)
    throw new OfficeError('operationInvalid', 'At least one visible worksheet must remain.');
  const fallback = visible[0]!.position > index ? visible[0]!.position - 1 : visible[0]!.position;
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [
    { start: selected.start, end: selected.end, bytes: new Uint8Array() }
  ];
  const views = child(root, 'bookViews');
  for (const view of views ? directChildren(views, SHEET, 'workbookView') : []) {
    const changes: Record<string, string> = {};
    for (const field of ['activeTab', 'firstSheet'] as const) {
      const current = attr(view, field);
      if (current === undefined) continue;
      const value = Number(current);
      if (!Number.isInteger(value) || value < 0 || value >= entries.length)
        throw new OfficeError('packageInvalid', 'Workbook sheet view index is invalid.');
      changes[field] = String(value === index ? fallback : value > index ? value - 1 : value);
    }
    if (Object.keys(changes).length > 0)
      patches.push({
        start: view.start,
        end: view.openEnd,
        bytes: encode(openMarkup(view, changes))
      });
  }
  const nameGroups = directChildren(root, SHEET, 'definedNames');
  if (nameGroups.length > 1)
    throw new OfficeError('packageInvalid', 'Workbook has multiple defined-name groups.');
  const nameGroup = nameGroups[0];
  if (nameGroup) {
    const names = directChildren(nameGroup, SHEET, 'definedName');
    if (
      nameGroup.children.some((node) =>
        node.kind === 'element'
          ? node.ns !== SHEET || node.localName !== 'definedName'
          : node.kind !== 'text' || node.text.trim() !== ''
      )
    )
      throw new OfficeError('operationUnsupported', 'Workbook defined names cannot be remapped.');
    let removedNames = 0;
    const namePatches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
    for (const name of names) {
      if (attr(name, 'name') !== '_xlnm._FilterDatabase')
        throw new OfficeError('operationUnsupported', 'Workbook contains named references.');
      const local = attr(name, 'localSheetId');
      const position = local === undefined ? NaN : Number(local);
      if (!Number.isInteger(position) || position < 0 || position >= entries.length)
        throw new OfficeError('packageInvalid', 'Workbook filter sheet index is invalid.');
      if (position === index) {
        removedNames += 1;
        namePatches.push({ start: name.start, end: name.end, bytes: new Uint8Array() });
      } else if (position > index) {
        namePatches.push({
          start: name.start,
          end: name.openEnd,
          bytes: encode(openMarkup(name, { localSheetId: String(position - 1) }))
        });
      }
    }
    if (names.length > 0 && removedNames === names.length)
      patches.push({ start: nameGroup.start, end: nameGroup.end, bytes: new Uint8Array() });
    else patches.push(...namePatches);
  }
  return { document: applyBytePatches(source, patches), relationshipId };
}

function deleteWorkbookRelationship(source: Uint8Array, id: string): Uint8Array {
  const root = parseXml(source);
  if (root.ns !== PACKAGE_REL || root.localName !== 'Relationships')
    throw new OfficeError('packageInvalid', 'Workbook relationships root is invalid.');
  const matches = directChildren(root, PACKAGE_REL, 'Relationship').filter(
    (item) => attr(item, 'Id') === id
  );
  if (matches.length !== 1 || !attr(matches[0]!, 'Type')?.endsWith('/worksheet'))
    throw new OfficeError('packageInvalid', 'Workbook worksheet relationship is invalid.');
  return applyBytePatches(source, [
    { start: matches[0]!.start, end: matches[0]!.end, bytes: new Uint8Array() }
  ]);
}

function deleteWorksheetContentType(source: Uint8Array, part: string): Uint8Array {
  const root = parseXml(source);
  if (root.ns !== CONTENT_TYPES || root.localName !== 'Types')
    throw new OfficeError('packageInvalid', 'Workbook content types root is invalid.');
  const matches = directChildren(root, CONTENT_TYPES, 'Override').filter(
    (item) => attr(item, 'PartName') === `/${part}`
  );
  if (matches.length !== 1 || attr(matches[0]!, 'ContentType') !== WORKSHEET_CONTENT_TYPE)
    throw new OfficeError('packageInvalid', 'Workbook worksheet content type is invalid.');
  return applyBytePatches(source, [
    { start: matches[0]!.start, end: matches[0]!.end, bytes: new Uint8Array() }
  ]);
}

function patchFilterName(
  source: Uint8Array,
  index: number,
  sheetName: string,
  range: RangeBounds,
  enabled: boolean
): Uint8Array {
  const root = parseXml(source);
  if (root.ns !== SHEET || root.localName !== 'workbook')
    throw new OfficeError('packageInvalid', 'Workbook root is invalid.');
  const groups = directChildren(root, SHEET, 'definedNames');
  if (groups.length > 1)
    throw new OfficeError('packageInvalid', 'Workbook has multiple defined-name groups.');
  const group = groups[0];
  const names = group ? directChildren(group, SHEET, 'definedName') : [];
  if (
    group &&
    group.children.some((node) =>
      node.kind === 'element'
        ? node.ns !== SHEET || node.localName !== 'definedName'
        : node.kind !== 'text' || node.text.trim() !== ''
    )
  )
    throw new OfficeError(
      'operationUnsupported',
      'Workbook defined-name group has unsupported content.'
    );
  const matching = names.filter(
    (name) =>
      attr(name, 'name') === '_xlnm._FilterDatabase' && attr(name, 'localSheetId') === String(index)
  );
  if (matching.length > 1)
    throw new OfficeError('packageInvalid', 'Workbook has duplicate filter names.');
  const existing = matching[0];
  if (
    existing &&
    existing.children.some((node) => node.kind === 'element' || node.kind === 'other')
  )
    throw new OfficeError('operationUnsupported', 'Filter name has unsupported content.');
  if (!enabled) {
    if (!existing || !group) return source;
    if (names.length === 1)
      return applyBytePatches(source, [
        { start: group.start, end: group.end, bytes: new Uint8Array() }
      ]);
    return applyBytePatches(source, [
      { start: existing.start, end: existing.end, bytes: new Uint8Array() }
    ]);
  }
  const absolute = (row: number, column: number): string => {
    const cell = cellName(row, column);
    return `$${cell.slice(0, -String(row).length)}$${row}`;
  };
  const start = absolute(range.top, range.left);
  const end = absolute(range.bottom, range.right);
  const value = `'${sheetName.replaceAll("'", "''")}'!${start}:${end}`;
  const prefix = existing?.prefix ?? group?.prefix ?? root.prefix;
  const name = prefix ? `${prefix}:definedName` : 'definedName';
  const markup = `<${name} name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${escapeXmlText(value)}</${name}>`;
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
  if (existing)
    return applyBytePatches(source, [
      { start: existing.start, end: existing.end, bytes: encode(markup) }
    ]);
  if (group && group.end === group.openEnd)
    return applyBytePatches(source, [
      {
        start: group.start,
        end: group.end,
        bytes: encode(`${openMarkup(group, {}).slice(0, -2)}>${markup}</${group.rawName}>`)
      }
    ]);
  if (group)
    return applyBytePatches(source, [
      { start: group.closeStart, end: group.closeStart, bytes: encode(markup) }
    ]);
  const container = prefix ? `${prefix}:definedNames` : 'definedNames';
  return insertWorkbookChild(
    source,
    root,
    'definedNames',
    `<${container}>${markup}</${container}>`
  );
}

function requestWorkbookRecalculation(source: Uint8Array): Uint8Array {
  const root = parseXml(source);
  if (root.ns !== SHEET || root.localName !== 'workbook')
    throw new OfficeError('packageInvalid', 'Workbook root is invalid.');
  const settings = directChildren(root, SHEET, 'calcPr');
  if (settings.length > 1)
    throw new OfficeError('packageInvalid', 'Workbook has multiple calculation settings.');
  const existing = settings[0];
  const values = { calcMode: 'auto', fullCalcOnLoad: '1', forceFullCalc: '1' };
  if (existing) {
    if (existing.children.length > 0)
      throw new OfficeError('operationUnsupported', 'Workbook calculation settings are complex.');
    const markup = openMarkup(existing, values);
    return applyBytePatches(source, [
      {
        start: existing.start,
        end: existing.end,
        bytes: new TextEncoder().encode(markup.endsWith('/>') ? markup : `${markup.slice(0, -1)}/>`)
      }
    ]);
  }
  return insertWorkbookChild(source, root, 'calcPr', childMarkup(root.prefix, 'calcPr', values));
}

function cellMarkup(command: CellValueEdit, style: string, prefix: string): string {
  const name = (local: string): string => (prefix ? `${prefix}:${local}` : local);
  const cell = command.cell.toUpperCase();
  const styleAttribute = style === '' ? '' : ` s="${style}"`;
  if (command.type === 'setCellFormula') {
    const formula = command.formula.replace(/^=/, '');
    return `<${name('c')} r="${cell}"${styleAttribute}><${name('f')}>${escapeXmlText(formula)}</${name('f')}></${name('c')}>`;
  }
  if (command.number !== undefined)
    return `<${name('c')} r="${cell}"${styleAttribute}><${name('v')}>${String(command.number)}</${name('v')}></${name('c')}>`;
  return `<${name('c')} r="${cell}"${styleAttribute} t="inlineStr"><${name('is')}><${name('t')} xml:space="preserve">${escapeXmlText(command.value ?? '')}</${name('t')}></${name('is')}></${name('c')}>`;
}

function patchSheetCell(source: Uint8Array, command: CellValueEdit): Uint8Array {
  const root = parseXml(source);
  const data = child(root, 'sheetData');
  if (!data) throw new OfficeError('operationUnsupported', 'Worksheet has no editable sheet data.');
  const target = cellPosition(command.cell)!;
  let previousRow = 0;
  let selectedRow: XmlElement | undefined;
  let nextRow: XmlElement | undefined;
  for (const row of directChildren(data, SHEET, 'row')) {
    const number = attr(row, 'r') === undefined ? previousRow + 1 : Number(attr(row, 'r'));
    if (!Number.isInteger(number) || number <= previousRow || number > 1_048_576)
      throw new OfficeError('packageInvalid', 'Worksheet row index is invalid.');
    previousRow = number;
    if (number === target.row) selectedRow = row;
    if (number > target.row && !nextRow) nextRow = row;
  }
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (!selectedRow) {
    const prefix = data.prefix;
    const rowName = prefix ? `${prefix}:row` : 'row';
    const markup = `<${rowName} r="${target.row}">${cellMarkup(command, '', prefix)}</${rowName}>`;
    if (data.end === data.openEnd) {
      if (data.attrs.length > 0)
        throw new OfficeError(
          'operationUnsupported',
          'Self-closing worksheet data has extensions.'
        );
      const open = new TextDecoder().decode(source.subarray(data.start, data.openEnd));
      return applyBytePatches(source, [
        {
          start: data.start,
          end: data.end,
          bytes: encode(`${open.slice(0, -2)}>${markup}</${data.rawName}>`)
        }
      ]);
    }
    const offset = nextRow?.start ?? data.closeStart;
    return applyBytePatches(source, [{ start: offset, end: offset, bytes: encode(markup) }]);
  }
  let previousColumn = 0;
  let selectedCell: XmlElement | undefined;
  let nextCell: XmlElement | undefined;
  for (const cell of directChildren(selectedRow, SHEET, 'c')) {
    const reference = attr(cell, 'r');
    const position = reference
      ? cellPosition(reference)
      : { row: target.row, column: previousColumn + 1 };
    if (!position || position.row !== target.row || position.column <= previousColumn)
      throw new OfficeError('packageInvalid', 'Worksheet cell reference is invalid.');
    previousColumn = position.column;
    if (position.column === target.column) selectedCell = cell;
    if (position.column > target.column && !nextCell) nextCell = cell;
  }
  if (selectedCell) {
    if (
      selectedCell.attrs.some((item) => !['r', 's', 't'].includes(item.localName)) ||
      selectedCell.children.some(
        (item) =>
          item.kind === 'element' &&
          (item.ns !== SHEET || !['f', 'v', 'is'].includes(item.localName))
      ) ||
      child(selectedCell, 'f')?.attrs.length
    )
      throw new OfficeError(
        'operationUnsupported',
        'Cell has unsupported metadata or formula structure.'
      );
    const markup = cellMarkup(command, attr(selectedCell, 's') ?? '', selectedCell.prefix);
    return applyBytePatches(source, [
      {
        start: selectedCell.start,
        end: selectedCell.end,
        bytes: encode(markup)
      }
    ]);
  }
  const markup = cellMarkup(command, '', selectedRow.prefix);
  if (selectedRow.end === selectedRow.openEnd) {
    const open = new TextDecoder().decode(source.subarray(selectedRow.start, selectedRow.openEnd));
    return applyBytePatches(source, [
      {
        start: selectedRow.start,
        end: selectedRow.end,
        bytes: encode(`${open.slice(0, -2)}>${markup}</${selectedRow.rawName}>`)
      }
    ]);
  }
  const offset = nextCell?.start ?? selectedRow.closeStart;
  return applyBytePatches(source, [{ start: offset, end: offset, bytes: encode(markup) }]);
}

function patchRangeValues(
  source: Uint8Array,
  command: Extract<CellEdit, { type: 'setRangeValues' }>,
  parsed: ParsedSheet
): Uint8Array {
  const bounds = rangeBounds(command.range)!;
  if (
    !expansionSafe(parsed, {
      rowStart: bounds.top,
      columnStart: bounds.left,
      rowCount: bounds.bottom - bounds.top + 1,
      columnCount: bounds.right - bounds.left + 1
    })
  )
    throw new OfficeError('unsupportedFeature', 'Sparse worksheet exceeds the safe edit range.');
  for (const merge of parsed.mergedCells) {
    const current = rangeBounds(merge);
    if (!current)
      throw new OfficeError(
        'operationUnsupported',
        'Existing merge range exceeds the safe edit limit.'
      );
    if (
      bounds.left <= current.right &&
      bounds.right >= current.left &&
      bounds.top <= current.bottom &&
      bounds.bottom >= current.top
    )
      throw new OfficeError('operationInvalid', 'Range overlaps an existing merged cell.');
  }
  const root = parseXml(source);
  const data = child(root, 'sheetData');
  if (!data) throw new OfficeError('operationUnsupported', 'Worksheet has no editable sheet data.');
  if (
    data.children.some((node) =>
      node.kind === 'element'
        ? node.ns !== SHEET || node.localName !== 'row'
        : node.kind !== 'text' || node.text.trim() !== ''
    )
  )
    throw new OfficeError('operationUnsupported', 'Worksheet data has unsupported content.');
  const decoder = new TextDecoder();
  const raw = (element: XmlElement): string =>
    decoder.decode(source.subarray(element.start, element.end));
  const valueMarkup = (
    row: number,
    column: number,
    value: string | number | boolean | null,
    style: string,
    prefix: string
  ): string => {
    const cell = cellName(row, column);
    const name = prefix ? `${prefix}:c` : 'c';
    const valueName = prefix ? `${prefix}:v` : 'v';
    const s = style === '' ? '' : ` s="${xmlAttribute(style)}"`;
    if (value === null) return `<${name} r="${cell}"${s}/>`;
    if (typeof value === 'boolean')
      return `<${name} r="${cell}"${s} t="b"><${valueName}>${value ? 1 : 0}</${valueName}></${name}>`;
    if (typeof value === 'number')
      return cellMarkup(
        { type: 'setTableCell', sheetId: command.sheetId, cell, number: value },
        style,
        prefix
      );
    if (command.parseFormulas && value.startsWith('='))
      return cellMarkup(
        { type: 'setCellFormula', sheetId: command.sheetId, cell, formula: value },
        style,
        prefix
      );
    return cellMarkup(
      { type: 'setTableCell', sheetId: command.sheetId, cell, value },
      style,
      prefix
    );
  };
  const rowMarkup = (rowNumber: number, existing?: XmlElement): string => {
    const prefix = existing?.prefix ?? data.prefix;
    const cellPrefix = existing?.prefix ?? data.prefix;
    const cells = existing ? directChildren(existing, SHEET, 'c') : [];
    if (
      existing &&
      existing.children.some((node) =>
        node.kind === 'element'
          ? node.ns !== SHEET || node.localName !== 'c'
          : node.kind !== 'text' || node.text.trim() !== ''
      )
    )
      throw new OfficeError('operationUnsupported', 'Worksheet row has unsupported content.');
    const result: string[] = [];
    let previousColumn = 0;
    let nextTarget = bounds.left;
    const writeTarget = (column: number, style = ''): void => {
      const value = command.values[rowNumber - bounds.top]![column - bounds.left]!;
      result.push(valueMarkup(rowNumber, column, value, style, cellPrefix));
    };
    for (const cell of cells) {
      const reference = attr(cell, 'r');
      const position = reference
        ? cellPosition(reference)
        : { row: rowNumber, column: previousColumn + 1 };
      if (!position || position.row !== rowNumber || position.column <= previousColumn)
        throw new OfficeError('packageInvalid', 'Worksheet cell reference is invalid.');
      previousColumn = position.column;
      while (nextTarget < position.column && nextTarget <= bounds.right) {
        writeTarget(nextTarget);
        nextTarget += 1;
      }
      if (position.column < bounds.left || position.column > bounds.right) {
        if (reference) result.push(raw(cell));
        else {
          const open = openMarkup(cell, { r: cellName(rowNumber, position.column) });
          result.push(
            cell.end === cell.openEnd
              ? open
              : open + decoder.decode(source.subarray(cell.openEnd, cell.end))
          );
        }
        continue;
      }
      if (
        cell.attrs.some((item) => !['r', 's', 't'].includes(item.localName)) ||
        cell.children.some((node) =>
          node.kind === 'element'
            ? node.ns !== SHEET || !['f', 'v', 'is'].includes(node.localName)
            : node.kind === 'other' || (node.kind === 'text' && node.text.trim() !== '')
        ) ||
        child(cell, 'f')?.attrs.length
      )
        throw new OfficeError('operationUnsupported', 'Range cell has unsupported metadata.');
      writeTarget(position.column, attr(cell, 's') ?? '');
      nextTarget = position.column + 1;
    }
    while (nextTarget <= bounds.right) {
      writeTarget(nextTarget);
      nextTarget += 1;
    }
    const name = existing?.rawName ?? (prefix ? `${prefix}:row` : 'row');
    const open = existing
      ? openMarkup(existing, { r: String(rowNumber) }).replace(/\/>$/, '>')
      : `<${name} r="${rowNumber}">`;
    return `${open}${result.join('')}</${name}>`;
  };
  const output: string[] = [];
  let previousRow = 0;
  let nextTarget = bounds.top;
  for (const row of directChildren(data, SHEET, 'row')) {
    const number = attr(row, 'r') === undefined ? previousRow + 1 : Number(attr(row, 'r'));
    if (!Number.isInteger(number) || number <= previousRow || number > 1_048_576)
      throw new OfficeError('packageInvalid', 'Worksheet row index is invalid.');
    previousRow = number;
    while (nextTarget < number && nextTarget <= bounds.bottom) {
      output.push(rowMarkup(nextTarget));
      nextTarget += 1;
    }
    if (number < bounds.top || number > bounds.bottom) {
      output.push(raw(row));
      continue;
    }
    output.push(rowMarkup(number, row));
    nextTarget = number + 1;
  }
  while (nextTarget <= bounds.bottom) {
    output.push(rowMarkup(nextTarget));
    nextTarget += 1;
  }
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (data.end === data.openEnd)
    return applyBytePatches(source, [
      {
        start: data.start,
        end: data.end,
        bytes: encode(`${openMarkup(data, {}).slice(0, -2)}>${output.join('')}</${data.rawName}>`)
      }
    ]);
  return applyBytePatches(source, [
    { start: data.openEnd, end: data.closeStart, bytes: encode(output.join('')) }
  ]);
}

function refreshFormulaCaches(source: Uint8Array, calculated: Map<string, string>): Uint8Array {
  const root = parseXml(source);
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  walkElements(root, (element) => {
    if (element.ns !== SHEET || element.localName !== 'c') return;
    const formula = child(element, 'f');
    if (!formula) return;
    if (formula.attrs.length > 0)
      throw new OfficeError(
        'operationUnsupported',
        'Shared or array formulas cannot be safely recalculated.'
      );
    const cache = child(element, 'v');
    const value = calculated.get((attr(element, 'r') ?? '').toUpperCase());
    if (cache)
      patches.push({
        start: cache.start,
        end: cache.end,
        bytes: new TextEncoder().encode(
          value === undefined
            ? `<${cache.rawName}/>`
            : `<${cache.rawName}>${value}</${cache.rawName}>`
        )
      });
    else if (value !== undefined) {
      const prefix = element.rawName.includes(':') ? `${element.rawName.split(':')[0]}:` : '';
      patches.push({
        start: element.closeStart,
        end: element.closeStart,
        bytes: new TextEncoder().encode(`<${prefix}v>${value}</${prefix}v>`)
      });
    }
  });
  return patches.length > 0 ? applyBytePatches(source, patches) : source;
}

export class XlsxFormatEngine {
  capabilities(): Record<string, unknown> {
    return {
      format: 'xlsx',
      protocolVersion: 'office.commands.v1',
      available: true,
      commands: [
        'setTableCell',
        'setCellFormula',
        'setRangeValues',
        'sortRange',
        'filterRange',
        'setCellStyle',
        'setRangeStyle',
        'setColumnWidth',
        'setRowHeight',
        'mergeCells',
        'unmergeCells',
        'setAutoFilter',
        'freezePanes',
        'addSheet',
        'renameSheet',
        'deleteSheet'
      ]
    };
  }

  inspect(content: Uint8Array, rawTarget?: unknown, catalogOnly = false): XlsxResult {
    const target = parseTarget(rawTarget);
    const archive = new OoxmlPackage(content);
    const catalog = workbookSheets(archive);
    const strings = sharedStrings(archive);
    const styles = styleViews(archive);
    const safety = workbookSafety(archive);
    const window = windowFor(target);
    if (target && !catalog.some((sheet) => sheet.id === target.sheetId))
      throw new OfficeError('targetMissing', 'Worksheet not found.');
    const sheets: Record<string, unknown>[] = [];
    let rows = 0;
    let protectedWorkbook = safety.protected;
    let formula = false;
    for (const entry of catalog) {
      const parsed = sheetData(archive, entry, strings);
      rows += parsed.rowCount;
      protectedWorkbook ||= parsed.protected;
      formula ||= parsed.formula;
      const view: Record<string, unknown> = {
        sheetId: entry.id,
        name: entry.name,
        rowCount: parsed.rowCount,
        columnCount: parsed.columnCount,
        cells: [],
        truncated: true
      };
      const editable =
        !safety.protected &&
        !safety.packageConstraint &&
        !archive.has('xl/calcChain.xml') &&
        !parsed.protected;
      view['editable'] = editable;
      if (!editable)
        view['readOnlyCode'] = parsed.protected
          ? 'protected_worksheet'
          : safety.protected
            ? 'protected_workbook'
            : 'structured_workbook';
      if (!catalogOnly && (!target || entry.id === target.sheetId)) {
        if (!target && !expansionSafe(parsed, window)) {
          view.editable = false;
          view.readOnlyCode = 'sparse_range_exceeded';
        }
        if (target && !expansionSafe(parsed, window)) {
          throw new OfficeError('unsupportedFeature', 'Sparse worksheet exceeds the safe window.');
        } else {
          const visibleCells = target
            ? parsed.cells.filter(
                (cell) =>
                  cell.row >= window.rowStart &&
                  cell.row < window.rowStart + window.rowCount &&
                  cell.column >= window.columnStart &&
                  cell.column < window.columnStart + window.columnCount
              )
            : parsed.cells;
          const calculated = calculatedSheetValues(parsed, visibleCells);
          view['cells'] = visibleCells.map((cell) => ({
            cell: cell.cell,
            value: calculated.get(cell.cell) ?? cell.value,
            rawValue: cell.rawValue,
            formula: cell.formula,
            calculation: cell.formula
              ? calculated.has(cell.cell)
                ? 'calculated'
                : 'deferred'
              : '',
            format: styles[cell.style] ?? {}
          }));
          view['window'] = target
            ? window
            : {
                rowStart: 1,
                columnStart: 1,
                rowCount: parsed.rowCount,
                columnCount: parsed.columnCount
              };
          Object.assign(view, dimensionView(archive.part(entry.part), window));
          view['mergedCells'] = parsed.mergedCells;
          view['frozenRows'] = parsed.frozenRows;
          view['frozenColumns'] = parsed.frozenColumns;
          view['hiddenRows'] = parsed.hiddenRows;
          view['filter'] = parsed.filter;
          view['truncated'] =
            target !== null &&
            (window.rowStart > 1 ||
              window.columnStart > 1 ||
              parsed.rowCount > window.rowCount ||
              parsed.columnCount > window.columnCount);
        }
      }
      sheets.push(view);
    }
    const structure = workbookStructureSafety(archive, catalog);
    return {
      document: content,
      metadata: {
        kind: 'xlsx',
        sheets,
        partial: true,
        editable: sheets.some((sheet) => sheet['editable'] === true),
        sheetStructureEditable: structure.structureSafe,
        ...(!structure.structureSafe
          ? {
              sheetStructureReason: '当前文件含保护或依赖引用，不能安全重命名或删除工作表',
              sheetStructureConstraint: protectedWorkbook
                ? 'protected_workbook'
                : formula
                  ? 'formula_references'
                  : safety.namedReferences
                    ? 'named_references'
                    : safety.packageConstraint
                      ? 'external_or_structured_references'
                      : 'calculation_chain'
            }
          : {}),
        statistics: { sheets: sheets.length, rows }
      }
    };
  }

  export(content: Uint8Array): XlsxResult {
    const archive = new OoxmlPackage(content);
    const catalog = workbookSheets(archive);
    let title = catalog[0]!.name;
    if (archive.has('docProps/core.xml')) {
      const core = parseXml(archive.part('docProps/core.xml'));
      let found = '';
      walkElements(core, (element) => {
        if (element.ns === DC && element.localName === 'title') found = text(element).trim();
      });
      if (found) title = found;
    }
    return { document: content, metadata: { kind: 'xlsx', title } };
  }

  search(content: Uint8Array, query: string, rawTarget?: unknown): XlsxResult {
    if (query === '' || [...query].length > 256 || !validCellText(query))
      throw new OfficeError('operationInvalid', 'Spreadsheet search text is invalid.');
    const target = parseTarget(rawTarget);
    const archive = new OoxmlPackage(content);
    const catalog = workbookSheets(archive);
    if (target && !catalog.some((sheet) => sheet.id === target.sheetId))
      throw new OfficeError('targetMissing', 'Worksheet not found.');
    const strings = sharedStrings(archive);
    const locations: Record<string, unknown>[] = [];
    let matchCount = 0;
    let scanBudget = 0;
    for (const entry of catalog) {
      if (target && entry.id !== target.sheetId) continue;
      const sheet = sheetData(archive, entry, strings);
      const window = windowFor(target);
      if (target && !expansionSafe(sheet, window))
        throw new OfficeError('unsupportedFeature', 'Sparse worksheet exceeds the safe window.');
      if (!target && (sheet.rowCount > 100_000 || (scanBudget += sheet.expandedCells) > 1_000_000))
        throw new OfficeError(
          'unsupportedFeature',
          'Workbook search exceeds the safe scan budget.'
        );
      for (const cell of sheet.cells) {
        if (
          target &&
          (cell.row < window.rowStart ||
            cell.row >= window.rowStart + window.rowCount ||
            cell.column < window.columnStart ||
            cell.column >= window.columnStart + window.columnCount)
        )
          continue;
        if (!cell.value.includes(query)) continue;
        matchCount += 1;
        if (locations.length >= 100) continue;
        const preview = [...cell.value];
        const formula = [...cell.formula];
        locations.push({
          sheetId: entry.id,
          cell: cell.cell,
          value: preview.slice(0, 160).join(''),
          ...(preview.length > 160 ? { valueTruncated: true } : {}),
          ...(cell.formula
            ? {
                formula: formula.slice(0, 160).join(''),
                ...(formula.length > 160 ? { formulaTruncated: true } : {}),
                calculation: 'cachedUnverified'
              }
            : {})
        });
      }
    }
    return {
      document: content,
      metadata: {
        kind: 'xlsx',
        partial: true,
        textSearch: {
          query,
          matchBasis: 'storedDisplayValue',
          coverage: target ? 'selectedWindow' : 'workbook',
          matchCount,
          matchesTruncated: false,
          locationsTruncated: matchCount > locations.length,
          replaceable: false,
          locations
        }
      }
    };
  }

  render(content: Uint8Array): Record<string, unknown> {
    return this.inspect(content).metadata;
  }

  create(title: string, _theme = '', blank = false): XlsxResult {
    const name = [...title.trim()].slice(0, 120).join('') || '未命名工作簿';
    if (!validCellText(name))
      throw new OfficeError('operationInvalid', 'Spreadsheet title contains invalid XML text.');
    const encoder = new TextEncoder();
    const parts = {
      '[Content_Types].xml':
        `<Types xmlns="${CONTENT_TYPES}">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${WORKSHEET_CONTENT_TYPE}"/>` +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '</Types>',
      '_rels/.rels':
        `<Relationships xmlns="${PACKAGE_REL}">` +
        `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>` +
        `<Relationship Id="rId2" Type="${PACKAGE_REL}/metadata/core-properties" Target="docProps/core.xml"/>` +
        '</Relationships>',
      'docProps/core.xml':
        `<cp:coreProperties xmlns:cp="${CORE_PROPERTIES}" xmlns:dc="${DC}">` +
        `<dc:title>${escapeXmlText(name)}</dc:title></cp:coreProperties>`,
      'xl/workbook.xml':
        `<workbook xmlns="${SHEET}" xmlns:r="${REL}">` +
        '<sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        `<Relationships xmlns="${PACKAGE_REL}">` +
        `<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/>` +
        '</Relationships>',
      'xl/worksheets/sheet1.xml':
        `<worksheet xmlns="${SHEET}">` +
        '<sheetFormatPr defaultColWidth="8.54" defaultRowHeight="16.8" customHeight="1"/>' +
        (blank
          ? '<sheetData/>'
          : `<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${escapeXmlText(name)}</t></is></c></row></sheetData>`) +
        '</worksheet>',
      'xl/styles.xml':
        `<styleSheet xmlns="${SHEET}">` +
        '<fonts count="1"><font><sz val="11"/><name val="宋体"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
        '</styleSheet>'
    };
    const document = zipFromParts(
      Object.fromEntries(Object.entries(parts).map(([part, xml]) => [part, encoder.encode(xml)]))
    );
    return { document, metadata: { kind: 'xlsx', title: name, state: 'created' } };
  }

  apply(content: Uint8Array, rawCommands: unknown): XlsxResult {
    const commands = parseCellEdits(rawCommands);
    let updated = content;
    let recalculate = false;
    for (const command of commands) {
      const archive = new OoxmlPackage(updated);
      const catalog = workbookSheets(archive);
      if (
        command.type === 'addSheet' ||
        command.type === 'renameSheet' ||
        command.type === 'deleteSheet'
      ) {
        const safety = workbookStructureSafety(archive, catalog);
        if (safety.protected)
          throw new OfficeError('operationUnsupported', 'Workbook is protected and read-only.');
        if (command.type !== 'addSheet' && !safety.structureSafe)
          throw new OfficeError(
            'operationUnsupported',
            'Workbook has formulas, named, or structured references.'
          );
        if (command.type === 'deleteSheet') {
          const index = catalog.findIndex((sheet) => sheet.id === command.sheetId);
          if (index < 0) throw new OfficeError('targetMissing', 'Worksheet not found.');
          const entry = catalog[index]!;
          if (catalog.some((sheet) => sheet.id !== entry.id && sheet.part === entry.part))
            throw new OfficeError('operationUnsupported', 'Worksheet package part is shared.');
          const relationPart = posix.join(
            'xl/worksheets/_rels',
            `${posix.basename(entry.part)}.rels`
          );
          if (archive.has(relationPart))
            throw new OfficeError(
              'operationUnsupported',
              'Worksheet has related parts that cannot be safely removed.'
            );
          const workbook = deleteWorkbookSheet(archive.part('xl/workbook.xml'), index, entry);
          const rewritten = archive.replaceParts({
            'xl/workbook.xml': workbook.document,
            'xl/_rels/workbook.xml.rels': deleteWorkbookRelationship(
              archive.part('xl/_rels/workbook.xml.rels'),
              workbook.relationshipId
            ),
            '[Content_Types].xml': deleteWorksheetContentType(
              archive.part('[Content_Types].xml'),
              entry.part
            )
          });
          updated = new OoxmlPackage(rewritten).removeParts([entry.part]);
          continue;
        }
        if (
          catalog.some(
            (sheet) =>
              sheet.name.toLocaleLowerCase('en-US') === command.name.toLocaleLowerCase('en-US') &&
              (command.type === 'addSheet' || sheet.id !== command.sheetId)
          )
        )
          throw new OfficeError('operationInvalid', 'Worksheet name already exists.');
        if (command.type === 'addSheet') {
          if (catalog.length >= MAX_SHEETS)
            throw new OfficeError(
              'unsupportedFeature',
              'Workbook sheet count exceeds the supported limit.'
            );
          const identity = nextWorksheetIdentity(archive, catalog);
          const relationship = appendWorksheetRelationship(
            archive.part('xl/_rels/workbook.xml.rels'),
            identity.part
          );
          const worksheet = new TextEncoder().encode(
            `<worksheet xmlns="${SHEET}"><sheetFormatPr defaultColWidth="8.54" defaultRowHeight="16.8" customHeight="1"/><sheetData/></worksheet>`
          );
          updated = archive.replaceParts({
            'xl/workbook.xml': appendWorkbookSheet(
              archive.part('xl/workbook.xml'),
              identity.sheetId,
              command.name,
              relationship.relationId
            ),
            'xl/_rels/workbook.xml.rels': relationship.document,
            '[Content_Types].xml': appendWorksheetContentType(
              archive.part('[Content_Types].xml'),
              identity.part
            ),
            [identity.part]: worksheet
          });
        } else {
          const index = catalog.findIndex((sheet) => sheet.id === command.sheetId);
          if (index < 0) throw new OfficeError('targetMissing', 'Worksheet not found.');
          if (catalog[index]!.name === command.name) continue;
          updated = archive.replace(
            'xl/workbook.xml',
            renameWorkbookSheet(
              archive.part('xl/workbook.xml'),
              index,
              catalog[index]!.name,
              command.name
            )
          );
        }
        continue;
      }
      const entry = catalog.find((sheet) => sheet.id === command.sheetId);
      if (!entry) throw new OfficeError('targetMissing', 'Worksheet not found.');
      const safety = workbookSafety(archive);
      if (safety.protected || safety.packageConstraint || archive.has('xl/calcChain.xml'))
        throw new OfficeError(
          'operationUnsupported',
          'Workbook has protected or structured content.'
        );
      const parsed = sheetData(archive, entry, sharedStrings(archive));
      if (parsed.protected)
        throw new OfficeError('operationUnsupported', 'Protected worksheet is read-only.');
      let replacement: Uint8Array;
      if (command.type === 'setAutoFilter') {
        const bounds = rangeBounds(command.range)!;
        if (
          !expansionSafe(parsed, {
            rowStart: bounds.top,
            columnStart: bounds.left,
            rowCount: bounds.bottom - bounds.top + 1,
            columnCount: bounds.right - bounds.left + 1
          })
        )
          throw new OfficeError(
            'unsupportedFeature',
            'Sparse worksheet exceeds the safe edit range.'
          );
        const sheet = patchAutoFilter(archive.part(entry.part), bounds, command.enabled);
        const workbook = patchFilterName(
          archive.part('xl/workbook.xml'),
          catalog.findIndex((item) => item.id === entry.id),
          entry.name,
          bounds,
          command.enabled
        );
        updated = archive.replaceParts({ [entry.part]: sheet, 'xl/workbook.xml': workbook });
        continue;
      } else if (command.type === 'setCellStyle' || command.type === 'setRangeStyle') {
        let bounds: RangeBounds;
        if (command.type === 'setCellStyle') {
          const position = cellPosition(command.cell)!;
          bounds = {
            left: position.column,
            top: position.row,
            right: position.column,
            bottom: position.row
          };
        } else bounds = rangeBounds(command.range)!;
        if (
          !expansionSafe(parsed, {
            rowStart: bounds.top,
            columnStart: bounds.left,
            rowCount: bounds.bottom - bounds.top + 1,
            columnCount: bounds.right - bounds.left + 1
          })
        )
          throw new OfficeError(
            'unsupportedFeature',
            'Sparse worksheet exceeds the safe edit range.'
          );
        const table = styleTableOf(archive);
        const cache = new Map<number, number>();
        const styleOf = (current: number): number => {
          const known = cache.get(current);
          if (known !== undefined) return known;
          const resolved = resolveStyle(
            table,
            desiredStyleOf(table.cellXfs[current], table, command.style)
          );
          cache.set(current, resolved);
          return resolved;
        };
        const sheet = patchRangeStyle(archive.part(entry.part), bounds, styleOf);
        updated = archive.replaceParts({ [entry.part]: sheet, 'xl/styles.xml': table.source });
        continue;
      } else if (command.type === 'sortRange') {
        const bounds = rangeBounds(command.range)!;
        const sortColumn = bounds.left + command.sortColumn - 1;
        const firstRow = command.header === true ? bounds.top + 1 : bounds.top;
        // The sort column selects the key; the contiguous region around the
        // range decides what travels, so rows never shed related columns.
        const occupied = new Set<number>();
        const keyByRow = new Map<number, SheetCell>();
        for (const cell of parsed.cells) {
          if (cell.row < bounds.top || cell.row > bounds.bottom) continue;
          occupied.add(cell.column);
          if (cell.column === sortColumn) keyByRow.set(cell.row, cell);
        }
        let regionLeft = bounds.left;
        let regionRight = bounds.right;
        while (occupied.has(regionLeft - 1)) regionLeft -= 1;
        while (occupied.has(regionRight + 1)) regionRight += 1;
        if (
          (regionRight - regionLeft + 1) * (bounds.bottom - bounds.top + 1) > 20_000 ||
          !expansionSafe(parsed, {
            rowStart: bounds.top,
            columnStart: regionLeft,
            rowCount: bounds.bottom - bounds.top + 1,
            columnCount: regionRight - regionLeft + 1
          })
        )
          throw new OfficeError(
            'unsupportedFeature',
            'Sparse worksheet exceeds the safe edit range.'
          );
        for (const merge of parsed.mergedCells) {
          const current = rangeBounds(merge);
          if (!current)
            throw new OfficeError(
              'operationUnsupported',
              'Existing merge range exceeds the safe edit limit.'
            );
          if (
            bounds.top <= current.bottom &&
            bounds.bottom >= current.top &&
            regionLeft <= current.right &&
            regionRight >= current.left
          )
            throw new OfficeError(
              'operationInvalid',
              'Sort range overlaps an existing merged cell.'
            );
        }
        // Position-anchored features (hyperlinks, validations…) cannot move
        // with their cells; sorting would strand them on the wrong data.
        if (parsed.sortConstraint)
          throw new OfficeError(
            'operationUnsupported',
            'Worksheet has position-anchored content that cannot follow a sort.'
          );
        // Hidden flags are positional while a sort moves cells, so a filtered
        // (or externally hidden) region must be cleared before sorting it.
        if (
          parsed.filter ||
          parsed.hiddenRows.some((row) => row >= bounds.top && row <= bounds.bottom)
        )
          throw new OfficeError(
            'operationUnsupported',
            'Sorting a filtered range is not supported; clear the filter first.'
          );
        if (firstRow >= bounds.bottom) continue;
        recalculate = true;
        replacement = patchSortRange(
          archive.part(entry.part),
          bounds,
          regionLeft,
          regionRight,
          sortColumn,
          command.descending === true,
          firstRow,
          keyByRow
        );
      } else if (command.type === 'filterRange') {
        const bounds = rangeBounds(command.range)!;
        if (
          !expansionSafe(parsed, {
            rowStart: bounds.top,
            columnStart: bounds.left,
            rowCount: bounds.bottom - bounds.top + 1,
            columnCount: bounds.right - bounds.left + 1
          })
        )
          throw new OfficeError(
            'unsupportedFeature',
            'Sparse worksheet exceeds the safe edit range.'
          );
        const filterColumn = bounds.left + (command.column ?? 1) - 1;
        const keyByRow = new Map<number, SheetCell>();
        for (const cell of parsed.cells) {
          if (cell.row >= bounds.top && cell.row <= bounds.bottom && cell.column === filterColumn)
            keyByRow.set(cell.row, cell);
        }
        const patch = patchFilterRange(
          archive.part(entry.part),
          bounds,
          command.column ?? 1,
          command.values,
          keyByRow
        );
        if (!patch.created) {
          updated = archive.replace(entry.part, patch.sheet);
          continue;
        }
        const workbook = patchFilterName(
          archive.part('xl/workbook.xml'),
          catalog.findIndex((item) => item.id === entry.id),
          entry.name,
          bounds,
          true
        );
        updated = archive.replaceParts({ [entry.part]: patch.sheet, 'xl/workbook.xml': workbook });
        continue;
      } else if (command.type === 'setRangeValues') {
        recalculate = true;
        replacement = patchRangeValues(archive.part(entry.part), command, parsed);
      } else if (command.type === 'mergeCells' || command.type === 'unmergeCells') {
        replacement = patchMergeCells(archive.part(entry.part), command, parsed);
      } else if (command.type === 'freezePanes') {
        replacement = patchFrozenPanes(
          archive.part(entry.part),
          command.frozenRows,
          command.frozenColumns
        );
      } else if (command.type === 'setColumnWidth') {
        replacement = patchColumnWidth(
          archive.part(entry.part),
          columnPosition(command.column)!,
          command.width
        );
      } else if (command.type === 'setRowHeight') {
        if (
          !expansionSafe(parsed, {
            rowStart: command.row,
            columnStart: 1,
            rowCount: 1,
            columnCount: 1
          })
        )
          throw new OfficeError(
            'unsupportedFeature',
            'Sparse worksheet exceeds the safe edit range.'
          );
        replacement = patchRowHeight(archive.part(entry.part), command.row, command.height);
      } else if (command.type === 'setTableCell' || command.type === 'setCellFormula') {
        recalculate = true;
        const position = cellPosition(command.cell)!;
        if (
          !expansionSafe(parsed, {
            rowStart: position.row,
            columnStart: position.column,
            rowCount: 1,
            columnCount: 1
          })
        )
          throw new OfficeError(
            'unsupportedFeature',
            'Sparse worksheet exceeds the safe edit range.'
          );
        for (const merge of parsed.mergedCells) {
          const [start, end] = merge.split(':');
          const topLeft = start ? cellPosition(start) : null;
          const bottomRight = end ? cellPosition(end) : topLeft;
          if (!topLeft || !bottomRight)
            throw new OfficeError('operationUnsupported', 'Worksheet merge range is invalid.');
          if (
            position.row >= topLeft.row &&
            position.row <= bottomRight.row &&
            position.column >= topLeft.column &&
            position.column <= bottomRight.column &&
            (position.row !== topLeft.row || position.column !== topLeft.column)
          )
            throw new OfficeError('operationInvalid', 'Cell is inside a merged range.');
        }
        replacement = patchSheetCell(archive.part(entry.part), command);
      } else {
        throw new OfficeError('operationUnsupported', 'Spreadsheet command is not mounted yet.');
      }
      updated = archive.replace(entry.part, replacement);
    }
    if (recalculate) updated = this.recalculate(updated);
    return this.inspect(updated);
  }

  /** Derived caches are excluded from inverse conflict decisions, then
   * recomputed from the merged inputs by the same bounded calculation path. */
  withoutFormulaCaches(content: Uint8Array): Uint8Array {
    const archive = new OoxmlPackage(content);
    const replacements: Record<string, Uint8Array> = {};
    for (const sheet of workbookSheets(archive)) {
      const source = archive.part(sheet.part);
      const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
      walkElements(parseXml(source), (element) => {
        if (element.ns === SHEET && element.localName === 'c' && child(element, 'f')) {
          const cache = child(element, 'v');
          if (cache) patches.push({ start: cache.start, end: cache.end, bytes: new Uint8Array() });
        }
      });
      if (patches.length) replacements[sheet.part] = applyBytePatches(source, patches);
    }
    return archive.replaceParts(replacements);
  }

  recalculate(content: Uint8Array): Uint8Array {
    const archive = new OoxmlPackage(content);
    const strings = sharedStrings(archive);
    const replacements: Record<string, Uint8Array> = {
      'xl/workbook.xml': requestWorkbookRecalculation(archive.part('xl/workbook.xml'))
    };
    for (const sheet of workbookSheets(archive)) {
      const source = archive.part(sheet.part);
      const parsed = sheetData(archive, sheet, strings);
      const formulaCells = parsed.cells.filter((cell) => cell.formula);
      const calculated =
        formulaCells.length <= 10_000
          ? calculatedSheetValues(parsed, formulaCells)
          : new Map<string, string>();
      const refreshed = refreshFormulaCaches(source, calculated);
      if (refreshed !== source) replacements[sheet.part] = refreshed;
    }
    return archive.replaceParts(replacements);
  }

  compose(): never {
    throw new OfficeError('operationUnsupported', 'Spreadsheet composition is not mounted yet.');
  }
}
