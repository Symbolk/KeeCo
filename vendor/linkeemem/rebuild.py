"""Regenerate the portable engine from a pinned LinKeeMem checkout with PScript 0.8.1."""
import argparse
import ast
import importlib.metadata
import subprocess
from pathlib import Path

import pscript

COMMIT = "56f22f2439e1cf904f194ff5a0fffca4fbc571c6"
HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / "packages/linkeemem/index.js"


def source(repo, path):
    return ast.parse(subprocess.check_output(["git", "-C", repo, "show", f"{COMMIT}:{path}"], text=True))


def method(tree, cls, name):
    owner = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == cls)
    return next(node for node in owner.body if getattr(node, "name", None) == name)


class PortableSyntax(ast.NodeTransformer):
    """Equivalent spellings for Python constructs outside PScript's subset."""
    def visit_AnnAssign(self, node):
        return ast.Assign(targets=[node.target], value=node.value)

    def visit_GeneratorExp(self, node):
        return ast.ListComp(elt=node.elt, generators=node.generators)

    def visit_Call(self, node):
        # MemoryService uses set(scope_filter) only for membership checks.
        if isinstance(node.func, ast.Name) and node.func.id == "set":
            node.func.id = "list"
        if isinstance(node.func, ast.Name) and node.func.id == "sum":
            # PScript reduces without an initial value. Python sum([]) is zero.
            node.func.id = "sum_hits"
        return self.generic_visit(node)


def build(repo):
    if importlib.metadata.version("pscript") != "0.8.1":
        raise ValueError("Install pscript==0.8.1")
    base = "src/linkeemem/engine/capabilities/memory/"
    service = source(repo, base + "service.py")
    store = source(repo, base + "providers/sqlite_store.py")
    cls = ast.parse("class MemoryService: pass").body[0]
    cls.body = [method(service, cls.name, name) for name in ("save", "recall", "forget")]
    scorer = method(store, "SQLiteMemoryStore", "_score_lexical")
    scorer.decorator_list = []
    # Both keyword-only arguments are always supplied by AuthorizedSnapshot.
    scorer.args.kw_defaults = [ast.Constant(None), ast.Constant("")]
    module = ast.Module(body=[cls, scorer], type_ignores=[])
    code = ast.unparse(ast.fix_missing_locations(PortableSyntax().visit(module)))
    code += "\n" + (HERE / "bridge.py").read_text()
    return (
        "// Generated from LinKeeMem " + COMMIT + " by vendor/linkeemem/rebuild.py.\n"
        "// Apache-2.0 (engine), BSD-2-Clause (PScript helpers). See the accompanying LICENSE, NOTICE and PScript-LICENSE.\n"
        + str(pscript.py2js(code))
        + "\nexport { saveDocument, forgetDocument, recallDocuments };\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("repository", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    generated = build(args.repository)
    if args.check:
        if OUTPUT.read_text() != generated:
            raise SystemExit("Embedded LinKeeMem differs from pinned sources")
    else:
        OUTPUT.write_text(generated)
