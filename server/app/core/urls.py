"""公开网页地址的语法校验（不发网络请求）。

赛事线索与来源证据里大量是地市政府站、地市媒体，仍以 http 甚至非标准端口发布；
如果只接受 https，真实赛事就进不了库，审核人只能伪造链接或丢掉一手证据。
因此这里的原则是：只要是"可公开访问的网页地址"就收，真正的抓取仍单独限制为
https:443（见 app/services/discovery_fetch.py）。
"""

from __future__ import annotations

import ipaddress
from urllib.parse import urldefrag, urlsplit

from app.core.errors import ValidationFailedError


def public_web_url(value: str) -> str:
    """校验并返回公开网页地址：http/https、公网主机、无账号密码。"""

    url = urldefrag((value or "").strip())[0]
    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValidationFailedError("地址必须是公开网页（http 或 https）")
    if parsed.username or parsed.password:
        raise ValidationFailedError("地址不能包含账号或密码")
    host = parsed.hostname
    if host == "localhost" or host.endswith(".local"):
        raise ValidationFailedError("地址不能指向本机或内网")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return url  # 普通域名：录入时不发起 DNS 查询
    if not address.is_global:
        raise ValidationFailedError("地址不能指向本机或内网")
    return url
