"""导出全量数据快照（JSON），供网盘/对象存储发布给手机端离线使用。

用法（在 server 目录下）：
    .\\.venv\\Scripts\\python.exe tools\\export_snapshot.py
    .\\.venv\\Scripts\\python.exe tools\\export_snapshot.py --out D:\\snapshots
    .\\.venv\\Scripts\\python.exe tools\\export_snapshot.py --no-dated

产物（目录内）：
    snapshot-latest.json   最新快照（客户端拉这个）
    snapshot-<时间>.json   带时间戳的副本（便于回滚/排查）
    manifest.json          版本、条目数、sha256、文件大小（发布前校验用）
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime
from pathlib import Path

_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import session_scope
from app.services.snapshot_service import SnapshotService


def build_payload(snapshot) -> dict:
    return {
        "version": snapshot.version,
        "generated_at": snapshot.generated_at.isoformat(),
        "total": snapshot.total,
        "sha256": snapshot.sha256,
        "items": [item.model_dump(mode="json") for item in snapshot.items],
    }


def write_snapshot(out_dir: Path, *, dated: bool = True) -> tuple[Path, dict]:
    with session_scope() as session:
        snapshot = SnapshotService(session).build()

    payload = build_payload(snapshot)
    text = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
    data = text.encode("utf-8")

    out_dir.mkdir(parents=True, exist_ok=True)
    latest = out_dir / "snapshot-latest.json"
    latest.write_bytes(data)

    if dated:
        stamp = datetime.now().astimezone().strftime("%Y%m%d-%H%M")
        (out_dir / f"snapshot-{stamp}.json").write_bytes(data)

    items = payload["items"]
    manifest = {
        "version": payload["version"],
        "generated_at": payload["generated_at"],
        "total": payload["total"],
        "deleted": sum(1 for item in items if item["deleted"]),
        "categories": sum(len(item["categories"]) for item in items),
        "sha256": payload["sha256"],
        "file": latest.name,
        "file_sha256": hashlib.sha256(data).hexdigest(),
        "file_bytes": len(data),
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return latest, manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="导出 RunTrace 全量数据快照")
    parser.add_argument(
        "--out",
        default=str(_SERVER_DIR / "exports"),
        help="输出目录（默认 server/exports）",
    )
    parser.add_argument("--no-dated", action="store_true", help="不写带时间戳的副本")
    args = parser.parse_args(argv)

    latest, manifest = write_snapshot(Path(args.out), dated=not args.no_dated)
    print(f"已导出 {latest}")
    print(
        f"版本 {manifest['version']}｜赛事 {manifest['total']} 场"
        f"（墓碑 {manifest['deleted']}）｜项目 {manifest['categories']} 条"
        f"｜{manifest['file_bytes']} 字节"
    )
    print(f"sha256 {manifest['sha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
