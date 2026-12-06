import pathlib

env = pathlib.Path(r"D:\RunTrace\server\.env")
existing = {}
for line in env.read_text(encoding="utf-8").splitlines():
    line = line.strip()
    if not line or line.startswith("#") or "=" not in line:
        continue
    key, value = line.split("=", 1)
    existing[key.strip()] = value.strip()

# 上一版 .env 的注释行和 APP_ENV 粘在一行，导致 APP_ENV 被当成注释吃掉；这里整体重写成干净版本
values = {
    "APP_ENV": existing.get("APP_ENV", "development"),
    "DATABASE_URL": existing.get(
        "DATABASE_URL", "postgresql+psycopg://runtrace@127.0.0.1:55432/runtrace"
    ),
    "TEST_DATABASE_URL": existing.get(
        "TEST_DATABASE_URL", "postgresql+psycopg://runtrace@127.0.0.1:55432/runtrace_test"
    ),
    "ADMIN_API_KEY": existing.get("ADMIN_API_KEY", "dev-local-admin-key"),
    "SYNC_MAX_PAGE_SIZE": existing.get("SYNC_MAX_PAGE_SIZE", "200"),
    "DEFAULT_PAGE_SIZE": existing.get("DEFAULT_PAGE_SIZE", "20"),
    "DEEPSEEK_API_KEY": existing.get("DEEPSEEK_API_KEY", ""),
    "LLM_BASE_URL": existing.get("LLM_BASE_URL", "https://api.deepseek.com"),
    "LLM_MODEL": existing.get("LLM_MODEL", "deepseek-chat"),
}

lines = ["# 本地开发配置。不要提交（已在 .gitignore 中）。"]
lines += [f"{key}={value}" for key, value in values.items() if value]
env.write_text("\n".join(lines) + "\n", encoding="utf-8")

print("APP_ENV =", values["APP_ENV"])
print("keys:", ", ".join(key for key, value in values.items() if value))
print("deepseek key length:", len(values["DEEPSEEK_API_KEY"]))
