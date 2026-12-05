# SPDX-License-Identifier: MIT
"""Ed25519 signature verification (RFC 8032), standard library only.

Verification only; nothing here handles a private key. The equation is the
cofactorless one OpenSSL uses: encode([S]B - [k]A) and compare the bytes with
R. That keeps this shell's PASS/FAIL identical to Node's node:crypto verify.
The callers also require S < L and a canonical public key before calling.
"""
import hashlib

P = 2**255 - 19
L = 2**252 + 27742317777372353535851937790883648493
D = (-121665 * pow(121666, P - 2, P)) % P
SQRT_M1 = pow(2, (P - 1) // 4, P)

_BY = (4 * pow(5, P - 2, P)) % P


def _recover_x(y, sign):
    if y >= P:
        return None
    x2 = (y * y - 1) * pow(D * y * y + 1, P - 2, P) % P
    if x2 == 0:
        # OpenSSL accepts x = 0 whatever the sign bit says; do the same.
        return 0
    x = pow(x2, (P + 3) // 8, P)
    if (x * x - x2) % P != 0:
        x = x * SQRT_M1 % P
    if (x * x - x2) % P != 0:
        return None
    if (x & 1) != sign:
        x = P - x
    return x


_BX = _recover_x(_BY, 0)
_B = (_BX, _BY, 1, _BX * _BY % P)
_ZERO = (0, 1, 1, 0)


def _add(p1, p2):
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = (y1 - x1) * (y2 - x2) % P
    b = (y1 + x1) * (y2 + x2) % P
    c = 2 * t1 * t2 * D % P
    d = 2 * z1 * z2 % P
    e, f, g, h = b - a, d - c, d + c, b + a
    return (e * f % P, g * h % P, f * g % P, e * h % P)


def _mul(s, point):
    q = _ZERO
    while s > 0:
        if s & 1:
            q = _add(q, point)
        point = _add(point, point)
        s >>= 1
    return q


def _encode(point):
    x, y, z, _ = point
    zi = pow(z, P - 2, P)
    x, y = x * zi % P, y * zi % P
    return (y | ((x & 1) << 255)).to_bytes(32, "little")


def _decode(raw):
    if len(raw) != 32:
        return None
    n = int.from_bytes(raw, "little")
    sign = n >> 255
    y = n & ((1 << 255) - 1)
    x = _recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, x * y % P)


def is_canonical_point(raw):
    return len(raw) == 32 and (int.from_bytes(raw, "little") & ((1 << 255) - 1)) < P


def is_small_order(raw):
    """True when [8]A is the identity: one of the eight points no honest key can be.
    Under such a key the check passes for signatures nobody made, so callers refuse it at load."""
    a = _decode(raw)
    if a is None:
        return False
    x, y, z, _ = _mul(8, a)
    return x % P == 0 and (y - z) % P == 0


def scalar_below_order(raw):
    return int.from_bytes(raw, "little") < L


def verify(public_key, message, signature):
    if len(public_key) != 32 or len(signature) != 64:
        return False
    a = _decode(public_key)
    if a is None:
        return False
    s = int.from_bytes(signature[32:], "little")
    if s >= L:
        return False
    k = int.from_bytes(hashlib.sha512(signature[:32] + public_key + message).digest(), "little") % L
    neg_a = ((P - a[0]) % P, a[1], a[2], (P - a[3]) % P)
    check = _add(_mul(s, _B), _mul(k, neg_a))
    return _encode(check) == signature[:32]
