"""AI 研究服务：来源页面 → 逐字引用核对 → 待审草稿。

设计要点（与"AI 自动写赛事"的常见风险对应）：
- 模型只能看到后台抓下来的网页正文，不能凭记忆编造；
- 每个关键字段必须附带该页面里的逐字引用，后台再用字符串比对验证；
- 引用验证不过、来源不足或模型自述 blocked，任务就以 blocked 结束，绝不写入草稿；
- 研究任务只写 discovery_candidates，发布仍由人工确认。
"""

from __future__ import annotations

import logging
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Callable

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ConflictError, NotFoundError, ValidationFailedError
from app.models.discovery import DiscoveryCandidate
from app.models.event import Event
from app.models.research import ResearchJob
from app.schemas.discovery import ReviewDraft
from app.services.discovery_fetch import (
    SearchHit,
    fetch_public_document,
    parse_page,
    public_research_url,
)
from app.services.discovery_fetch import search_web as _search_web
from app.services.llm import LLMCallError, LLMClient, LLMNotConfigured
from app.services.research_prompt import (
    PROMPT_VERSION,
    SUGGEST_SYSTEM,
    SYSTEM_PROMPT,
    Page,
    build_suggest_prompt,
    build_user_prompt,
)

logger = logging.getLogger(__name__)

REQUIRED_QUOTE_FIELDS = ("name", "start_date", "city", "categories")
OFFICIAL_KINDS = ("organizer", "government", "association")
RACE_WORDS = ("马拉松", "半程", "半马", "路跑", "越野跑")
# 模型可能给出更细的来源类型；统一收敛到后台的证据分类，避免把媒体/计划稿升级成一手来源。
KIND_ALIASES = {
    "organizer": "organizer",
    "official": "organizer",
    "official_notice": "organizer",
    "official_site": "organizer",
    "government": "government",
    "gov": "government",
    "association": "association",
    "sport_association": "association",
    "media": "media",
    "news": "media",
    "plan": "media",
    "annual_plan": "media",
    "post_race": "media",
}


def _kind(item: dict) -> str:
    return KIND_ALIASES.get(str(item.get("kind") or "").strip().lower(), "media")


def get_llm_client() -> LLMClient:
    """独立函数便于测试替换；生产环境返回真实 DeepSeek 客户端。"""

    return LLMClient()


def fetch_page_text(url: str) -> Page:
    html = fetch_public_document(url)
    title, text = parse_page(html, get_settings().research_page_chars)
    return Page(url=url, title=title, text=text)


def search_web(queries: list[str], limit: int = 6) -> tuple[list[SearchHit], list[str]]:
    """独立函数便于测试替换；生产环境走多引擎搜索。"""

    return _search_web(queries, limit)


def _norm(value: str) -> str:
    return re.sub(r"\s+", "", value or "")


def _event_key(name: str) -> str:
    """把赛事名压成可比较的键：去年份、去"赛"字、去括号与标点。"""

    text = _norm(name)
    text = re.sub(r"20\d{2}\s*年?", "", text)
    text = re.sub(r"[（()）·、\-—\s]", "", text)
    return text.replace("赛", "")


def _looks_relevant(hit: SearchHit, job: ResearchJob) -> bool:

    text = _norm(f"{hit.title}{hit.url}")
    if not any(word in text for word in RACE_WORDS):
        return False
    city = _norm((job.city or "").removesuffix("市"))
    if city and city in text:
        return True
    target = _norm(job.target)
    return bool(target) and target in text


def _now() -> datetime:
    return datetime.now(timezone.utc)


