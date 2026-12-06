"""命令行研究工作者：处理排队中的 AI 研究任务。

用法（在 D:\\RunTrace\\server 下，使用 server\\.venv\\Scripts\\python.exe）：

    python tools/research_worker.py --once            # 处理队列（受每日上限限制）
    python tools/research_worker.py --loop --interval 300
    python tools/research_worker.py --job <uuid>      # 只跑一个任务
    python tools/research_worker.py --status          # 只看 AI 配置与用量
    python tools/research_worker.py --enqueue "2026 汕尾马拉松" --city 汕尾 --year 2026

没有配置 DEEPSEEK_API_KEY 时任务会以 blocked 结束并写明原因，不会写入任何草稿。
"""

from __future__ import annotations

import argparse
import json
import pathlib
import sys
import time
import uuid

SERVER_DIR = pathlib.Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from app.core.config import get_settings  # noqa: E402
from app.core.database import get_session_factory  # noqa: E402
from app.services.research_service import ResearchService  # noqa: E402


def _session():
    return get_session_factory()()


def _run_once(limit: int) -> list[dict]:
    with _session() as session:
        jobs = ResearchService(session).process_queued(limit)
        return [_summary(job) for job in jobs]


def _run_job(job_id: uuid.UUID) -> dict:
    with _session() as session:
        service = ResearchService(session)
        return _summary(service.run(job_id))


def _summary(job) -> dict:
    return {
        "id": str(job.id),
        "target": job.target,
        "status": job.status,
        "attempts": job.attempts,
        "candidate_id": str(job.candidate_id) if job.candidate_id else None,
        "event_name": (job.result or {}).get("event_name"),
        "gaps": job.gaps,
        "tokens": job.tokens,
        "error": job.error,
    }


def _status() -> dict:
    settings = get_settings()
    with _session() as session:
        jobs, tokens = ResearchService(session)._recent_usage()
    return {
        "llm_configured": settings.llm_configured,
        "model": settings.llm_model,
        "base_url": settings.llm_base_url,
        "jobs_24h": jobs,
        "tokens_24h": tokens,
        "daily_job_limit": settings.research_daily_job_limit,
        "daily_token_budget": settings.research_daily_token_budget,
    }


def _enqueue(args) -> dict:
    """建一条研究任务；默认立刻跑，和后台「开始研究」按钮行为一致。"""

    with _session() as session:
        service = ResearchService(session)
        job = service.enqueue(
            kind="url" if args.seed_url else "lead",
            target=args.enqueue,
            city=args.city,
            year=args.year,
            note=args.note,
            seed_url=args.seed_url,
        )
        if not args.no_run:
            job = service.run(job.id)
        return _summary(job)


def main() -> int:
    parser = argparse.ArgumentParser(description="RunTrace AI 研究任务工作者")
    parser.add_argument("--once", action="store_true", help="处理队列后退出")
    parser.add_argument("--loop", action="store_true", help="常驻循环处理")
    parser.add_argument("--interval", type=int, default=300, help="循环间隔秒数（默认 300）")
    parser.add_argument("--limit", type=int, default=3, help="单次最多处理几个任务（默认 3）")
    parser.add_argument("--job", type=str, help="只运行指定任务 id")
    parser.add_argument("--status", action="store_true", help="打印 AI 配置与最近用量")
    parser.add_argument("--enqueue", type=str, help="新建一条研究任务，例如 \"2026 汕尾马拉松\"")
    parser.add_argument("--city", type=str, default=None, help="配合 --enqueue：城市")
    parser.add_argument("--year", type=int, default=None, help="配合 --enqueue：年份")
    parser.add_argument("--note", type=str, default=None, help="配合 --enqueue：备注")
    parser.add_argument("--seed-url", type=str, default=None, help="配合 --enqueue：已知官方页面")
    parser.add_argument("--no-run", action="store_true", help="只入队，不立即执行")
    args = parser.parse_args()

    if args.status:
        print(json.dumps(_status(), ensure_ascii=False, indent=2))
        return 0
    if args.enqueue:
        print(json.dumps(_enqueue(args), ensure_ascii=False, indent=2))
        return 0
    if args.job:
        print(json.dumps(_run_job(uuid.UUID(args.job)), ensure_ascii=False, indent=2))
        return 0
    if not args.loop:
        results = _run_once(args.limit)
        print(json.dumps(results, ensure_ascii=False, indent=2))
        return 0
    while True:
        try:
            for item in _run_once(args.limit):
                print(json.dumps(item, ensure_ascii=False))
        except Exception as error:  # noqa: BLE001 - 常驻进程遇到异常继续等待
            print(f"研究任务处理失败：{error.__class__.__name__}: {error}", file=sys.stderr)
        sys.stdout.flush()
        time.sleep(max(30, args.interval))


if __name__ == "__main__":
    raise SystemExit(main())
