# SPDX-License-Identifier: MIT
import sys

from .core import run


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    try:
        code, out, err = run(argv)
    except Exception as error:  # an internal bug, reported as a failure
        code, out, err = 1, ["Verdict FAIL (internal error: %s)" % error], []
    if out:
        sys.stdout.buffer.write(("\n".join(out) + "\n").encode("utf-8"))
        sys.stdout.flush()
    if err:
        sys.stderr.buffer.write(("\n".join(err) + "\n").encode("utf-8"))
        sys.stderr.flush()
    return code
