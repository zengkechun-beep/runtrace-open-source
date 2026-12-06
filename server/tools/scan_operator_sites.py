"""扫描第一赛道（新中体育）旗下赛事官网站点，找出 2026 广东赛事。

用途：用户提出的"去赛事承办公司找"思路——sport-china.cn / gusto.cn 是
广东新中体育集团运营的赛事站群，每个赛事一个子域名，站点上挂着竞赛规程和
报名须知，属于可追溯的承办方一手来源。

用法：
    python tools/scan_operator_sites.py            # 只看广东相关站点
    python tools/scan_operator_sites.py --all      # 看全部站点
"""

from __future__ import annotations

import argparse
import concurrent.futures
import dataclasses
import re

import httpx

UA = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    )
}

# 广东地市拼音 / 常见赛事缩写，用来从 69 个站点里挑出广东的
GUANGDONG_HINTS = (
    "guangzhou", "shenzhen", "zhuhai", "shantou", "foshan", "shaoguan", "zhanjiang",
    "zhaoqing", "jiangmen", "maoming", "huizhou", "meizhou", "shanwei", "heyuan",
    "yangjiang", "qingyuan", "dongguan", "zhongshan", "chaozhou", "jieyang", "yunfu",
    "gaoming", "humen", "hakka", "guangming", "longgang", "longmen", "lianzhou",
    "lechang", "yingde", "raoping", "gba", "ccxq", "nsmls", "ln", "gd",
)

TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.S)
DATE_RE = re.compile(r"(20\d\d)[-年./](\d{1,2})[-月./](\d{1,2})")
RACE_RE = re.compile(r"(20\d\d[^<>\"]{0,24}?(?:马拉松|半程|欢乐跑|越野|徒步))")


@dataclasses.dataclass
class SiteProbe:
    host: str
    status: int = 0
    title: str = ""
    length: int = 0
    races: tuple[str, ...] = ()
    dates: tuple[str, ...] = ()
    error: str = ""

    @property
    def is_guangdong(self) -> bool:
        label = self.host.split(".")[0]
        return any(hint in label for hint in GUANGDONG_HINTS)

    def line(self) -> str:
        if self.error:
            return f"{self.host:<34} ERR {self.error}"
        head = f"{self.host:<34} {self.status} {self.length:>7}  {self.title[:26]}"
        if self.races:
            head += "  | " + " / ".join(self.races[:3])
        if self.dates:
            head += "  @" + ",".join(self.dates[:2])
        return head


def collect_hosts(client: httpx.Client) -> list[str]:
    html = client.get("https://www.sport-china.cn/sites").text
    hosts = set()
    for host in re.findall(r"https?://([a-z0-9\-\.]+\.(?:sport-china\.cn|gusto\.cn))", html):
        if host.startswith(("img.", "app.", "upcert.", "www.")):
            continue
        hosts.add(host)
    return sorted(hosts)


def probe(client: httpx.Client, host: str) -> SiteProbe:
    probe_result = SiteProbe(host=host)
    try:
        response = client.get(f"https://{host}/", follow_redirects=True)
        probe_result.status = response.status_code
        probe_result.length = len(response.text)
        title = TITLE_RE.search(response.text)
        probe_result.title = re.sub(r"\s+", " ", title.group(1)).strip() if title else ""
        races = {re.sub(r"\s+", "", item) for item in RACE_RE.findall(response.text)}
        probe_result.races = tuple(sorted(races)[:4])
        dates = {f"{y}-{m.zfill(2)}-{d.zfill(2)}" for y, m, d in DATE_RE.findall(response.text)}
        probe_result.dates = tuple(sorted(dates)[:3])
    except Exception as error:  # noqa: BLE001
        probe_result.error = f"{type(error).__name__}: {error}"[:80]
    return probe_result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--all", action="store_true", help="包含非广东站点")
    args = parser.parse_args()

    with httpx.Client(headers=UA, timeout=25, follow_redirects=True) as client:
        hosts = collect_hosts(client)
        print(f"共发现 {len(hosts)} 个赛事站点")
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda host: probe(client, host), hosts))
    for result in sorted(results, key=lambda item: item.host):
        if args.all or result.is_guangdong:
            print(result.line())
    print()
    print("广东相关:", sum(1 for r in results if r.is_guangdong), "/", len(results))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
