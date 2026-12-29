# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
import json
import sys

from . import convert, decode, encode, new_key_file


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if len(argv) >= 2 and argv[0] == "decode":
        print(json.dumps(decode(argv[1]), ensure_ascii=False))
    elif len(argv) >= 3 and argv[0] == "encode":
        print(encode(argv[1], json.loads(open(argv[2], encoding="utf-8").read()), note=argv[3] if len(argv) > 3 else None))
    elif len(argv) >= 2 and argv[0] == "convert":
        print(convert(argv[1]))
    elif argv[:1] == ["slots"]:
        from . import slots
        return slots.main(argv[1:])
    elif len(argv) >= 2 and argv[0] == "new-key":
        new_key_file(argv[1])
        print(f"新密钥已写到 {argv[1]}（只有本人可读；内容不显示）")
    else:
        print("python -B -m gkmscode encode <kind> <file.json> [note] | decode <code> | convert <old code> | new-key <file> | slots add <preview.json> | slots settle")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
