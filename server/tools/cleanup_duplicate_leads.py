"""清理与完整草稿重复、且没有日期/没有草稿的旧线索行。"""

import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402


def norm(value: str | None) -> str:
    text_value = unicodedata.normalize("NFKC", value or "")
    return "".join(ch for ch in text_value if ch.isalnum() or "\u4e00" <= ch <= "\u9fff").lower()


def main() -> None:
    engine = get_engine()
    with engine.begin() as connection:
        rows = connection.execute(
            text(
                "select id, name, city, proposal, start_date, status from discovery_candidates"
                " where status = 'pending'"
            )
        ).mappings().all()
        drafts = [row for row in rows if row["proposal"]]
        leads = [row for row in rows if not row["proposal"]]
        removed = 0
        for lead in leads:
            for draft in drafts:
                if norm(lead["name"]) and norm(lead["name"]) in norm(draft["name"]):
                    print(f"删除重复线索：{lead['name']}（已有草稿 {draft['name']}）")
                    connection.execute(
                        text("delete from discovery_candidates where id = :id"), {"id": lead["id"]}
                    )
                    removed += 1
                    break
        print(f"共删除 {removed} 条")


if __name__ == "__main__":
    main()
