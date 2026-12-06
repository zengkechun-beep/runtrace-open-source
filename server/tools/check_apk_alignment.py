"""检查 APK 内 arm64 原生库的 ELF 段对齐（Android 15 的 16KB page size 兼容性）。

用法：python server/tools/check_apk_alignment.py <apk>
输出每个 .so 的 PT_LOAD p_align 与是否满足 16KB 要求。
"""

from __future__ import annotations

import struct
import sys
import zipfile


def elf_load_aligns(data: bytes) -> list[int]:
    if data[:4] != b"\x7fELF":
        raise ValueError("not an ELF file")
    is_64 = data[4] == 2
    little = data[5] == 1
    endian = "<" if little else ">"
    if is_64:
        e_phoff = struct.unpack_from(endian + "Q", data, 0x20)[0]
        e_phentsize = struct.unpack_from(endian + "H", data, 0x36)[0]
        e_phnum = struct.unpack_from(endian + "H", data, 0x38)[0]
    else:
        e_phoff = struct.unpack_from(endian + "I", data, 0x1C)[0]
        e_phentsize = struct.unpack_from(endian + "H", data, 0x2A)[0]
        e_phnum = struct.unpack_from(endian + "H", data, 0x2C)[0]

    aligns: list[int] = []
    for index in range(e_phnum):
        base = e_phoff + index * e_phentsize
        p_type = struct.unpack_from(endian + "I", data, base)[0]
        if p_type != 1:  # PT_LOAD
            continue
        if is_64:
            p_align = struct.unpack_from(endian + "Q", data, base + 0x30)[0]
        else:
            p_align = struct.unpack_from(endian + "I", data, base + 0x1C)[0]
        aligns.append(p_align)
    return aligns


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: check_apk_alignment.py <apk>")
        return 2
    path = argv[1]
    bad: list[str] = []
    total = 0
    with zipfile.ZipFile(path) as archive:
        names = sorted(n for n in archive.namelist() if n.startswith("lib/") and n.endswith(".so"))
        if not names:
            print("no native libraries in APK")
            return 1
        for name in names:
            total += 1
            aligns = elf_load_aligns(archive.read(name))
            worst = min(aligns) if aligns else 0
            ok = worst >= 16384
            print(f"{'OK  ' if ok else 'LOW '} align={worst:<6} {name}")
            if not ok:
                bad.append(name)
    print(f"\n{total} libraries, {len(bad)} below 16KB alignment")
    if bad:
        print("16KB-page devices (Android 15+ on 16KB kernels) may fail to load these.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
