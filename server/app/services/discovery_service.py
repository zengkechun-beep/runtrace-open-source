"""候选赛事扫描、去重、人工核实与原子发布。"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError, ValidationFailedError
from app.core.urls import public_web_url
from app.models.discovery import DiscoveryCandidate, DiscoverySource, NearbyReviewDraft
from app.models.event import Event
from app.repositories.category_repository import CategoryRepository
from app.repositories.event_repository import EventRepository
from app.schemas.discovery import CandidateCreate, NearbyDraftWrite, PublishRequest, ReviewDraft
from app.schemas.event import EventCreate
from app.services.discovery_fetch import extract_candidates, fetch_public_page, public_https_url, public_research_url


class DiscoveryService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def list(self, status: str = "pending", limit: int = 100) -> tuple[list[DiscoveryCandidate], int]:
        query = select(DiscoveryCandidate)
        if status != "all":
            query = query.where(DiscoveryCandidate.status == status)
        total = self.session.scalar(select(func.count()).select_from(query.subquery())) or 0
        rows = self.session.scalars(
            query.order_by(DiscoveryCandidate.created_at.desc()).limit(limit)
        ).all()
        return list(rows), total

    def sources(self) -> list[DiscoverySource]:
        return list(self.session.scalars(select(DiscoverySource).order_by(DiscoverySource.name)).all())

    def guangdong_coverage(self) -> dict:
        """收集记录的城市分布，不把有记录等同于已经查全。"""
        names = (
            "广州", "深圳", "珠海", "汕头", "佛山", "韶关", "河源", "梅州", "惠州", "汕尾",
            "东莞", "中山", "江门", "阳江", "湛江", "茂名", "肇庆", "清远", "潮州", "揭阳", "云浮",
        )
        cities = {name: {"city": name, "published": 0, "drafts": 0, "leads": 0} for name in names}
        for event in self.session.scalars(select(Event).where(
            Event.deleted_at.is_(None), Event.province.in_(["广东", "广东省"])
        )).all():
            city = event.city.removesuffix("市")
            if city in cities:
                cities[city]["published"] += 1
        for candidate in self.session.scalars(select(DiscoveryCandidate).where(
            DiscoveryCandidate.status == "pending"
        )).all():
            city = (candidate.city or "").removesuffix("市")
            if city in cities:
                field = "drafts" if candidate.proposal and candidate.evidence else "leads"
                cities[city][field] += 1
        items = list(cities.values())
        return {"items": items, "cities_with_records": sum(
            1 for row in items if row["published"] + row["drafts"] + row["leads"] > 0
        ), "total_cities": len(names)}

    def nearby_drafts(self) -> list[dict]:
        rows = self.session.execute(
            select(NearbyReviewDraft, Event).join(Event, Event.id == NearbyReviewDraft.event_id)
            .where(NearbyReviewDraft.status == "pending", Event.deleted_at.is_(None))
            .order_by(NearbyReviewDraft.created_at.desc())
        ).all()
        return [self._nearby_read(draft, event) for draft, event in rows]

    @staticmethod
    def _nearby_read(draft: NearbyReviewDraft, event: Event) -> dict:
        return {
            "id": draft.id, "event_id": event.id, "event_name": event.name,
            "city": event.city, "places": draft.places, "status": draft.status,
            "created_at": draft.created_at,
        }

    def prepare_nearby(self, event_id: uuid.UUID, payload: NearbyDraftWrite) -> dict:
        event = self.session.get(Event, event_id)
        if event is None or event.deleted_at is not None:
            raise NotFoundError("正式赛事不存在")
        draft = self.session.scalar(select(NearbyReviewDraft).where(
            NearbyReviewDraft.event_id == event_id, NearbyReviewDraft.status == "pending"
        ).with_for_update())
        if draft is None:
            draft = NearbyReviewDraft(event_id=event_id, places=[])
            self.session.add(draft)
        draft.places = [place.model_dump(mode="json") for place in payload.places]
        self.session.commit()
        return self._nearby_read(draft, event)

    def review_nearby(self, draft_id: uuid.UUID, *, confirmed: bool, note: str | None = None) -> dict:
        draft = self.session.scalar(select(NearbyReviewDraft).where(
            NearbyReviewDraft.id == draft_id).with_for_update())
        if draft is None:
            raise NotFoundError("周边资料草稿不存在")
        if draft.status != "pending":
            raise ConflictError("周边资料已审查，不能重复发布或退回")
        event = self.session.get(Event, draft.event_id)
        if event is None or event.deleted_at is not None:
            raise NotFoundError("正式赛事不存在")
        if confirmed:
            # 全量替换已审核的周边列表，事件更新触发 sync_version；用户本地相册不受影响。
            event.nearby_places = NearbyDraftWrite.model_validate({"places": draft.places}).model_dump(mode="json")["places"]
            draft.status = "published"
            draft.review_note = "审查周边地点及逐条来源后发布"
        else:
            if not note or not note.strip():
                raise ValidationFailedError("请填写退回原因")
            draft.status = "rejected"
            draft.review_note = note.strip()
        self.session.commit()
        return self._nearby_read(draft, event)

    def register_source(self, url: str, name: str) -> DiscoverySource:
        url = public_https_url(url)
        name = name.strip()
        if not name:
            raise ValidationFailedError("来源名称不能为空")
        row = self.session.scalar(select(DiscoverySource).where(DiscoverySource.url == url))
        if row is None:
            if len(self.sources()) >= 10:
                raise ValidationFailedError("最多登记 10 个来源")
            row = DiscoverySource(url=url, name=name)
            self.session.add(row)
        else:
            row.name = name
            row.enabled = True
        self.session.commit()
        return row

    def set_source_enabled(self, source_id: uuid.UUID, enabled: bool) -> DiscoverySource:
        row = self.session.get(DiscoverySource, source_id)
        if row is None:
            raise NotFoundError("来源不存在")
        row.enabled = enabled
        self.session.commit()
        return row

    def scan_registered(self) -> tuple[int, int]:
        """逐个来源独立执行；单个站点不可用不会阻断其他来源。"""
        found = added = 0
        for source in self.sources():
            if not source.enabled:
                continue
            try:
                current_found, current_added = self.scan(source.url, source.name)
                found += current_found
                added += current_added
                source.last_error = None
            except (ValidationFailedError, ConflictError) as error:
                self.session.rollback()
                source.last_error = str(error)[:500]
            source.last_scanned_at = datetime.now(timezone.utc)
            self.session.commit()
        return found, added

    def scan(self, url: str, source_name: str) -> tuple[int, int]:
        source_name = source_name.strip()
        if not source_name:
            raise ValidationFailedError("来源名称不能为空")
        url = public_https_url(url)
        entries = extract_candidates(fetch_public_page(url), url)
        added = 0
        for item in entries:
            if self.session.scalar(
                select(DiscoveryCandidate.id).where(DiscoveryCandidate.url == item["url"])
            ):
                continue
            if self.session.scalar(
                select(Event.id).where(
                    or_(Event.source_url == item["url"], Event.official_url == item["url"])
                )
            ):
                continue
            self.session.add(DiscoveryCandidate(source_name=source_name, **item))
            added += 1
        self.session.commit()
        return len(entries), added

    def add_researched_candidate(self, payload: CandidateCreate) -> DiscoveryCandidate:
        """把人工/AI 查到的官方页面作为待审线索登记，不创建正式赛事。"""

        url = public_research_url(payload.url)
        row = self.session.scalar(select(DiscoveryCandidate).where(DiscoveryCandidate.url == url))
        if row is not None:
            return row
        if self.session.scalar(select(Event.id).where(
            or_(Event.source_url == url, Event.official_url == url)
        )):
            raise ConflictError("该官方页面已关联正式赛事")
        row = DiscoveryCandidate(
            url=url, source_name=payload.source_name.strip(), name=payload.name.strip(),
            city=payload.city, start_date=payload.start_date, description=payload.description,
        )
        if not row.source_name or not row.name:
            raise ValidationFailedError("赛事和来源名称不能为空")
        self.session.add(row)
        self.session.commit()
        return row

    def _pending(self, candidate_id: uuid.UUID) -> DiscoveryCandidate:
        row = self.session.scalar(
            select(DiscoveryCandidate).where(DiscoveryCandidate.id == candidate_id).with_for_update()
        )
        if row is None:
            raise NotFoundError("候选赛事不存在")
        if row.status != "pending":
            raise ConflictError("该候选已处理，不能重复发布或拒绝")
        return row

    def reject(self, candidate_id: uuid.UUID, note: str) -> DiscoveryCandidate:
        row = self._pending(candidate_id)
        if not note.strip():
            raise ValidationFailedError("请填写拒绝原因")
        row.status = "rejected"
        row.review_note = note.strip()
        row.reviewed_at = datetime.now(timezone.utc)
        self.session.commit()
        return row

    def prepare_review(self, candidate_id: uuid.UUID, draft: ReviewDraft) -> DiscoveryCandidate:
        """保存 AI 预填的完整草稿；只改候选表，不推进 App 同步游标。"""

        row = self._pending(candidate_id)
        row.name = draft.event.name
        row.city = draft.event.city
        row.start_date = draft.event.start_date
        row.proposal = draft.event.model_dump(mode="json")
        row.evidence = [item.model_dump() for item in draft.evidence]
        self.session.commit()
        return row

    @staticmethod
    def _check_date_status(start_date, event_status: str) -> None:
        today = datetime.now(timezone(timedelta(hours=8))).date()
        if start_date < today and event_status in ("upcoming", "ongoing"):
            raise ValidationFailedError("比赛日期已过，不能发布为待举办或进行中；请核实赛后状态")
        if start_date > today and event_status == "completed":
            raise ValidationFailedError("比赛日期尚未到来，不能发布为已结束")

    _OFFICIAL_EVIDENCE_KINDS = ("organizer", "government", "association")

    @classmethod
    def _evidence_official_url(cls, evidence) -> str | None:
        """草稿没填官网时，用来源证据里的官方链接兜底（很多赛事只有公众号/公告页）。"""

        for kind in cls._OFFICIAL_EVIDENCE_KINDS:
            for item in evidence:
                if item.kind == kind:
                    return item.url
        return evidence[0].url if evidence else None

    def publish_reviewed(self, candidate_id: uuid.UUID, confirmed: bool) -> DiscoveryCandidate:
        """审查通过后，一次事务发布赛事与全部项目。"""

        row = self._pending(candidate_id)
        if not confirmed:
            raise ValidationFailedError("请先确认已审查草稿和全部来源证据")
        if not row.proposal or not row.evidence:
            raise ValidationFailedError("AI 草稿与来源证据尚未备齐，不能发布")
        draft = ReviewDraft.model_validate({"event": row.proposal, "evidence": row.evidence})
        event_input = draft.event
        self._check_date_status(event_input.start_date, event_input.event_status)
        used_evidence_url = False
        official_url = (event_input.official_url or "").strip()
        if not official_url:
            official_url = self._evidence_official_url(draft.evidence) or ""
            used_evidence_url = bool(official_url)
        if not official_url:
            raise ValidationFailedError("这份草稿没有官网或官方公告地址，也没有可用的来源证据链接，请补充来源后再发布")
        try:
            # 发布只做语法校验，不发 DNS/HTTP：家里电脑离线时也能完成审核发布。
            official_url = public_web_url(official_url)
        except ValidationFailedError as error:
            raise ValidationFailedError("官网或官方公告地址不是可公开访问的网页") from error
        if self.session.scalar(select(Event.id).where(Event.official_url == official_url)):
            raise ConflictError("该官网或公告地址已被正式赛事使用")
        if self.session.scalar(select(Event.id).where(
            Event.name == event_input.name, Event.city == event_input.city,
            Event.start_date == event_input.start_date, Event.deleted_at.is_(None),
        )):
            raise ConflictError("同名、同城市、同日期的正式赛事已存在")

        payload = event_input.model_dump(exclude={"categories"})
        payload.update(
            official_url=official_url,
            verification_status="official_confirmed", source_name=row.source_name,
            source_url=row.url, last_verified_at=datetime.now(timezone.utc),
        )
        event = EventRepository(self.session).create(payload)
        for category in event_input.categories:
            CategoryRepository(self.session).create(event, category.model_dump())
        row.status = "published"
        row.review_note = (
            "审查完整 AI 草稿及来源后发布（官网取自来源证据链接）"
            if used_evidence_url
            else "审查完整 AI 草稿及来源后发布"
        )
        row.reviewed_at = datetime.now(timezone.utc)
        row.published_event_id = event.id
        self.session.commit()
        return row

    def publish(self, candidate_id: uuid.UUID, payload: PublishRequest) -> DiscoveryCandidate:
        row = self._pending(candidate_id)
        if not payload.confirmed:
            raise ValidationFailedError("请先确认已核对赛事官网及日期、地点")
        self._check_date_status(payload.start_date, payload.event_status)
        name = payload.name.strip()
        city = payload.city.strip()
        note = payload.review_note.strip()
        official_url = payload.official_url.strip()
        parsed = urlsplit(official_url)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            raise ValidationFailedError("请填写真实的 HTTPS 赛事官网地址")
        if not note:
            raise ValidationFailedError("请填写核实依据")
        if self.session.scalar(select(Event.id).where(Event.official_url == official_url)):
            raise ConflictError("该官网地址已关联一场赛事")
        if self.session.scalar(select(Event.id).where(
            Event.name == name, Event.city == city, Event.start_date == payload.start_date,
            Event.deleted_at.is_(None),
        )):
            raise ConflictError("同名、同城市、同日期的赛事已存在，请先核对")
        event_data = EventCreate(
            name=name, city=city, province=payload.province,
            start_date=payload.start_date, event_status=payload.event_status,
            official_url=official_url,
            source="web_discovery", source_name=row.source_name, source_url=row.url,
            verification_status="official_confirmed",
        ).model_dump(exclude={"categories"})
        now = datetime.now(timezone.utc)
        event_data["last_verified_at"] = now
        event = EventRepository(self.session).create(event_data)
        row.status = "published"
        row.review_note = note
        row.reviewed_at = now
        row.published_event_id = event.id
        self.session.commit()
        return row
