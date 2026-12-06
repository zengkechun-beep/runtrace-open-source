"""批量导入「起终点周边」资料，生成待审草稿（后台 → 发现 → 周边资料待审核）。

只写草稿，不直接改赛事：审核通过后才进 App。数据格式（UTF-8 JSON）：

[
  {
    "event": "2026深圳马拉松",
    "places": [
      {
        "kind": "transport",
        "anchor": "start",
        "name": "市民中心地铁站 A 口",
        "category_name": "地铁 2/4 号线",
        "address": "福田区福中三路",
        "distance_m": 300,
        "source_url": "https://example.com/guide",
        "note": "出站步行约 5 分钟到起点"
      }
    ]
  }
]

同一赛事已有待审草稿时不会报错，而是原地更新那份草稿（唯一索引只允许一场一条待审）。

用法（在 server 目录下）：
    python tools/nearby_import.py --file research/nearby-shenzhen.json
    python tools/nearby_import.py --file places.json --dry-run

字段要求见 app/schemas/event.py 的 NearbyPlace：source_url 必须是 https，
kind ∈ hotel / food / transport / sightseeing，anchor ∈ start / finish；
距离没有可信来源就留空，不要估。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import select

# 允许直接 `python tools/nearby_import.py` 运行
_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import session_scope
from app.models.discovery import NearbyReviewDraft
from app.models.event import Event
from app.schemas.discovery import NearbyDraftWrite
from app.schemas.event import NearbyPlace
from app.services.discovery_service import DiscoveryService


def _load_payload(path: Path) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise SystemExit("JSON 顶层必须是数组：[{event, places}, ...]")
    return data


def _resolve_event(session, entry: dict[str, Any]) -> Event:
    event_id = entry.get("event_id")
    name = entry.get("event")
    if event_id:
        event = session.get(Event, event_id)
        if event is None or event.deleted_at is not None:
            raise LookupError(f"event_id {event_id} 不存在或已删除")
        return event
    if not name:
        raise LookupError("缺少 event（赛事全名）或 event_id")
    matches = session.execute(
        select(Event).where(Event.name == name, Event.deleted_at.is_(None))
    ).scalars().all()
    if not matches:
        raise LookupError(f"找不到赛事：{name}")
    if len(matches) > 1:
        raise LookupError(f"赛事名不唯一，请改用 event_id：{name}")
    return matches[0]


def _pending_draft(session, event_id) -> NearbyReviewDraft | None:
    return session.scalar(
        select(NearbyReviewDraft).where(
            NearbyReviewDraft.event_id == event_id,
            NearbyReviewDraft.status == "pending",
        )
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--file", type=Path, required=True, help="周边资料 JSON 文件")
    parser.add_argument("--dry-run", action="store_true", help="只校验，不写库")
    args = parser.parse_args()

    entries = _load_payload(args.file)
    created = updated = skipped = failed = 0
    total_places = 0

    for entry in entries:
        label = entry.get("event") or entry.get("event_id")
        try:
            with session_scope() as session:
                event = _resolve_event(session, entry)
                raw_places = entry.get("places") or []
                places = [NearbyPlace.model_validate(item).model_dump(mode="json") for item in raw_places]
                if not places:
                    raise ValueError("places 为空")
                payload = NearbyDraftWrite.model_validate({"places": places})
                existing = _pending_draft(session, event.id)
                if existing is not None and existing.places == places:
                    print(f"skip  {event.name}: 已有相同内容的待审草稿")
                    skipped += 1
                    continue
                total_places += len(places)
                if args.dry_run:
                    action = "更新" if existing is not None else "新建"
                    print(f"ok    {event.name}: {len(places)} 条（dry-run，将{action}待审草稿，未写库）")
                    created += 1
                    continue
                DiscoveryService(session).prepare_nearby(event.id, payload)
                if existing is None:
                    created += 1
                    print(f"draft {event.name}: {len(places)} 条（新建）")
                else:
                    updated += 1
                    print(f"draft {event.name}: {len(places)} 条（更新已有待审草稿）")
        except Exception as exc:  # noqa: BLE001 - 逐条报错，继续处理下一条
            failed += 1
            print(f"FAIL  {label}: {exc}", file=sys.stderr)

    print(
        f"\n完成：新建草稿 {created} 场 / 更新 {updated} 场 / 跳过 {skipped} / 失败 {failed}，"
        f"共 {total_places} 条周边；到后台「发现 → 周边资料待审核」逐条核对后发布。"
    )
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
