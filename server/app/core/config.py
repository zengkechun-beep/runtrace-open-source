"""应用配置：全部通过环境变量（或 .env 文件）读取，不在代码里写死凭据。"""

from __future__ import annotations

from functools import lru_cache

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """服务端运行配置。"""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "跑迹 RunTrace 赛事服务"
    app_version: str = "1.0.0"
    app_env: str = Field(default="development", validation_alias="APP_ENV")
    api_v1_prefix: str = "/api/v1"

    database_url: str = Field(
        default="postgresql+psycopg://runtrace:runtrace@127.0.0.1:55432/runtrace",
        validation_alias="DATABASE_URL",
    )
    test_database_url: str = Field(
        default="postgresql+psycopg://runtrace:runtrace@127.0.0.1:55432/runtrace_test",
        validation_alias="TEST_DATABASE_URL",
    )

    admin_api_key: str = Field(default="change-me", validation_alias="ADMIN_API_KEY")
    admin_api_key_header: str = "X-Admin-Key"

    sync_max_page_size: int = Field(default=200, ge=1, le=1000)
    default_page_size: int = Field(default=20, ge=1, le=200)

    # 管理后台构建产物目录；留空则使用 <repo>/admin/dist
    admin_dist_path: str = Field(default="", validation_alias="ADMIN_DIST_PATH")

    # 第十八阶段发布准备：生产环境用 CORS_ALLOW_ORIGINS 收敛来源（逗号分隔）。
    # 默认 "*" 只用于本地调试与 App 直连（App 端请求不受浏览器同源策略限制）。
    cors_allow_origins: str = Field(default="*", validation_alias="CORS_ALLOW_ORIGINS")

    # Excel 导入的安全边界
    import_max_file_bytes: int = Field(default=2 * 1024 * 1024, ge=1024)
    import_max_rows: int = Field(default=500, ge=1)
    import_token_ttl_seconds: int = Field(default=900, ge=30)

    # 已登记的公开页面后台定时扫描；不自动发布到 App。
    discovery_scan_interval_seconds: int = Field(default=21600, ge=60)

    # AI 研究流水线：DeepSeek（OpenAI 兼容接口）。密钥只从环境变量读取，不进代码库。
    llm_api_key: str = Field(
        default="", validation_alias=AliasChoices("DEEPSEEK_API_KEY", "LLM_API_KEY")
    )
    llm_base_url: str = Field(default="https://api.deepseek.com", validation_alias="LLM_BASE_URL")
    llm_model: str = Field(default="deepseek-chat", validation_alias="LLM_MODEL")
    llm_timeout_seconds: int = Field(default=120, ge=10, le=600)
    llm_max_attempts: int = Field(default=2, ge=1, le=5)
    llm_max_tokens: int = Field(default=2600, ge=200, le=8192)

    # 研究任务的安全边界：单次读取页数、送入模型的正文长度、每日任务与用量上限。
    research_max_pages: int = Field(default=4, ge=1, le=8)
    research_page_chars: int = Field(default=6000, ge=1000, le=30000)
    research_daily_job_limit: int = Field(default=12, ge=1, le=200)
    research_daily_token_budget: int = Field(default=300_000, ge=10_000)
    research_run_on_startup: bool = Field(default=True, validation_alias="RESEARCH_RUN_ON_STARTUP")

    # 离线快照发布到对象存储（阿里云 OSS）：只需要写入权限，读走公共读地址。
    oss_endpoint: str = Field(default="", validation_alias="OSS_ENDPOINT")
    oss_bucket: str = Field(default="", validation_alias="OSS_BUCKET")
    oss_access_key_id: str = Field(default="", validation_alias="OSS_ACCESS_KEY_ID")
    oss_access_key_secret: str = Field(default="", validation_alias="OSS_ACCESS_KEY_SECRET")
    oss_snapshot_prefix: str = Field(default="runtrace", validation_alias="OSS_SNAPSHOT_PREFIX")

    @property
    def llm_configured(self) -> bool:
        return bool(self.llm_api_key.strip())

    @property
    def oss_configured(self) -> bool:
        return bool(
            self.oss_endpoint.strip()
            and self.oss_bucket.strip()
            and self.oss_access_key_id.strip()
            and self.oss_access_key_secret.strip()
        )

    @property
    def snapshot_public_url(self) -> str:
        """手机端拉取的公共读地址（未配置时为空字符串）。"""

        if not self.oss_configured:
            return ""
        prefix = self.oss_snapshot_prefix.strip().strip("/")
        return (
            f"https://{self.oss_bucket.strip()}.{self.oss_endpoint.strip()}"
            f"/{prefix}/snapshot-latest.json"
        )

    @property
    def is_test(self) -> bool:
        return self.app_env == "test"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """返回进程级单例配置。"""

    return Settings()
