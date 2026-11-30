# Atlas Delivery qualification

**Passed on an Aether-owned, disconnected P-BOX Linux guest.** This run qualifies the Atlas delivery lifecycle for one synthetic audit-logging repair. The [Atlas Delivery showcase](../../README.md#atlas-delivery) reconstructs these recorded results.

## Client guest

| Check | Observed result |
| :--- | :--- |
| Guest | Ubuntu 24.04 x86-64, CPython 3.12.3, QEMU with KVM |
| Isolation | QEMU exposed zero NICs before and after reboot. Both guest snapshots showed only `lo` and no IPv4 or IPv6 routes. |
| Media | Setup and qualification ISOs were read-only. The QCOW2 overlay was a separate writable disk. |
| Offline install | The sealed wheelhouse verified against its separately supplied manifest digest. Atlas returned `READY` after installing all four pinned wheels. |
| Approved change | Audit logging moved from **off** to **on**. Report limit stayed at **41**. The operator entered the digest for this exact plan. |
| Apply | Two requests returned one committed result at generation **1**. The audit event was emitted and report behavior stayed the same. |
| Reboot | Boot ID changed from `d39f8805-b582-43a7-8e28-53a2484b3fcb` to `14dede2d-4d99-499d-a565-96607643b1a3`. The recorded repair reopened intact. |
| Rollback | Original settings returned at generation **2**. |
| Revocation | Signed trust update caused a fresh apply to return `REVISION_REVOKED`. The target stayed at generation **2**. Repeated closeout returned the same outcome. |

The completed run followed an earlier attempt that stopped at a mismatched approval. The table and receipts come from the completed run.

## Reviewer closeout

The reviewer ran outside the guest and enrolled the client verification key before receiving receipts. The ledger accepted `APPLIED` and `ROLLED_BACK` under separate challenges. It rejected a stale challenge and a signed receipt for the wrong outcome, leaving the rollback request pending. Both accepted receipts were recovered from the ledger after the transfer copies were removed.

- [Signed apply receipt](atlas-delivery-evidence/apply.json)
- [Signed rollback receipt](atlas-delivery-evidence/rollback.json)
- [Enrolled client public key](atlas-delivery-evidence/client-public.pem)

The JSON files preserve the exact signed receipt bytes. To verify a signature, use Ed25519 with the public key and the UTF-8 JSON encoding of the `statement` object, with keys sorted and separators `(",", ":")`. Decode the hex `signature` before verification. The receipt hashes below cover the complete JSON files. The two statements bind the same plan and repair package to separate challenges and recording generations.

## Measurements

| Measurement | Result |
| :--- | :--- |
| Signed repair package | 978 bytes |
| Sealed wheelhouse | 4,843,770 bytes across four wheels and the manifest |
| Offline install from staged media | 4.88 s |
| First approved guest apply | 115 ms |
| Approved apply attempts / commits / duplicate commits | 2 / 1 / 0 |
| Guest allocation | 2 vCPUs and 2,048 MiB RAM |
| QEMU resource use | 57.08 CPU-s and 695 MiB peak RSS |
| Writable overlay allocation | 105,652,224 bytes |
| Complete run / approval wait | 744 s / 231 s |
| Model inference calls / QPU calls | 0 / 0 |

Install time begins with the staged wheelhouse. Apply time covers the first guest apply command. Active operator time and incremental host and bandwidth costs were unmeasured. Model and QPU charges were $0 for this run.

## SHA-256 pins

| Artifact or record | SHA-256 |
| :--- | :--- |
| Ubuntu 24.04 x86-64 image | `sha256:04e8f2461a16a44e78a370284471f29616cdd9baf1893df25807b71f985b6c94` |
| Read-only qualification ISO | `sha256:3ff425b0c330718266b49aa96f397f0db459496141848dfe80ecfa30b334be22` |
| Wheelhouse manifest | `sha256:8eb671b952e3fb13b7b5e531e272ad252240cc429180107e8a35f86f0ebb2ecd` |
| aether_atlas-0.1.0-py3-none-any.whl | `sha256:40e8db491ce793ab46ac0672fc9155a813a3c435cf2d62cf09a395dabf14b044` |
| cffi-2.0.0-cp312-cp312-manylinux2014_x86_64.manylinux_2_17_x86_64.whl | `sha256:3e17ed538242334bf70832644a32a7aae3d83b57567f9fd60a26257e992b79ba` |
| cryptography-46.0.7-cp311-abi3-manylinux_2_28_x86_64.whl | `sha256:420b1e4109cc95f0e5700eed79908cef9268265c773d3a66f7af1eef53d409ef` |
| pycparser-2.22-py3-none-any.whl | `sha256:c3702b6d3dd8c7abc1afa565d7e63d53a1d0bd86cdc24edd75470f4de499cfcc` |
| Signed repair package | `sha256:3de2d03c55c67c718d6050f779fc11549702fabbac0afdb48848667a7d61a7f3` |
| Approved repair plan | `sha256:1a9e8906f0d62a017f3a2931942e72228dfec3819e96ad733291a86f48e970b4` |
| Committed apply result | `sha256:be1eeec7714291f8d7a7955f6b6e5e48d262a4cb647ca8a2fb7d95427c0e89b8` |
| Committed rollback result | `sha256:7e564b1597b448a92a26f43d4d37857bc824c4cacc0f2f55e71a94f0c697c76b` |
| Revocation trust snapshot | `sha256:aae9545b3a74997c23bdc95ac14c87a56bc95e34961f16f3cc375d1d74fe0db0` |
| Apply receipt | `sha256:3496a8e342a42288f08bfc90fa91c7997be09d5825c4ccb18599ae576eef9877` |
| Rollback receipt | `sha256:ebb05d2d95f88d49cfdf974ac09ce3e3071558a3b3ad15caa4cb7fa4a8c0b350` |
| Complete run evidence archive | `sha256:36542a14824848bc581ab4ca8a3e3d4c30ff334617748a835ffcaf659ab4045e` |
