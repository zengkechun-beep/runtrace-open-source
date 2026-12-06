"""v1 路由聚合。"""

from __future__ import annotations

from fastapi import APIRouter

from app.api.v1 import (
    admin_discovery,
    admin_events,
    admin_import,
    admin_research,
    categories,
    events,
    health,
    snapshot,
    sync,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(events.router)
api_router.include_router(categories.router)
api_router.include_router(sync.router)
api_router.include_router(snapshot.router)
api_router.include_router(admin_events.router)
api_router.include_router(admin_import.router)
api_router.include_router(admin_discovery.router)
api_router.include_router(admin_research.router)
