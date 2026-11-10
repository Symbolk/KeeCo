"""Local regression tests. Fixtures live in temporary Git object databases."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().with_name("export_public_tree.py")


class ExportTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.git("init", "-q")
        self.policy = self.repo / "policy"
        self.policy.mkdir()
        (self.repo / "a").write_bytes(b"committed\0bytes\n")
        (self.repo / "private.txt").write_text("unlisted private content\n")
        (self.policy / "overrides").mkdir()
        (self.policy / "overrides" / "run").write_bytes(b"public script\n")
        (self.policy / "overrides" / "run").chmod(0o755)
        self.oid = self.git("hash-object", "a")
        self.script_oid = self.git("hash-object", "policy/overrides/run")
        self.rows = f"100644\t{self.oid}\ta\n100755\t{self.script_oid}\trun\tpolicy/overrides/run\n"

    def git(self, *args, data=None):
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        return subprocess.check_output(
            ["git", "-c", "user.name=fixture", "-c", "user.email=fixture@invalid",
             "-C", self.repo, *args], env=env, input=data
        ).decode().strip()

    def commit(self, rows):
        (self.policy / "manifest.tsv").write_text(rows)
        self.git("add", "-f", ".")
        return self.git("commit-tree", self.git("write-tree"), "-m", "fixture")

    def run_export(self, commit, *extra, output=None):
        return subprocess.run(
            [sys.executable, SCRIPT, "--repo", self.repo, "--commit", commit,
             "--manifest", "policy/manifest.tsv", "--output", output or self.root / "out", *extra],
            capture_output=True, text=True
        )

    def test_export_and_compare(self):
        commit = self.commit(self.rows)
        (self.repo / "a").write_text("dirty checkout")
        (self.policy / "overrides" / "run").unlink()
        (self.policy / "manifest.tsv").unlink()
        public_tree = self.git("mktree", data=(
            f"100644 blob {self.oid}\ta\n100755 blob {self.script_oid}\trun\n").encode())
        public_commit = self.git("commit-tree", public_tree, "-m", "public fixture")
        result = self.run_export(commit, "--compare-repo", self.repo, "--compare-commit", public_commit)
        self.assertEqual(result.returncode, 0, result.stderr)
        out = self.root / "out"
        self.assertEqual({p.name for p in out.iterdir()}, {"a", "run"})
        self.assertEqual((out / "a").read_bytes(), b"committed\0bytes\n")
        self.assertEqual((out / "run").stat().st_mode & 0o777, 0o755)
        self.assertNotEqual(self.run_export(commit).returncode, 0)
        self.assertEqual((out / "a").read_bytes(), b"committed\0bytes\n")

    def test_reject_unsafe_manifests(self):
        (self.repo / "link").symlink_to("a")
        (self.policy / "overrides" / "A").write_bytes((self.repo / "a").read_bytes())
        link_oid = self.git("hash-object", "--stdin", data=b"a")
        cases = [
            self.rows + self.rows, self.rows + f"100644\t{self.oid}\tA\tpolicy/overrides/A\n",
            f"100755\t{self.oid}\ta\n", f"100644\t{self.script_oid}\ta\n",
            f"120000\t{link_oid}\tlink\n", f"100644\t{link_oid}\tlink\n",
            f"100644\t{self.oid}\tmissing\n", f"100644\t{self.oid}\ta\tprivate.txt\n",
            f"100644\t{self.oid}\tpolicy/overrides/A\n", ""
        ]
        for unsafe in ("../escape", "/abs", "sub//a", ".GiT/config", "AUX.txt", "a.", "a\\b"):
            cases.append(f"100644\t{self.oid}\t{unsafe}\n")
        for rows in cases:
            with self.subTest(rows=rows):
                result = self.run_export(self.commit(rows))
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((self.root / "out").exists())

    def test_ref_mismatch_and_output_safety(self):
        commit = self.commit(self.rows)
        self.assertNotEqual(self.run_export("HEAD").returncode, 0)
        self.assertNotEqual(self.run_export(commit, "--compare-repo", self.repo,
                                            "--compare-commit", commit).returncode, 0)
        (self.root / "link").symlink_to(self.repo, target_is_directory=True)
        self.assertNotEqual(self.run_export(commit, output=self.root / "link/out").returncode, 0)
        self.assertNotEqual(self.run_export(commit, output=self.root / "link").returncode, 0)
        self.assertFalse((self.repo / "out").exists())


if __name__ == "__main__":
    unittest.main()
