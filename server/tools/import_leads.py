"""把研究产出的 JSON 线索导入后台待审区。

子代理或 AI 流水线核查完一条线索后会输出固定结构的 JSON（lead/verdict/...）。
本脚本负责把它变成后台里的"待审草稿 + 来源证据"，不创建正式赛事，也不碰 App 同步。

用法（在 server 目录下）：

    .\\.venv\\Scripts\\python.exe tools\\import_leads.py research\\leads-a.json
    .\\.venv\\Scripts\\python.exe tools\\import_leads.py --dry-run research\\leads-*.json

verdict 处理规则：
- publishable            → 写入完整草稿（proposal + evidence），状态仍为 pending，等人工点发布
- needs_more_evidence    → 只写证据与缺口说明，保持 pending（后台显示为"线索"）
- cancelled / not_found  → 只写证据与结论，标记 rejected，避免误发布
"""

from __future__ import annotations

import argparse
import glob
import json
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

_SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_SERVER_DIR))

from sqlalchemy import select  # noqa: E402

from app.core.database import session_scope  # noqa: E402
from app.models.discovery import DiscoveryCandidate  # noqa: E402
from app.schemas.discovery import CandidateCreate, EvidenceItem, ReviewDraft  # noqa: E402
from app.services.discovery_fetch import public_research_url  # noqa: E402
from app.services.discovery_service import DiscoveryService  # noqa: E402

KIND_BY_SOURCE = {
    "official_notice": "organizer",
    "official_site": "organizer",
    "government": "government",
    "association": "association",
    "organizer": "organizer",
    "media": "media",
    "plan": "media",
    "news": "media",
    "post_race": "media",
}


def _parse_dt(value: str | None, *, end_of_day: bool = False) -> datetime | None:
    """把 '2026-09-28 16:00' / '2026-10-01' 统一成带时区的 datetime。"""

    if not value:
        return None
    text = str(value).strip()
    for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            parsed = datetime.strptime(text, fmt)
        except ValueError:
            continue
        if fmt == "%Y-%m-%d" and end_of_day:
            parsed = parsed.replace(hour=23, minute=59)
        # 国内赛事时间按东八区解释，避免"日期差一天"的错位
        return parsed.replace(tzinfo=timezone(timedelta(hours=8)))
    print(f"  ! 无法解析时间：{value}")
    return None


def _evidence(lead: dict[str, Any]) -> list[dict]:
    items: list[dict] = []
    for source in lead.get("sources") or []:
        url = (source.get("url") or "").strip()
        if not url:
            continue
        kind = KIND_BY_SOURCE.get((source.get("type") or "").strip(), "media")
        host = url.split("/")[2] if "//" in url else ""
        if kind == "organizer" and host.endswith(".gov.cn"):
            kind = "government"
        summary = (source.get("claim") or "").strip() or "来源页面"
        try:
            item = EvidenceItem(url=url, kind=kind, summary=summary[:500])
        except ValueError as error:
            print(f"  ! 证据被拒（{url}）：{error}")
            continue
        items.append(item.model_dump())
    return items


def _proposal(lead: dict[str, Any]) -> dict | None:
    """按后台草稿结构拼出赛事字段；拼不出来就返回 None（只当线索处理）。"""

    start_date = (lead.get("start_date") or "").strip()
    categories = lead.get("categories") or []
    if not start_date or not categories:
        return None
    start_point = (lead.get("start_point") or "").strip() or None
    end_point = (lead.get("end_point") or "").strip() or None
    reg_start = _parse_dt(lead.get("registration_start"))
    reg_end = _parse_dt(lead.get("registration_end"), end_of_day=True)
    if reg_start and reg_end and reg_start > reg_end:
        reg_start, reg_end = reg_end, reg_start
    event = {
        "name": (lead.get("name") or lead.get("lead") or "").strip(),
        "province": "广东",
        "city": (lead.get("city") or "").strip(),
        "venue": start_point,
        "start_date": start_date,
        "organizer": None,
        "official_url": (lead.get("official_url") or "").strip() or None,
        "registration_start": reg_start.isoformat() if reg_start else None,
        "registration_end": reg_end.isoformat() if reg_end else None,
        "event_status": lead.get("event_status") or "upcoming",
        "verification_status": "official_confirmed",
        "source": "ai-research",
        "source_name": None,
        "source_url": (lead.get("official_url") or "").strip() or None,
        "description": (lead.get("reason") or "").strip() or None,
        "categories": [],
    }
    for category in categories:
        event["categories"].append(
            {
                "name": (category.get("name") or "").strip(),
                "distance_km": category.get("distance_km"),
                "registration_fee": category.get("registration_fee"),
                "participant_limit": category.get("participant_limit"),
                "start_venue": start_point,
                "finish_venue": end_point,
            }
        )
    return event


def _note(lead: dict[str, Any], limit: int = 500) -> str:
    parts: list[str] = [f"AI 研究结论：{lead.get('verdict')}"]
    reason = (lead.get("reason") or "").strip()
    if reason:
        parts.append(f"理由：{reason}")
    gaps = [gap for gap in (lead.get("gaps") or []) if gap]
    if gaps:
        parts.append("待补：" + "；".join(gaps))
    conflicts = [item for item in (lead.get("conflicts") or []) if item]
    if conflicts:
        parts.append("冲突：" + "；".join(conflicts))
    return "\n".join(parts)[:limit]


