"""直接问一次模型：给定赛事名，它会猜哪些官网地址（调试研究流水线用）。"""

import json
import pathlib
import sys

SERVER_DIR = pathlib.Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from app.core.config import get_settings  # noqa: E402
from app.services.llm import LLMClient  # noqa: E402
from app.services.research_prompt import SUGGEST_SYSTEM, build_suggest_prompt  # noqa: E402


def main() -> None:
    target = sys.argv[1] if len(sys.argv) > 1 else "2026 汕尾马拉松"
    city = sys.argv[2] if len(sys.argv) > 2 else "汕尾"
    year = int(sys.argv[3]) if len(sys.argv) > 3 else 2026
    settings = get_settings()
    print(f"configured={settings.llm_configured} model={settings.llm_model}")
    client = LLMClient(settings)
    result = client.complete_json(SUGGEST_SYSTEM, build_suggest_prompt(target, city, year))
    print(f"tokens={result.tokens}")
    print(json.dumps(result.data, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
