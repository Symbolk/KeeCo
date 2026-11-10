import type * as ts from 'typescript';

export declare const DEFAULT_SKIP_DIRS: string[];

export interface ModuleReference {
  kind: string;
  specifier: string | null;
  templateHead: string | null;
  literal: boolean;
  dynamic: boolean;
  typeOnly: boolean;
  line: number;
}

export declare const REF_KINDS: string[];

export declare function isSourceFileName(name: string): boolean;
export declare function walkFiles(
  root: string,
  options?: { skipDirs?: string[] }
): Promise<string[]>;
export declare function parseSource(path: string, text: string): ts.SourceFile;
export declare function parseFile(path: string): Promise<ts.SourceFile>;
export declare function lineOf(sf: ts.SourceFile, node: ts.Node): number;
export declare function literalText(
  node: ts.Node
): { text: string; dynamic: boolean; expressions: string[] } | null;
export declare function extractModuleReferences(sf: ts.SourceFile): ModuleReference[];
export declare function readTsconfigAliases(root: string): Promise<
  Array<{
    directory: string;
    extends: string | null;
    baseUrl: string;
    paths: Array<[string, string[]]>;
  }>
>;
export declare function readWorkspaceMap(root: string): Promise<
  Map<
    string,
    {
      name: string;
      directory: string;
      deps: string[];
      exports?: Record<string, { browser?: string }>;
    }
  >
>;
export declare function resolveSpecifier(
  specifier: string,
  fromFile: string,
  root: string,
  workspaceByPackage: Map<
    string,
    {
      name: string;
      directory: string;
      deps: string[];
      exports?: Record<string, { browser?: string }>;
    }
  >,
  aliasConfigs?: Array<{ directory: string; baseUrl: string; paths: Array<[string, string[]]> }>
):
  | { type: 'file'; target: string; alias?: boolean }
  | { type: 'unresolved-relative'; target: string }
  | { type: 'workspace'; name: string; directory: string; browserTarget?: string | null }
  | { type: 'builtin'; name: string }
  | { type: 'external'; name: string };
export declare function relPath(root: string, path: string): string;
