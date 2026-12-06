"""仅管理端可用的网上发现、待核实与发布接口。"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.security import require_admin_key
from app.schemas.discovery import (
    CandidateCreate, CandidateList, CandidateRead, PublishRequest, RejectRequest, ScanRequest, ScanResult,
    SourceEnabled, SourceRead, ReviewDraft, ReviewApproval,
    NearbyDraftRead, NearbyDraftWrite, NearbyReject,
)
from app.services.discovery_service import DiscoveryService

router = APIRouter(
    prefix="/admin/discovery", tags=["admin"], dependencies=[Depends(require_admin_key)]
)


@router.get("/coverage")
def guangdong_coverage(db: Session = Depends(get_db)) -> dict:
    return DiscoveryService(db).guangdong_coverage()


@router.get("/sources", response_model=list[SourceRead])
def list_sources(db: Session = Depends(get_db)) -> list[SourceRead]:
    return [SourceRead.model_validate(row) for row in DiscoveryService(db).sources()]


@router.post("/sources", response_model=SourceRead)
def register_source(payload: ScanRequest, db: Session = Depends(get_db)) -> SourceRead:
    return SourceRead.model_validate(
        DiscoveryService(db).register_source(payload.url, payload.source_name)
    )


@router.put("/sources/{source_id}/enabled", response_model=SourceRead)
def set_source_enabled(
    source_id: uuid.UUID, payload: SourceEnabled, db: Session = Depends(get_db)
) -> SourceRead:
    return SourceRead.model_validate(
        DiscoveryService(db).set_source_enabled(source_id, payload.enabled)
    )


@router.post("/scan-registered", response_model=ScanResult)
def scan_registered(db: Session = Depends(get_db)) -> ScanResult:
    service = DiscoveryService(db)
    found, added = service.scan_registered()
    rows, total = service.list()
    return ScanResult(found=found, added=added, candidates=CandidateList(
        items=[CandidateRead.model_validate(row) for row in rows], total=total,
    ))


@router.get("/candidates", response_model=CandidateList)
def list_candidates(
    status: str = Query(default="pending", pattern="^(pending|rejected|published|all)$"),
    db: Session = Depends(get_db),
) -> CandidateList:
    rows, total = DiscoveryService(db).list(status)
    return CandidateList(items=[CandidateRead.model_validate(row) for row in rows], total=total)


@router.post("/candidates", response_model=CandidateRead)
def add_researched_candidate(
    payload: CandidateCreate, db: Session = Depends(get_db)
) -> CandidateRead:
    return CandidateRead.model_validate(DiscoveryService(db).add_researched_candidate(payload))


@router.post("/scan", response_model=ScanResult)
def scan_source(payload: ScanRequest, db: Session = Depends(get_db)) -> ScanResult:
    service = DiscoveryService(db)
    found, added = service.scan(payload.url, payload.source_name)
    rows, total = service.list()
    return ScanResult(
        found=found, added=added,
        candidates=CandidateList(items=[CandidateRead.model_validate(row) for row in rows], total=total),
    )


@router.post("/candidates/{candidate_id}/reject", response_model=CandidateRead)
def reject_candidate(
    candidate_id: uuid.UUID, payload: RejectRequest, db: Session = Depends(get_db)
) -> CandidateRead:
    return CandidateRead.model_validate(DiscoveryService(db).reject(candidate_id, payload.note))


@router.put("/candidates/{candidate_id}/review-draft", response_model=CandidateRead)
def prepare_review(
    candidate_id: uuid.UUID, payload: ReviewDraft, db: Session = Depends(get_db)
) -> CandidateRead:
    return CandidateRead.model_validate(DiscoveryService(db).prepare_review(candidate_id, payload))


@router.post("/candidates/{candidate_id}/publish-reviewed", response_model=CandidateRead)
def publish_reviewed(
    candidate_id: uuid.UUID, payload: ReviewApproval, db: Session = Depends(get_db)
) -> CandidateRead:
    return CandidateRead.model_validate(
        DiscoveryService(db).publish_reviewed(candidate_id, payload.confirmed)
    )


@router.get("/nearby-drafts", response_model=list[NearbyDraftRead])
def list_nearby_drafts(db: Session = Depends(get_db)) -> list[dict]:
    return DiscoveryService(db).nearby_drafts()


@router.put("/events/{event_id}/nearby-draft", response_model=NearbyDraftRead)
def prepare_nearby_draft(
    event_id: uuid.UUID, payload: NearbyDraftWrite, db: Session = Depends(get_db)
) -> dict:
    return DiscoveryService(db).prepare_nearby(event_id, payload)


@router.post("/nearby-drafts/{draft_id}/publish", response_model=NearbyDraftRead)
def publish_nearby_draft(
    draft_id: uuid.UUID, payload: ReviewApproval, db: Session = Depends(get_db)
) -> dict:
    if not payload.confirmed:
        from app.core.errors import ValidationFailedError
        raise ValidationFailedError("请先确认已审查周边地点和来源")
    return DiscoveryService(db).review_nearby(draft_id, confirmed=True)


@router.post("/nearby-drafts/{draft_id}/reject", response_model=NearbyDraftRead)
def reject_nearby_draft(
    draft_id: uuid.UUID, payload: NearbyReject, db: Session = Depends(get_db)
) -> dict:
    return DiscoveryService(db).review_nearby(draft_id, confirmed=False, note=payload.note)


@router.post("/candidates/{candidate_id}/publish", response_model=CandidateRead)
def publish_candidate(
    candidate_id: uuid.UUID, payload: PublishRequest, db: Session = Depends(get_db)
) -> CandidateRead:
    return CandidateRead.model_validate(DiscoveryService(db).publish(candidate_id, payload))