class ResearchService:
    def __init__(
        self,
        session: Session,
        llm: LLMClient | None = None,
        fetcher: Callable[[str], Page] | None = None,
    ) -> None:
        self.session = session
        self._llm = llm
        self._fetcher = fetcher

    # ---- 注入点 -------------------------------------------------------
    @property
    def llm(self) -> LLMClient:
        return self._llm or get_llm_client()

    @property
    def fetcher(self) -> Callable[[str], Page]:
        return self._fetcher or fetch_page_text

    # ---- 任务队列 -----------------------------------------------------
    def enqueue(
        self,
        *,
        kind: str = "lead",
        target: str,
        city: str | None = None,
        year: int | None = None,
        note: str | None = None,
        seed_url: str | None = None,
        candidate_id: uuid.UUID | None = None,
    ) -> ResearchJob:
        if kind not in ("lead", "url"):
            raise ValidationFailedError("任务类型只能是 lead 或 url")
        target = (target or "").strip()
        if not target:
            raise ValidationFailedError("请填写要研究的赛事名称或网址")
        if kind == "url" and not seed_url:
            raise ValidationFailedError("指定网址整理需要提供来源页面")
        if seed_url:
            # 允许一次给多个来源页面（空格/逗号/换行分隔）：竞赛规程和报名须知常常分两页
            parts = [part for part in re.split(r"[\s,，]+", seed_url.strip()) if part]
            if not parts:
                raise ValidationFailedError("指定网址整理需要提供来源页面")
            seed_url = "\n".join(public_research_url(part) for part in parts[:4])
        if candidate_id is not None and self.session.get(DiscoveryCandidate, candidate_id) is None:
            raise NotFoundError("候选赛事不存在")

        running = self.session.scalar(
            select(ResearchJob).where(
                ResearchJob.kind == kind,
                ResearchJob.target == target,
                ResearchJob.status.in_(("queued", "running")),
            ).order_by(ResearchJob.created_at.desc())
        )
        if running is not None:
            return running

        self._check_daily_job_limit()
        job = ResearchJob(
            kind=kind, target=target[:300], city=city, year=year, note=note,
            seed_url=seed_url, candidate_id=candidate_id,
        )
        self.session.add(job)
        self.session.commit()
        return job

    def _recent_usage(self) -> tuple[int, int]:
        since = _now() - timedelta(hours=24)
        jobs = int(self.session.scalar(
            select(func.count()).select_from(ResearchJob).where(ResearchJob.created_at >= since)
        ) or 0)
        tokens = int(self.session.scalar(
            select(func.coalesce(func.sum(ResearchJob.tokens), 0)).where(ResearchJob.created_at >= since)
        ) or 0)
        return jobs, tokens

    def _check_daily_job_limit(self) -> None:
        jobs, _ = self._recent_usage()
        limit = get_settings().research_daily_job_limit
        if jobs >= limit:
            raise ValidationFailedError(f"最近 24 小时已建立 {jobs} 个研究任务，达到上限 {limit}，请稍后再试")

    def list(self, status: str = "all", limit: int = 50) -> tuple[list[ResearchJob], int]:
        query = select(ResearchJob)
        if status != "all":
            query = query.where(ResearchJob.status == status)
        total = int(self.session.scalar(select(func.count()).select_from(query.subquery())) or 0)
        rows = self.session.scalars(
            query.order_by(ResearchJob.created_at.desc()).limit(limit)
        ).all()
        return list(rows), total

    def get(self, job_id: uuid.UUID) -> ResearchJob:
        job = self.session.get(ResearchJob, job_id)
        if job is None:
            raise NotFoundError("研究任务不存在")
        return job

    def retry(self, job_id: uuid.UUID) -> ResearchJob:
        job = self.get(job_id)
        if job.status in ("queued", "running"):
            raise ConflictError("任务还在队列里，无需重试")
        if job.attempts >= job.max_attempts:
            raise ConflictError("已达到最大重试次数，请检查来源或密钥后新建任务")
        job.status = "queued"
        job.error = None
        job.finished_at = None
        self.session.commit()
        return job

    def claim_next(self) -> ResearchJob | None:
        job = self.session.scalars(
            select(ResearchJob)
            .where(ResearchJob.status == "queued")
            .order_by(ResearchJob.created_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        ).first()
        if job is None:
            return None
        job.status = "running"
        job.attempts += 1
        job.started_at = _now()
        self.session.commit()
        return job

    def process_queued(self, limit: int | None = None) -> list[ResearchJob]:
        """按队列顺序处理任务；单次处理的条数由配置控制。"""

        budget = limit if limit is not None else get_settings().research_daily_job_limit
        done: list[ResearchJob] = []
        for _ in range(max(1, budget)):
            job = self.claim_next()
            if job is None:
                break
            done.append(self.run(job.id))
        return done

    # ---- 单任务执行 ---------------------------------------------------
    def run(self, job_id: uuid.UUID) -> ResearchJob:
        job = self.get(job_id)
        if job.status not in ("running", "queued"):
            raise ConflictError("该任务已经结束，请新建任务或重试")
        if job.status == "queued":
            job.status = "running"
            job.attempts += 1
            job.started_at = _now()
            self.session.commit()
        try:
            self._execute(job)
        except LLMNotConfigured as error:
            self._block(job, [str(error)])
        except (LLMCallError, ValidationFailedError) as error:
            self._fail(job, str(error))
        except Exception:  # noqa: BLE001 - 后台任务不能拖垮服务
            logger.exception("研究任务执行失败")
            self._fail(job, "研究任务异常，请查看后台日志")
        return job

    def _execute(self, job: ResearchJob) -> None:
        settings = get_settings()
        llm = self.llm
        if not llm.available():
            self._block(job, ["未配置 DEEPSEEK_API_KEY，AI 无法工作。请在 server/.env 填入密钥后重启后台。"])
            return
        _, used_tokens = self._recent_usage()
        if used_tokens >= settings.research_daily_token_budget:
            self._block(job, [
                f"最近 24 小时 AI 用量 {used_tokens} tokens 已达上限 {settings.research_daily_token_budget}，"
                "明天再继续，或调整 RESEARCH 预算后重启。"
            ])
            return

        pages, page_errors = self._collect_pages(job, llm)
        job.page_urls = [page.url for page in pages]
        if not pages:
            details = "；".join(page_errors[:4]) or "没有可读的来源页面"
            self._block(job, [f"来源页面都无法读取：{details}"])
            return

        result = llm.complete_json(
            SYSTEM_PROMPT,
            build_user_prompt(job.target, job.city, job.year, pages),
        )
        job.tokens += result.tokens
        job.model = result.model
        payload = result.data
        evidence = payload.get("evidence") or []
        quotes = payload.get("field_quotes") or {}
        event = payload.get("event") or {}
        gaps = [str(item)[:300] for item in (payload.get("gaps") or [])][:10]
        conflicts = [str(item)[:300] for item in (payload.get("conflicts") or [])][:10]

        problems, verified = self._verify(pages, event, quotes, evidence)
        verdict = str(payload.get("verdict") or "").lower()
        if verdict != "draft_ready":
            reasons = [str(item)[:300] for item in (payload.get("blocked_reasons") or [])][:6]
            self._block(job, reasons or ["AI 判断这份资料还不能作为可发布草稿"], gaps=gaps, conflicts=conflicts)
            return
        if problems:
            self._block(job, problems, gaps=gaps, conflicts=conflicts)
            return

        event["province"] = event.get("province") or "广东"
        event["source"] = "ai_research"
        evidence_items = [
            {
                "url": item.get("url"),
                "kind": _kind(item),
                "summary": self._evidence_summary(item),
            }
            for item in evidence
            if isinstance(item, dict)
        ]
        try:
            draft = ReviewDraft.model_validate({"event": event, "evidence": evidence_items})
        except ValidationError as error:
            messages = [
                f"{'.'.join(str(part) for part in item['loc'])}: {item['msg']}"
                for item in error.errors()[:5]
            ]
            self._block(job, ["草稿字段未通过校验：" + "；".join(messages)], gaps=gaps, conflicts=conflicts)
            return

        gaps = self._normalize_draft(draft, gaps)

        candidate, created = self._candidate_for(job, draft)
        if candidate is None:
            return  # _candidate_for 已经写入 blocked 原因

        duplicate = self._duplicate_note(draft, self.session, skip_id=candidate.id)
        if duplicate:
            if created:
                self.session.delete(candidate)  # 本轮新建的空候选直接丢弃
            self._block(job, [duplicate], gaps=gaps, conflicts=conflicts)
            return

        candidate.name = draft.event.name
        candidate.city = draft.event.city
        candidate.start_date = draft.event.start_date
        candidate.description = draft.event.description
        candidate.proposal = draft.event.model_dump(mode="json")
        candidate.evidence = evidence_items
        job.candidate_id = candidate.id
        job.result = {
            "prompt_version": PROMPT_VERSION,
            "verdict": "draft_ready",
            "candidate_id": str(candidate.id),
            "event_name": draft.event.name,
            "city": draft.event.city,
            "start_date": draft.event.start_date.isoformat() if draft.event.start_date else None,
            "categories": [item.name for item in draft.event.categories],
            "verified_fields": verified,
            "pages": [{"url": page.url, "title": page.title, "chars": len(page.text)} for page in pages],
            "gaps": gaps,
            "conflicts": conflicts,
            "review_note": str(payload.get("review_note") or "")[:300],
            "model": result.model,
            "tokens": result.tokens,
        }
        job.gaps = gaps
        job.error = None
        job.status = "succeeded"
        job.finished_at = _now()
        self.session.commit()

    # ---- 来源页面 -----------------------------------------------------
    def _collect_pages(self, job: ResearchJob, llm: LLMClient) -> tuple[list[Page], list[str]]:
        settings = get_settings()
        urls: list[str] = []
        errors: list[str] = []
        if job.seed_url:
            urls.extend(part for part in job.seed_url.split() if part)
        if job.candidate_id:
            candidate = self.session.get(DiscoveryCandidate, job.candidate_id)
            if candidate is not None:
                urls.append(candidate.url)
        if not urls and job.kind == "lead":
            urls.extend(self._search_urls(job, errors))
            if not urls:
                urls.extend(self._suggest_urls(job, llm, errors))

        pages: list[Page] = []
        seen: set[str] = set()
        for url in urls:
            if len(pages) >= settings.research_max_pages:
                break
            if url in seen:
                continue
            seen.add(url)
            try:
                page = self.fetcher(public_research_url(url))
            except ValidationFailedError as error:
                errors.append(f"{url}：{error}")
                continue
            except Exception as error:  # noqa: BLE001 - 单个来源失败不影响其他来源
                errors.append(f"{url}：{error.__class__.__name__}")
                continue
            if job.kind == "lead" and not self._relevant(page, job):
                errors.append(f"{url}：页面看不出是 {job.target}")
                continue
            pages.append(page)
        return pages, errors

    def _search_urls(self, job: ResearchJob, errors: list[str]) -> list[str]:
        """用搜索引擎找当届公告页面；找不到就如实记录，不编造地址。"""

        settings = get_settings()
        queries = [f"{job.target} 报名"]
        if job.city and job.year:
            queries.append(f"{job.city} {job.year} 马拉松 公告")
        try:
            hits, notes = search_web(queries, limit=settings.research_max_pages * 2)
        except Exception as error:  # noqa: BLE001 - 搜索失败等价于没有来源
            errors.append(f"自动搜索失败：{error.__class__.__name__}")
            return []
        errors.extend(f"搜索：{note}" for note in notes[:4])
        if not hits:
            errors.append("自动搜索没有返回可用页面，建议直接把官方公告网址填到「官方页面」")
            return []
        return [hit.url for hit in hits if _looks_relevant(hit, job)][: settings.research_max_pages]

    def _suggest_urls(self, job: ResearchJob, llm: LLMClient, errors: list[str]) -> list[str]:
        try:
            suggestion = llm.complete_json(
                SUGGEST_SYSTEM, build_suggest_prompt(job.target, job.city, job.year), max_tokens=600
            )
        except (LLMNotConfigured, LLMCallError) as error:
            errors.append(f"查找官方页面失败：{error}")
            return []
        job.tokens += suggestion.tokens
        urls = []
        for item in suggestion.data.get("urls") or []:
            url = str((item or {}).get("url") or "").strip()
            if url.startswith(("http://", "https://")) and len(url) <= 500:
                urls.append(url)
        return urls[:3]

    @staticmethod
    def _relevant(page: Page, job: ResearchJob) -> bool:
        text = _norm(page.text)
        title = _norm(page.title)
        if not text:
            return False
        if not any(word in text for word in RACE_WORDS):
            return False
        city = _norm((job.city or "").removesuffix("市"))
        year = str(job.year or "")
        if (not city or city in text) and (not year or year in text):
            return True
        # 标题里点名的赛事页面也算：正文常常只写简称或缩写年份。
        return bool(city) and city in title and any(word in title for word in RACE_WORDS)

    # ---- 引用核对 -----------------------------------------------------
    def _verify(
        self, pages: list[Page], event: dict, quotes: dict, evidence: list
    ) -> tuple[list[str], list[str]]:
        """返回 (问题列表, 已核实字段)；问题非空时不允许生成草稿。"""

        problems: list[str] = []
        verified: list[str] = []
        page_map = {page.url: page for page in pages}
        if not isinstance(quotes, dict):
            return ["模型没有给出字段引用"], verified

        for field in REQUIRED_QUOTE_FIELDS:
            entry = quotes.get(field)
            if not isinstance(entry, dict):
                problems.append(f"缺少「{field}」的原文引用")
                continue
            url = str(entry.get("url") or "")
            quote = str(entry.get("quote") or "")
            page = page_map.get(url)
            if page is None:
                problems.append(f"「{field}」的引用来自未抓取的页面 {url[:80]}")
                continue
            if len(_norm(quote)) < 8:
                problems.append(f"「{field}」的引用太短，无法核对")
                continue
            if _norm(quote) not in _norm(page.text):
                problems.append(f"「{field}」的引用在页面正文里找不到，疑似编造")
                continue
            verified.append(field)

        official_url = str(event.get("official_url") or "")
        if official_url not in page_map:
            problems.append("官网/公告地址不是本次抓取到的页面之一")
        if not event.get("name") or not event.get("start_date") or not event.get("categories"):
            problems.append("草稿缺少赛事名称、比赛日期或比赛项目")

        kinds = []
        for item in evidence:
            if not isinstance(item, dict):
                continue
            url = str(item.get("url") or "")
            if url not in page_map:
                problems.append(f"证据链接不是本次抓取到的页面：{url[:80]}")
                continue
            kind = _kind(item)
            kinds.append(kind)
            quote = str(item.get("quote") or "")
            if quote and _norm(quote) not in _norm(page_map[url].text):
                problems.append("证据里的原文引用在页面里找不到")
        if not any(kind in OFFICIAL_KINDS for kind in kinds):
            problems.append("缺少主办方、政府或协会的一手来源")

        try:
            start = date.fromisoformat(str(event.get("start_date")))
        except ValueError:
            start = None
            problems.append("比赛日期不是有效的 YYYY-MM-DD")
        if start is not None and start.year < 2000:
            problems.append("比赛日期明显不合理")
        return problems, verified

    @staticmethod
    def _duplicate_note(draft: ReviewDraft, session: Session, skip_id) -> str | None:
        """同城同日同名只应有一条线索：AI 换个网址再研究一次不该产生第二份草稿。"""

        event = draft.event
        if not event.start_date:
            return None
        key = _event_key(event.name)
        peers = session.scalars(
            select(DiscoveryCandidate).where(
                DiscoveryCandidate.city == event.city,
                DiscoveryCandidate.start_date == event.start_date,
            )
        ).all()
        for peer in peers:
            if peer.id == skip_id or peer.status == "rejected":
                continue
            other = _event_key(peer.name or "")
            if other and (other == key or other in key or key in other):
                return (
                    f"同城同日已经有一条线索「{peer.name}」（{peer.status}），"
                    "没有重复建立草稿；如需覆盖请先删除旧线索"
                )
        live = session.scalars(
            select(Event).where(
                Event.city == event.city,
                Event.start_date == event.start_date,
                Event.deleted_at.is_(None),
            )
        ).all()
        for row in live:
            other = _event_key(row.name or "")
            if other and (other == key or other in key or key in other):
                return (
                    f"赛事库已有「{row.name}」({event.start_date})，AI 结果不会自动覆盖已发布赛事；"
                    "请用变更流程或人工核对"
                )
        return None

    @staticmethod
    def _evidence_summary(item: dict) -> str:
        summary = str(item.get("summary") or "").strip()
        quote = _norm(str(item.get("quote") or ""))[:120]
        text = f"{summary}｜原文：{quote}" if quote else summary
        return text[:500] or "见来源页面"

    # ---- 写入候选 -----------------------------------------------------
    def _candidate_for(
        self, job: ResearchJob, draft: ReviewDraft
    ) -> tuple[DiscoveryCandidate | None, bool]:
        official_url = draft.event.official_url or ""
        candidate: DiscoveryCandidate | None = None
        created = False
        if job.candidate_id:
            candidate = self.session.get(DiscoveryCandidate, job.candidate_id)
        if candidate is None and job.seed_url:
            candidate = self.session.scalar(
                select(DiscoveryCandidate).where(DiscoveryCandidate.url == job.seed_url)
            )
        if candidate is None:
            candidate = self.session.scalar(
                select(DiscoveryCandidate).where(DiscoveryCandidate.url == official_url)
            )
        if candidate is not None and candidate.status != "pending":
            self._block(job, ["这条线索已经发布或已退回，AI 结果没有覆盖它；请新建线索或多加一个来源"])
            return None, False
        if candidate is None:
            candidate = DiscoveryCandidate(
                url=official_url,
                source_name=f"AI 研究 · {draft.event.city}",
                name=draft.event.name,
                city=draft.event.city,
                start_date=draft.event.start_date,
            )
            self.session.add(candidate)
            self.session.flush()
            created = True
        return candidate, created

    # ---- 收尾 ---------------------------------------------------------
    @staticmethod
    def _normalize_draft(draft: ReviewDraft, gaps: list[str]) -> list[str]:
        """按日期推导报名状态，并提示"整场规模"风险。

        模型容易把已经截止的报名写成 not_started，或者把整场规模直接填进每个
        项目的名额。这两件事都能用规则算出来，不必赌模型判断。
        """

        today = _now().date()

        def status_of(start, end) -> str | None:
            if end is not None and end.date() < today:
                return "closed"
            if start is not None and start.date() > today:
                return "not_started"
            if start is not None or end is not None:
                return "open"
            return None

        categories = draft.event.categories
        limits = [item.participant_limit for item in categories if item.participant_limit]
        shared_limit = len(categories) > 1 and len(limits) == len(categories) and len(set(limits)) == 1
        for category in categories:
            derived = status_of(category.registration_start, category.registration_end)
            if derived and category.registration_status != derived:
                category.registration_status = derived
        if shared_limit:
            total = limits[0]
            for category in categories:
                # 整场规模不能当项目名额：留空并让审核人补
                category.participant_limit = None
            gaps.append(
                f"来源里的规模 {total} 人是整场口径，无法拆分到各项目，"
                "项目名额已留空，请审核时按报名须知补填"
            )
        if not draft.event.venue:            gaps.append("起终点未公布，场馆与各项目起终点留空")
        return gaps[:12]

    def _block(
        self,
        job: ResearchJob,
        reasons: list[str],
        *,
        gaps: list[str] | None = None,
        conflicts: list[str] | None = None,
    ) -> None:
        job.status = "blocked"
        job.finished_at = _now()
        job.gaps = (gaps or []) + reasons
        job.result = {
            "prompt_version": PROMPT_VERSION,
            "verdict": "blocked",
            "blocked_reasons": reasons,
            "conflicts": conflicts or [],
            "pages": job.page_urls or [],
            "model": job.model,
        }
        job.error = None
        self.session.commit()

    def _fail(self, job: ResearchJob, message: str) -> None:
        job.error = message[:1000]
        job.finished_at = _now()
        if job.attempts < job.max_attempts:
            # 网络抖动、限流等可以重试；留在队列里等下一次 run。
            job.status = "queued"
        else:
            job.status = "failed"
        self.session.commit()
