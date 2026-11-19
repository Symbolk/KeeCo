"""Refresh serial shard weights from Vitest's default reporter or GitHub job logs."""

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from statistics import median

ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
FILE_RESULT = re.compile(
    r"(?:^|\s)([✓❯×])\s+(?:serial|\|serial\|)\s+(tests/\S+\.test\.ts) "
    r"\((\d+ tests?[^)]*)\)\s+([\d,.]+)\s*(ms|s)\s*$"
)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("logs", nargs="+", type=Path, help="One log per backend job")
    parser.add_argument("--output", type=Path, default=Path(__file__).with_name("serial-durations.json"))
    args = parser.parse_args()
    passed = defaultdict(list)
    failed = defaultdict(list)
    for log in args.logs:
        seen = set()
        with log.open(encoding="utf-8-sig") as lines:
            for line in lines:
                match = FILE_RESULT.search(ANSI.sub("", line))
                if not match:
                    continue
                mark, path, result, duration, unit = match.groups()
                if path in seen:
                    parser.error(f"{log} contains two summaries for {path}")
                seen.add(path)
                seconds = float(duration.replace(",", "")) / (1000 if unit == "ms" else 1)
                samples = passed if mark == "✓" and "failed" not in result else failed
                samples[path].append(seconds)
        if not seen:
            parser.error(f"{log} has no timed serial file summaries")

    weights = {}
    for path in sorted(passed.keys() | failed.keys()):
        # Retain a cost estimate for slow suites that have only failed observations.
        weights[path] = round(median(passed[path] or failed[path]), 3)
        if failed[path]:
            print(f"{path}: {len(passed[path])} passed, {len(failed[path])} failed samples", file=sys.stderr)
    args.output.write_text(json.dumps(weights, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote durations for {len(weights)} serial test files.", file=sys.stderr)

if __name__ == "__main__":
    main()
