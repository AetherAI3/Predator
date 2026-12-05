# SPDX-License-Identifier: MIT
"""Run with: python -m unittest discover -s tools -p 'test_verify_core.py' -t tools"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

from verify_core import ed25519
from verify_core.core import run

TOOLS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SET = os.path.join(TOOLS, "verify-fixtures", "set")
CORE = os.path.join(TOOLS, "verify_core")
CORE_FILES = ["__init__.py", "__main__.py", "cli.py", "core.py", "ed25519.py"]


def cli(args, cwd, pythonpath):
    env = dict(os.environ, PYTHONPATH=pythonpath, PYTHONDONTWRITEBYTECODE="1")
    return subprocess.run([sys.executable] + args, cwd=cwd, env=env, capture_output=True, text=True)


class VerifyCoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="predator-verify-py-")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_fixture_self_test_passes_from_source_tree(self):
        code, out, _ = run(["fixtures"])
        self.assertEqual(code, 0, "\n".join(out))
        self.assertIn("Core digest NOT VENDORED", out)

    def test_rfc8032_vectors(self):
        pk = bytes.fromhex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c")
        sig = bytes.fromhex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
                            "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00")
        self.assertTrue(ed25519.verify(pk, b"\x72", sig))
        self.assertFalse(ed25519.verify(pk, b"\x73", sig))

    def test_tampered_fixture_turns_self_test_red(self):
        shutil.copytree(CORE, os.path.join(self.tmp, "verify_core"),
                        ignore=shutil.ignore_patterns("__pycache__", "test_*"))
        shutil.copytree(SET, os.path.join(self.tmp, "verify-fixtures", "set"))
        target = os.path.join(self.tmp, "verify-fixtures", "set", "good", "atlas-labeled.json")
        with open(target, encoding="utf-8") as fh:
            text = fh.read()
        with open(target, "w", encoding="utf-8", newline="") as fh:
            fh.write(text.replace("enable-audit-log/v1", "enable-audit-log/v2"))
        r = cli(["-m", "verify_core", "fixtures"], self.tmp, self.tmp)
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("MISMATCH good-labeled ", r.stdout)
        self.assertIn("actual:   good/atlas-labeled.json FAIL | signature does not verify under any trusted key",
                      r.stdout)

    def _vendored_layout(self):
        pkg = os.path.join(self.tmp, "predator_verify")
        os.makedirs(os.path.join(pkg, "verify_core"))
        files = {}
        for name in CORE_FILES:
            shutil.copyfile(os.path.join(CORE, name), os.path.join(pkg, "verify_core", name))
            with open(os.path.join(CORE, name), "rb") as fh:
                files["verify_core/" + name] = hashlib.sha256(fh.read()).hexdigest()
        shutil.copytree(SET, os.path.join(pkg, "fixtures"))
        for root, _, names in os.walk(os.path.join(pkg, "fixtures")):
            for name in names:
                full = os.path.join(root, name)
                rel = os.path.relpath(full, pkg).replace(os.sep, "/")
                with open(full, "rb") as fh:
                    files[rel] = hashlib.sha256(fh.read()).hexdigest()
        with open(os.path.join(pkg, "vendor.json"), "w", encoding="utf-8") as fh:
            json.dump({"schema": "predator.verify-vendor/v1", "source_commit": "0" * 40, "files": files}, fh)
        return pkg

    def test_vendored_digest_mismatch_turns_self_test_red(self):
        pkg = self._vendored_layout()
        ok = cli(["-m", "predator_verify.verify_core", "fixtures"], self.tmp, self.tmp)
        self.assertEqual(ok.returncode, 0, ok.stdout + ok.stderr)
        self.assertIn("Core source " + "0" * 40, ok.stdout)
        self.assertIn("Core digest MATCH", ok.stdout)
        with open(os.path.join(pkg, "verify_core", "core.py"), "a", encoding="utf-8") as fh:
            fh.write("\n# drift\n")
        bad = cli(["-m", "predator_verify.verify_core", "fixtures"], self.tmp, self.tmp)
        self.assertEqual(bad.returncode, 1)
        self.assertIn("Core digest MISMATCH", bad.stdout)

    def test_repo_staged(self):
        repo = os.path.join(self.tmp, "repo")
        research = os.path.join(repo, "docs", "research")
        os.makedirs(research)

        def git(*args):
            subprocess.run(["git", "-C", repo] + list(args), check=True, capture_output=True)

        git("init", "-q")
        shutil.copyfile(os.path.join(SET, "keys", "trusted.json"), os.path.join(research, "trusted-keys.json"))
        code, out, _ = run(["repo", "--staged"], cwd=repo)
        self.assertEqual(code, 0, out)
        self.assertIn("Repo PASS | no staged receipts under docs/research", out)
        shutil.copyfile(os.path.join(SET, "good", "atlas-labeled.json"), os.path.join(research, "a.json"))
        shutil.copyfile(os.path.join(SET, "refuse", "tampered.json"), os.path.join(research, "b.json"))
        git("add", "docs/research/a.json")
        code, out, _ = run(["repo", "--staged"], cwd=repo)
        self.assertEqual(code, 0, out)
        git("add", "docs/research/b.json")
        code, out, _ = run(["repo", "--staged"], cwd=repo)
        self.assertEqual(code, 1)
        self.assertIn("docs/research/b.json FAIL | signature does not verify under any trusted key", out)

    def test_usage_errors_exit_2(self):
        for argv in ([], ["nope"], ["receipt"], ["receipt", "x"], ["fixtures", "x"], ["chain", "--trusted", "a"]):
            code, out, _ = run(argv)
            self.assertEqual(code, 2, argv)
            self.assertEqual(out, [])

    def test_no_network_code(self):
        for name in CORE_FILES:
            with open(os.path.join(CORE, name), encoding="utf-8") as fh:
                text = fh.read()
            for banned in ("import socket", "urllib", "http.client", "import ssl", "requests"):
                self.assertNotIn(banned, text, name)

    # ---------- ATL4S catalog v1 ----------

    def _catalog(self, name, *extra):
        vectors = os.path.join(TOOLS, "atl4s-catalog-vectors")
        path = os.path.join(vectors, name)
        return path, run(["catalog", "--trust", os.path.join(vectors, "trust.json"), "--at", "1796346000000"]
                         + list(extra) + [path])

    def test_catalog_verdicts(self):
        try:
            from cryptography.hazmat.primitives.asymmetric import mldsa  # noqa: F401
        except ImportError:
            self.skipTest("needs cryptography 50+ for ML-DSA-65")
        path, (code, out, _) = self._catalog("valid/catalog-g2.json")
        self.assertEqual(code, 0, out)
        self.assertTrue(out[-1].startswith("Verdict PASS (catalog: "))
        for name, extra, reason in [
            ("valid/catalog-g1.json", ["--min-generation", "2"], "generation 1 is lower than 2"),
            ("refusals/ml-dsa-from-another-key/catalog.json", [], "ML-DSA-65 signature does not verify"),
            ("refusals/ml-dsa-other-context/catalog.json", [], "ML-DSA-65 signature does not verify"),
            ("refusals/other-audience/catalog.json", [], "catalog audience does not match the trust record"),
        ]:
            path, (code, out, _) = self._catalog(name, *extra)
            self.assertEqual((code, out[-2]), (1, path + " FAIL | " + reason))

    def test_catalog_usage_errors_exit_2(self):
        trust = os.path.join(TOOLS, "atl4s-catalog-vectors", "trust.json")
        for argv in (["catalog"], ["catalog", "x"], ["catalog", "--trust", trust],
                     ["catalog", "--trust", trust, "a", "b"], ["catalog", "--trust", trust, "--at", "01", "a"],
                     ["catalog", "--trusted", trust, "a"], ["receipt", "a", "--trusted", trust, "--at", "5"]):
            code, out, _ = run(argv)
            self.assertEqual(code, 2, argv)
            self.assertEqual(out, [])


SMALL_ORDER = [
    "0000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000080",
    "0100000000000000000000000000000000000000000000000000000000000000",
    "0100000000000000000000000000000000000000000000000000000000000080",
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
    "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
]


class SmallOrderKeys(unittest.TestCase):
    """A key of order 1, 2, 4 or 8 lets signatures nobody made pass. Every shell refuses them."""

    def test_the_list_is_exactly_the_torsion_points_the_curve_code_finds(self):
        found = set()
        seed = 0
        while len(found) < 8:
            raw = hashlib.sha256(b"torsion %d" % seed).digest()
            seed += 1
            point = ed25519._decode(raw[:31] + bytes([raw[31] & 0x7F]))
            if point is None:
                continue
            torsion = ed25519._mul(ed25519.L, point)
            for k in range(8):
                found.add(ed25519._encode(ed25519._mul(k, torsion) if k else ed25519._ZERO))
        for raw in list(found):
            if ed25519._decode(raw)[0] == 0:        # x = 0 is accepted with either sign bit
                found.add(raw[:31] + bytes([raw[31] | 0x80]))
        self.assertEqual(sorted(r.hex() for r in found), SMALL_ORDER)
        for raw in found:
            self.assertTrue(ed25519.is_canonical_point(raw) and ed25519.is_small_order(raw))

    def test_the_javascript_shells_carry_the_same_list(self):
        repo = os.path.dirname(TOOLS)
        for rel in ("tools/verify-core/predator-verify.mjs", "packages/predator-verify-web/src/core.mjs"):
            with open(os.path.join(repo, *rel.split("/")), encoding="utf-8") as stream:
                text = stream.read()
            block = text.split("const ED25519_SMALL_ORDER = new Set([")[1].split("]);")[0]
            self.assertEqual([line.strip(" ',") for line in block.strip().splitlines()], SMALL_ORDER, rel)

    def test_before_the_refusal_this_shell_passed_unsigned_messages(self):
        """The reason for the rule, kept as a test: the bare equation holds for a signature nobody made."""
        identity = bytes.fromhex(SMALL_ORDER[2])
        for n in range(8):
            self.assertTrue(ed25519.verify(identity, b"anything %d" % n, identity + bytes(32)))

    def test_honest_keys_are_not_small_order(self):
        for name in ("fixture-a.pem", "fixture-b.pem"):
            with open(os.path.join(SET, "keys", name), encoding="ascii") as stream:
                body = "".join(stream.read().splitlines()[1:-1])
            import base64
            self.assertFalse(ed25519.is_small_order(base64.b64decode(body)[12:]))

    def _swap_key(self, doc_path, where, fingerprint):
        import base64
        with open(doc_path, encoding="utf-8") as stream:
            doc = json.load(stream)
        target = where(doc)
        prefix = base64.urlsafe_b64decode(target["public_keys"]["Ed25519"] + "=")[:12]
        other = base64.urlsafe_b64decode(target["public_keys"]["ML-DSA-65"] + "==")
        results = []
        for spelled in SMALL_ORDER:
            der = prefix + bytes.fromhex(spelled)
            target["public_keys"]["Ed25519"] = base64.urlsafe_b64encode(der).decode().rstrip("=")
            fingerprint(target, [der, other])
            with tempfile.TemporaryDirectory() as folder:
                path = os.path.join(folder, "trust.json")
                with open(path, "w", encoding="ascii", newline="") as stream:
                    stream.write(json.dumps(doc, sort_keys=True, separators=(",", ":")))
                results.append(path_result(path))
        return results

    def test_blu4_and_catalog_trust_files_refuse_them_too(self):
        from verify_core import core

        def blu4(path):
            try:
                core.load_blu4_trust(path, "/")
            except core.Refusal as error:
                return str(error)
            return "loaded"

        def catalog(path):
            try:
                core.load_catalog_trust(path, "/")
            except core.Refusal as error:
                return str(error)
            return "loaded"

        global path_result
        path_result = blu4
        out = self._swap_key(os.path.join(TOOLS, "blu4-vectors", "trust.json"), lambda d: d["keys"][0],
                             lambda t, ders: t.__setitem__("key_fingerprint", core.blu4_key_fingerprint(ders)))
        self.assertEqual(set(out), {'invalid public keys for "fixture-blu4-owner-01"'})
        path_result = catalog
        out = self._swap_key(os.path.join(TOOLS, "atl4s-catalog-vectors", "trust.json"), lambda d: d,
                             lambda t, ders: t.__setitem__("key_pair_fingerprint", core.catalog_pair_fingerprint(ders)))
        self.assertEqual(set(out), {"invalid Ed25519 public key"})


if __name__ == "__main__":
    unittest.main()
