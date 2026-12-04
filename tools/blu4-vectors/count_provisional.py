#!/usr/bin/env python3
"""Count stand-in markers across the BLU4 repositories.

This is the Lane 23 hill-climb metric. A marker is the capitalised stand-in label (see MARKER below),
standing alone as a word. Identifiers that merely contain it (for example HAI_C1_OFFLINE_PROVISIONAL, an unrelated
blocker code in PREDATOR-M) are not markers, because the word boundary treats "_" as part of a word.

Usage:
    python count_provisional.py REPO_PATH[=GIT_REF] ...

With a ref, the committed tree at that ref is read (git grep). Without one, the tracked files of
the working tree are read. Prints one line per hit, one total per repository, then the grand total
as the last line. Exit status is 0 when the total is zero and 1 otherwise.
"""

from __future__ import annotations

import subprocess
import sys

# Split so this file does not count itself.
MARKER = "PROVI" + "SIONAL"
PATTERN = r"\b" + MARKER + r"\b"


def hits(repo: str, ref: str | None) -> list[str]:
    command = ["git", "-C", repo, "grep", "-n", "-I", "-P", PATTERN]
    if ref:
        command.append(ref)
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if result.returncode not in (0, 1):
        raise SystemExit(f"git grep failed in {repo}: {result.stderr.strip()}")
    lines = []
    for line in result.stdout.splitlines():
        if ref and line.startswith(ref + ":"):
            line = line[len(ref) + 1:]
        lines.append(line)
    return lines


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    total = 0
    for spec in argv:
        repo, _, ref = spec.partition("=")
        found = hits(repo, ref or None)
        for line in found:
            print(f"{repo}: {line}")
        print(f"{repo}{'@' + ref if ref else ''}: {len(found)}")
        total += len(found)
    print(f"TOTAL {total}")
    return 0 if total == 0 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