def _candidate_url(lead: dict[str, Any]) -> str | None:
    if (lead.get("official_url") or "").strip():
        return lead["official_url"].strip()
    for source in lead.get("sources") or []:
        if (source.get("url") or "").strip():
            return source["url"].strip()
    return None


def _norm(text: str | None) -> str:
    value = unicodedata.normalize("NFKC", text or "")
    return "".join(ch for ch in value if ch.isalnum() or "\u4e00" <= ch <= "\u9fff").lower()


def _find_existing(session, lead: dict[str, Any]) -> DiscoveryCandidate | None:
    """同一赛事往往已有旧线索（不同网址）。按城市+日期或名称关键词认出来，避免重复建条目。"""

    city = (lead.get("city") or "").strip().removesuffix("市")
    start = (lead.get("start_date") or "").strip()
    keyword = _norm(lead.get("lead"))
    rows = session.scalars(
        select(DiscoveryCandidate).where(DiscoveryCandidate.status == "pending")
    ).all()
    for row in rows:
        row_city = (row.city or "").strip().removesuffix("市")
        if city and row_city and city != row_city:
            continue
        same_date = bool(start and row.start_date and row.start_date.isoformat() == start)
        same_name = bool(keyword and keyword in _norm(row.name))
        if same_date or same_name:
            return row
    return None


def import_file(path: Path, *, dry_run: bool) -> tuple[int, int, int]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    leads = payload if isinstance(payload, list) else [payload]
    done = skipped = failed = 0
    with session_scope() as session:
        service = DiscoveryService(session)
        for lead in leads:
            label = lead.get("lead") or lead.get("name") or "?"
            print(f"[{path.name}] {label} → {lead.get('verdict')}")
            url = _candidate_url(lead)
            if not url:
                print("  ! 没有任何可用链接，跳过")
                skipped += 1
                continue
            try:
                url = public_research_url(url)
            except Exception as error:  # noqa: BLE001 - 单条失败不该中断整批
                print(f"  ! 地址不合格（{error}）：{url}")
                skipped += 1
                continue
            evidence = _evidence(lead)
            verdict = lead.get("verdict")
            proposal = _proposal(lead) if verdict == "publishable" else None
            if dry_run:
                if proposal and evidence:
                    draft = ReviewDraft.model_validate({"event": proposal, "evidence": evidence})
                    print(f"  · 校验通过：{draft.event.name}，{len(draft.event.categories)} 个项目，"
                          f"{len(evidence)} 条证据")
                else:
                    print(f"  · 仅线索：{len(evidence)} 条证据，verdict={verdict}（不写库）")
                done += 1
                continue
            try:
                existing = _find_existing(session, lead)
                if existing is not None:
                    candidate = existing
                    print(f"  ~ 复用已有线索：{candidate.name}")
                else:
                    candidate = service.add_researched_candidate(
                        CandidateCreate(
                            url=url,
                            source_name=f"AI 研究 · {lead.get('lead') or '线索'}",
                            name=(lead.get("name") or lead.get("lead") or "").strip(),
                            city=(lead.get("city") or "").strip() or None,
                            start_date=(lead.get("start_date") or None),
                            description=(lead.get("reason") or "")[:2000] or None,
                        )
                    )
                if proposal and evidence:
                    draft = ReviewDraft.model_validate({"event": proposal, "evidence": evidence})
                    service.prepare_review(candidate.id, draft)
                    print(f"  + 完整草稿（{len(draft.event.categories)} 个项目，{len(evidence)} 条证据）")
                else:
                    row = session.scalar(
                        select(DiscoveryCandidate).where(DiscoveryCandidate.id == candidate.id)
                    )
                    if row is not None:
                        row.evidence = evidence or row.evidence
                        row.review_note = _note(lead) or None
                        if verdict in ("cancelled", "not_found"):
                            row.status = "rejected"
                            row.reviewed_at = datetime.now(timezone.utc)
                        session.commit()
                    print(f"  · 仅线索（{len(evidence)} 条证据，verdict={verdict}）")
                done += 1
            except Exception as error:  # noqa: BLE001 - 记录并继续
                session.rollback()
                print(f"  ! 导入失败：{type(error).__name__}: {error}")
                failed += 1
    return done, skipped, failed


def main() -> int:
    parser = argparse.ArgumentParser(description="导入研究 JSON 线索到待审区")
    parser.add_argument("files", nargs="+", help="JSON 文件或通配符")
    parser.add_argument("--dry-run", action="store_true", help="只校验，不写数据库")
    args = parser.parse_args()

    paths: list[Path] = []
    for pattern in args.files:
        matches = [Path(item) for item in glob.glob(pattern)]
        paths.extend(matches or [Path(pattern)])
    total = [0, 0, 0]
    for path in paths:
        if not path.exists():
            print(f"文件不存在：{path}")
            return 2
        done, skipped, failed = import_file(path, dry_run=args.dry_run)
        total = [total[0] + done, total[1] + skipped, total[2] + failed]
    print(f"\n导入 {total[0]} 条，跳过 {total[1]} 条，失败 {total[2]} 条")
    return 1 if total[2] else 0


if __name__ == "__main__":
    raise SystemExit(main())
