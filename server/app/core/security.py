"""写接口的管理密钥校验（读取接口不校验）。"""

from __future__ import annotations

import secrets

from fastapi import Header

from app.core.config import get_settings
from app.core.errors import UnauthorizedError


def require_admin_key(
    x_admin_key: str | None = Header(default=None, alias="X-Admin-Key"),
) -> None:
    """校验请求头中的管理密钥；未配置密钥时一律拒绝写操作。"""

    settings = get_settings()
    expected = (settings.admin_api_key or "").strip()
    provided = (x_admin_key or "").strip()

    if not expected or expected == "change-me-please":
        raise UnauthorizedError("服务端未配置管理密钥（ADMIN_API_KEY），已拒绝写入")

    if not provided or not secrets.compare_digest(provided, expected):
        raise UnauthorizedError("管理密钥缺失或不正确，已拒绝写入")
