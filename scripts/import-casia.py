"""Convert the official CASIA-OLHWDB 1.1 test ZIP to local benchmark JSONL."""
import argparse
import gzip
import json
import random
import struct
import tempfile
import zipfile
from pathlib import Path

CACHE = Path.home() / ".cache/xiexie"


def records(data, known):
    offset = 0
    while offset < len(data):
        size, tag, count = struct.unpack_from("<HIH", data, offset)
        end = offset + size
        if size < 12 or size % 4 or end > len(data):
            raise ValueError(f"Invalid record size at {offset}")
        # GB codes are stored as little-endian integers, including ASCII symbols.
        char = (tag & 0xffff).to_bytes(2, "big").decode("gbk", errors="replace")
        if char in known:
            yield char, offset, count, data[offset + 8:end]
        offset = end


def strokes(payload, count):
    ink, stroke = [], []
    for pos, (x, y) in enumerate(struct.iter_unpack("<hh", payload)):
        if x != -1:
            stroke.append([x, y])
        elif y == 0 and stroke:
            ink.append(stroke)
            stroke = []
        elif y == -1 and not stroke and len(ink) == count and (pos + 1) * 4 == len(payload):
            return ink
        else:
            break
    raise ValueError("Invalid POT stroke boundaries")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=CACHE / "Pot1.1Test.zip")
    parser.add_argument("--per-writer", type=int, default=17)
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--output", type=Path, default=CACHE / "casia-test.jsonl")
    args = parser.parse_args()
    if args.per_writer < 1:
        parser.error("--per-writer must be positive")
    if args.offset < 0:
        parser.error("--offset must be non-negative")
    with gzip.open("src/data/chardata.json.gz") as f:
        known = set(json.load(f))
    dest = args.output
    dest.parent.mkdir(parents=True, exist_ok=True)
    seen = set()
    with zipfile.ZipFile(args.archive) as archive, tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        files = sorted(n for n in archive.namelist() if n.lower().endswith(".pot"))
        if not files:
            raise ValueError("No POT files")
        output = Path(tmp) / dest.name
        with output.open("w", encoding="utf8") as out:
            for name in files:
                writer = Path(name).stem
                pool = list(records(archive.read(name), known))
                random.Random(writer).shuffle(pool)
                if len(pool) < args.offset + args.per_writer:
                    raise ValueError(f"Only {len(pool)} supported samples in {name}")
                for char, offset, count, payload in pool[args.offset:args.offset + args.per_writer]:
                    seen.add(char)
                    row = dict(target=char, accept=True, group="CASIA-1.1-test",
                               sample=f"{writer}@{offset}", ink=strokes(payload, count))
                    print(json.dumps(row, ensure_ascii=False), file=out)
        output.replace(dest)
    print(f"{len(files)} writers, {len(files)*args.per_writer} samples, {len(seen)} characters in {dest}")


if __name__ == "__main__":
    main()
