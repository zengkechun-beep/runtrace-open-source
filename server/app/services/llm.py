"""DeepSeek（OpenAI 兼容）对话接口的最小封装：只负责发请求、取 JSON、记账。

密钥来自环境变量 DEEPSEEK_API_KEY；未配置时 available() 为 False，
研究任务会以 blocked 结束而不是静默失败。
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass, field

import httpx

from app.core.config import Settings, get_settings

_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.S)


class LLMNotConfigured(RuntimeError):
    """没有配置 AI 密钥。"""


class LLMCallError(RuntimeError):
    """模型调用失败（网络、限流、返回内容不可解析）。"""


@dataclass
class LLMResult:
    data: dict
    tokens: int = 0
    model: str = ""
    # 原始返回内容，便于排错（仅在日志/任务记录里截断保存）
    raw: str = field(default="", repr=False)


class LLMClient:
    """同步客户端；研究任务本身运行在后台线程或 CLI 里，不占用请求线程池。"""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()

    def available(self) -> bool:
        return self.settings.llm_configured

    def complete_json(self, system: str, user: str, *, max_tokens: int | None = None) -> LLMResult:
        if not self.available():
            raise LLMNotConfigured(
                "未配置 DEEPSEEK_API_KEY，无法调用 AI。请在 server/.env 里填入密钥后重启后台。"
            )
        settings = self.settings
        url = settings.llm_base_url.rstrip("/") + "/chat/completions"
        payload = {
            "model": settings.llm_model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "temperature": 0.1,
            "max_tokens": max_tokens or settings.llm_max_tokens,
            "response_format": {"type": "json_object"},
            "stream": False,
        }
        headers = {
            "Authorization": f"Bearer {settings.llm_api_key.strip()}",
            "Content-Type": "application/json",
        }
        last_error = ""
        for attempt in range(settings.llm_max_attempts):
            if attempt:
                time.sleep(2 * attempt)
            try:
                with httpx.Client(timeout=settings.llm_timeout_seconds, trust_env=False) as client:
                    response = client.post(url, json=payload, headers=headers)
            except httpx.HTTPError as error:
                last_error = f"无法连接模型服务：{error.__class__.__name__}"
                continue
            if response.status_code in (429, 500, 502, 503, 504):
                last_error = f"模型服务暂时不可用（HTTP {response.status_code}）"
                continue
            if response.status_code in (401, 403):
                raise LLMCallError("AI 密钥无效或没有权限，请检查 DEEPSEEK_API_KEY")
            if response.status_code >= 400:
                raise LLMCallError(f"模型返回 HTTP {response.status_code}：{response.text[:200]}")
            return self._parse(response)

        raise LLMCallError(last_error or "模型调用失败")

    def _parse(self, response: httpx.Response) -> LLMResult:
        try:
            body = response.json()
        except ValueError as error:
            raise LLMCallError("模型返回的不是 JSON") from error
        choices = body.get("choices") or []
        if not choices:
            raise LLMCallError("模型没有返回任何内容")
        content = (choices[0].get("message") or {}).get("content") or ""
        content = _FENCE.sub("", content.strip())
        try:
            data = json.loads(content)
        except ValueError as error:
            raise LLMCallError("模型返回的内容不是有效 JSON，未写入任何草稿") from error
        if not isinstance(data, dict):
            raise LLMCallError("模型返回的 JSON 结构不符合要求")
        usage = body.get("usage") or {}
        return LLMResult(
            data=data,
            tokens=int(usage.get("total_tokens") or 0),
            model=str(body.get("model") or self.settings.llm_model),
            raw=content[:4000],
        )
