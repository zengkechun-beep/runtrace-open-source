"""从数据库生成广东赛事覆盖快照，避免文档里的数字和库里对不上。

用法（在 server 目录下）：
    python tools/coverage_report.py
    python tools/coverage_report.py --out research/coverage-snapshot.md
"""

from __future__ import annotations

import argparse
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import selectinload

# 允许直接 `python tools/coverage_report.py` 运行：把 server 目录加入模块搜索路径
_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import session_scope
from app.models.discovery import DiscoveryCandidate, DiscoverySource, NearbyReviewDraft
from app.models.event import Event

CITIES = [
    "广州", "深圳", "珠海", "汕头", "佛山", "韶关", "湛江",
    "肇庆", "江门", "茂名", "惠州", "梅州", "汕尾", "河源",
    "阳江", "清远", "东莞", "中山", "潮州", "揭阳", "云浮",
]

STATUS_LABELS = {
    "upcoming": "未开赛",
    "completed": "已结束",
    "cancelled": "已取消",
    "postponed": "已延期",
}


def _fmt_date(value: date | None) -> str:
    return value.isoformat() if value else "—"


def _city_key(value: str | None) -> str:
    if not value:
        return "未知"
    for city in CITIES:
        if city in value:
            return city
    return value


def build_report() -> str:
    with session_scope() as session:
        events = list(
            session.scalars(
                select(Event)
                .where(Event.deleted_at.is_(None))
                .options(selectinload(Event.categories))
                .order_by(Event.start_date)
            )
        )
        pending = list(
            session.scalars(
                select(DiscoveryCandidate)
                .where(DiscoveryCandidate.status == "pending")
                .order_by(DiscoveryCandidate.start_date)
            )
        )
        sources = list(session.scalars(select(DiscoverySource).order_by(DiscoverySource.name)))
        nearby = list(
            session.scalars(
                select(NearbyReviewDraft).where(NearbyReviewDraft.status == "published")
            )
        )

    today = date.today()
    upcoming = [event for event in events if event.start_date and event.start_date >= today]
    finished = [event for event in events if event.start_date and event.start_date < today]

    with_draft = [candidate for candidate in pending if candidate.proposal]
    leads = [candidate for candidate in pending if not candidate.proposal]

    lines: list[str] = []
    add = lines.append

    add("# 广东赛事覆盖快照（自动生成）")
    add("")
    add(f"> 由 `server/tools/coverage_report.py` 生成于 {datetime.now(tz=timezone.utc).astimezone().isoformat(timespec='minutes')}。")
    add("> **请勿手工修改**，数字以数据库为准；重新运行脚本即可刷新。")
    add("")

    add("## 一、总量")
    add("")
    add("| 状态 | 数量 | 含义 |")
    add("| --- | --- | --- |")
    add(f"| 已发布赛事 | {len(events)} | 已进入正式赛事库、App 可见 |")
    add(f"| 其中未开赛 | {len(upcoming)} | — |")
    add(f"| 其中已结束 | {len(finished)} | 应按历史赛事展示 |")
    add(f"| 完整待审草稿 | {len(with_draft)} | 资料齐全，等你审核 |")
    add(f"| 待补证线索 | {len(leads)} | 信息缺失或冲突，暂不可发布 |")
    add(f"| 合计 | {len(events) + len(pending)} | 当前清单内的赛事 |")
    add("")

    add("## 二、已发布赛事")
    add("")
    add("| 城市 | 赛事 | 日期 | 状态 | 项目 |")
    add("| --- | --- | --- | --- | --- |")
    for event in events:
        categories = "、".join(
            f"{category.name}({category.distance_km:g}km)" for category in event.categories
        ) or "—"
        add(
            f"| {event.city} | {event.name} | {_fmt_date(event.start_date)} | "
            f"{STATUS_LABELS.get(event.event_status, event.event_status)} | {categories} |"
        )
    add("")

    add("## 三、待审草稿（资料齐全）")
    add("")
    if with_draft:
        add("| 城市 | 赛事 | 日期 | 来源 |")
        add("| --- | --- | --- | --- |")
        for candidate in with_draft:
            add(
                f"| {_city_key(candidate.city)} | {candidate.name} | {_fmt_date(candidate.start_date)} | "
                f"[{candidate.source_name}]({candidate.url}) |"
            )
    else:
        add("（无）")
    add("")

    add("## 四、待补证线索")
    add("")
    if leads:
        add("| 城市 | 赛事 | 日期 | 缺口 | 来源 |")
        add("| --- | --- | --- | --- | --- |")
        for candidate in leads:
            missing = candidate.review_note or "缺少完整草稿（无 proposal）"
            add(
                f"| {_city_key(candidate.city)} | {candidate.name} | {_fmt_date(candidate.start_date)} | "
                f"{missing} | [{candidate.source_name}]({candidate.url}) |"
            )
    else:
        add("（无）")
    add("")

    add("## 五、21 地市分布")
    add("")
    add("> “有记录”只代表已收集到资料，不代表该市已查全；没有记录也不能判定当地没有赛事。")
    add("")
    add("| 城市 | 已发布 | 待审草稿 | 待补证 | 备注 |")
    add("| --- | --- | --- | --- | --- |")
    empty_cities: list[str] = []
    for city in CITIES:
        published = [event for event in events if _city_key(event.city) == city]
        drafts = [candidate for candidate in with_draft if _city_key(candidate.city) == city]
        city_leads = [candidate for candidate in leads if _city_key(candidate.city) == city]
        note = ""
        if not published and not drafts and not city_leads:
            note = "尚无记录"
            empty_cities.append(city)
        add(f"| {city} | {len(published)} | {len(drafts)} | {len(city_leads)} | {note} |")
    add("")

    add("## 六、来源与周边")
    add("")
    add(f"- 已登记来源：{len(sources)} 个（启用 {sum(1 for source in sources if source.enabled)} 个）")
    add(f"- 已发布周边资料：{len(nearby)} 组")
    add("")
    add("## 七、下一步")
    add("")
    if empty_cities:
        add(f"- 尚无任何记录的地市：{'、'.join(empty_cities)}，需要逐个核对官方目录。")
    if leads:
        add(f"- 仍有 {len(leads)} 条线索缺少完整资料，先补证或明确标注“无法确认 + 原因”。")
    if with_draft:
        add(f"- {len(with_draft)} 份草稿等待你的最终审核。")
    add("- 本快照只统计当前清单内的赛事，不等于“广东赛事已找全”。")
    add("")
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "research" / "coverage-snapshot.md",
        help="输出文件路径",
    )
    args = parser.parse_args()
    report = build_report()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(report, encoding="utf-8")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
