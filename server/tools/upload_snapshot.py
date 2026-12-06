"""把导出好的快照上传到对象存储（阿里云 OSS 公共读桶）。

用法（在 server 目录下）：
    .\\.venv\\Scripts\\python.exe tools\\upload_snapshot.py
    .\\.venv\\Scripts\\python.exe tools\\upload_snapshot.py --no-dated
    .\\.venv\\Scripts\\python.exe tools\\upload_snapshot.py --dry-run

前置：server/.env 配好 OSS_ENDPOINT / OSS_BUCKET / OSS_ACCESS_KEY_ID /
OSS_ACCESS_KEY_SECRET（只需 oss:PutObject 权限），快照已由 export_snapshot.py
写进 server/exports。

产出的公共读地址形如：
    https://<bucket>.<endpoint>/<prefix>/snapshot-latest.json

注意：新建的 OSS 桶已禁止 V1 签名，这里用 OSS4-HMAC-SHA256（V4）。
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.config import get_settings

_CONTENT_TYPE = "application/json; charset=utf-8"
_EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()


def _hmac_sha256(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()


def _region_from_endpoint(endpoint: str) -> str:
    """oss-cn-shenzhen.aliyuncs.com -> cn-shenzhen。"""

    host = endpoint.strip()
    if host.startswith("oss-"):
        host = host[len("oss-") :]
    return host.split(".")[0]


def _sign_v4(
    *,
    access_key_id: str,
    access_key_secret: str,
    bucket: str,
    endpoint: str,
    key: str,
    timestamp: str,
    content_type: str = "",
) -> str:
    """返回 Authorization 头（OSS4-HMAC-SHA256）。

    要点（踩过的坑，改前先看）：
    - 非 x-oss-* 的 header 只有 content-type / content-md5 需要签，其余不签。
    - 不发 AdditionalHeaders 时，canonical request 的「signed headers」那一行必须是
      空字符串；写成实际签过的 header 列表会被 OSS 判 SignatureDoesNotMatch
      （服务端按请求重建时该行为空）。
    - 正文用 UNSIGNED-PAYLOAD（https 传输，无需二次校验）。
    """

    date = timestamp[:8]
    region = _region_from_endpoint(endpoint)
    scope = date + "/" + region + "/oss/aliyun_v4_request"
    # OSS V4 的 canonical URI 必须带 bucket：/<bucket>/<key>，漏掉 bucket 会一直
    # 报 SignatureDoesNotMatch（且服务端回显的 CanonicalRequest 里能直接看出来）。
    canonical_uri = "/" + bucket.strip().strip("/") + "/" + key.lstrip("/")
    if content_type:
        canonical_headers = (
            "content-type:" + content_type + "\n"
            "x-oss-content-sha256:UNSIGNED-PAYLOAD\n"
            "x-oss-date:" + timestamp + "\n"
        )
    else:
        canonical_headers = (
            "x-oss-content-sha256:UNSIGNED-PAYLOAD\n"
            "x-oss-date:" + timestamp + "\n"
        )
    canonical_request = "\n".join(
        [
            "PUT",
            canonical_uri,
            "",
            canonical_headers,
            "",
            "UNSIGNED-PAYLOAD",
        ]
    )
    string_to_sign = "\n".join(
        [
            "OSS4-HMAC-SHA256",
            timestamp,
            scope,
            hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
        ]
    )
    key_date = _hmac_sha256(("aliyun_v4" + access_key_secret).encode("utf-8"), date)
    key_region = _hmac_sha256(key_date, region)
    key_service = _hmac_sha256(key_region, "oss")
    key_signing = _hmac_sha256(key_service, "aliyun_v4_request")
    signature = hmac.new(
        key_signing, string_to_sign.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return (
        "OSS4-HMAC-SHA256 Credential=" + access_key_id + "/" + scope
        + ",Signature=" + signature
    )


def upload_object(*, key: str, data: bytes, dry_run: bool = False) -> str:
    settings = get_settings()
    if not settings.oss_configured:
        raise SystemExit(
            "未配置 OSS_ENDPOINT / OSS_BUCKET / OSS_ACCESS_KEY_ID / OSS_ACCESS_KEY_SECRET"
        )

    endpoint = settings.oss_endpoint.strip()
    bucket = settings.oss_bucket.strip()
    url = "https://" + bucket + "." + endpoint + "/" + key
    if dry_run:
        return url

    last_error: Exception | None = None
    for attempt in range(1, 4):
        timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        authorization = _sign_v4(
            access_key_id=settings.oss_access_key_id.strip(),
            access_key_secret=settings.oss_access_key_secret.strip(),
            bucket=bucket,
            endpoint=endpoint,
            key=key,
            timestamp=timestamp,
            content_type=_CONTENT_TYPE,
        )
        request = urllib.request.Request(
            url,
            data=data,
            method="PUT",
            headers={
                "x-oss-date": timestamp,
                "x-oss-content-sha256": "UNSIGNED-PAYLOAD",
                "Content-Type": _CONTENT_TYPE,
                "Authorization": authorization,
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                if response.status != 200:
                    raise RuntimeError("上传 " + key + " 失败：HTTP " + str(response.status))
            return url
        except urllib.error.HTTPError as error:
            body = error.read().decode("utf-8", errors="replace")[:1600]
            if error.code < 500 and error.code != 429:
                raise SystemExit(
                    "上传 " + key + " 失败：HTTP " + str(error.code) + "\n" + body
                ) from error
            last_error = RuntimeError("HTTP " + str(error.code) + " " + body)
        except (urllib.error.URLError, TimeoutError, RuntimeError) as error:
            last_error = error
        if attempt < 3:
            time.sleep(2 * attempt)

    raise SystemExit("上传 " + key + " 失败（已重试 3 次）：" + str(last_error))


def verify_public(url: str) -> None:
    """公共读地址必须真的能打开，否则手机端拉不到。"""

    request = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            if response.status != 200:
                raise SystemExit("公共读校验失败：HTTP " + str(response.status) + " " + url)
    except urllib.error.HTTPError as error:
        raise SystemExit(
            "公共读校验失败：HTTP " + str(error.code) + " " + url + "\n"
            "检查桶的「阻止公共访问」是否已关闭、读写权限是否为「公共读」。"
        ) from error
    except urllib.error.URLError as error:
        raise SystemExit("公共读校验失败：" + str(error.reason) + " " + url) from error


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="上传 RunTrace 快照到对象存储")
    parser.add_argument(
        "--dir", default=str(_SERVER_DIR / "exports"), help="快照目录（默认 server/exports）"
    )
    parser.add_argument("--no-dated", action="store_true", help="只传最新快照，不传带时间戳的副本")
    parser.add_argument("--dry-run", action="store_true", help="只打印将要上传的地址")
    parser.add_argument("--no-verify", action="store_true", help="跳过公共读校验")
    args = parser.parse_args(argv)

    settings = get_settings()
    if not settings.oss_configured:
        raise SystemExit("未配置 OSS_* 环境变量，见 .env 示例")

    out_dir = Path(args.dir)
    latest = out_dir / "snapshot-latest.json"
    manifest = out_dir / "manifest.json"
    for path in (latest, manifest):
        if not path.is_file():
            raise SystemExit("缺少 " + str(path) + "，先运行 tools\\export_snapshot.py")

    prefix = settings.oss_snapshot_prefix.strip().strip("/")
    uploads: list[tuple[str, Path]] = []
    if not args.no_dated:
        for dated in sorted(out_dir.glob("snapshot-2*.json")):
            uploads.append((prefix + "/" + dated.name, dated))
    uploads.append((prefix + "/snapshot-latest.json", latest))
    uploads.append((prefix + "/manifest.json", manifest))

    public_url = ""
    for key, path in uploads:
        data = path.read_bytes()
        url = upload_object(key=key, data=data, dry_run=args.dry_run)
        prefix_label = "[dry-run] " if args.dry_run else ""
        print(prefix_label + "已上传 " + key + "（" + str(len(data)) + " 字节）→ " + url)
        if key.endswith("snapshot-latest.json"):
            public_url = url

    if not args.dry_run and not args.no_verify:
        verify_public(public_url)
        print("公共读校验通过：" + public_url)

    print("App 已内置该地址（设置页留空即用）：" + public_url)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
