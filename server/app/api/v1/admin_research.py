"""仅管理端可用的 AI 研究任务接口。

任务只生成待审草稿；发布仍走 /admin/discovery/candidates/{id}/publish-reviewed。
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.config import get_settings
from app.core.security import require_admin_key
from app.models.research import ResearchJob
from app.schemas.research import (
    ResearchJobCreate,
    ResearchJobList,
    ResearchJobRead,
    ResearchStatus,
)
from app.services.research_prompt import PROMPT_VERSION
from app.services.research_service import ResearchService

router = APIRouter(
    prefix="/admin/research", tags=["admin"], dependencies=[Depends(require_admin_key)]
)


@router.get("/status", response_model=ResearchStatus)
def research_status(db: Session = Depends(get_db)) -> ResearchStatus:
    settings = get_settings()
    service = ResearchService(db)
    jobs, tokens = service._recent_usage()
    queued = int(db.scalar(
        select(func.count()).select_from(ResearchJob).where(ResearchJob.status == "queued")
    ) or 0)
    return ResearchStatus(
        llm_configured=settings.llm_configured,
        model=settings.llm_model,
        base_url=settings.llm_base_url,
        prompt_version=PROMPT_VERSION,
        jobs_24h=jobs,
        tokens_24h=tokens,
        daily_job_limit=settings.research_daily_job_limit,
        daily_token_budget=settings.research_daily_token_budget,
        queued=queued,
    )


@router.get("/jobs", response_model=ResearchJobList)
def list_jobs(
    status: str = Query(default="all", pattern="^(all|queued|running|succeeded|blocked|failed)$"),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
) -> ResearchJobList:
    rows, total = ResearchService(db).list(status, limit)
    return ResearchJobList(items=[ResearchJobRead.model_validate(row) for row in rows], total=total)


@router.post("/jobs", response_model=ResearchJobRead)
def create_job(payload: ResearchJobCreate, db: Session = Depends(get_db)) -> ResearchJobRead:
    service = ResearchService(db)
    job = service.enqueue(
        kind=payload.kind,
        target=payload.target,
        city=payload.city,
        year=payload.year,
        note=payload.note,
        seed_url=payload.seed_url,
        candidate_id=payload.candidate_id,
    )
    if payload.run_now and job.status == "queued":
        job = service.run(job.id)
    return ResearchJobRead.model_validate(job)


@router.get("/jobs/{job_id}", response_model=ResearchJobRead)
def get_job(job_id: uuid.UUID, db: Session = Depends(get_db)) -> ResearchJobRead:
    return ResearchJobRead.model_validate(ResearchService(db).get(job_id))


@router.post("/jobs/{job_id}/run", response_model=ResearchJobRead)
def run_job(job_id: uuid.UUID, db: Session = Depends(get_db)) -> ResearchJobRead:
    return ResearchJobRead.model_validate(ResearchService(db).run(job_id))


@router.post("/jobs/{job_id}/retry", response_model=ResearchJobRead)
def retry_job(job_id: uuid.UUID, db: Session = Depends(get_db)) -> ResearchJobRead:
    return ResearchJobRead.model_validate(ResearchService(db).retry(job_id))


@router.post("/run-queued", response_model=ResearchJobList)
def run_queued(
    limit: int = Query(default=1, ge=1, le=10), db: Session = Depends(get_db)
) -> ResearchJobList:
    jobs = ResearchService(db).process_queued(limit)
    return ResearchJobList(items=[ResearchJobRead.model_validate(job) for job in jobs], total=len(jobs))
