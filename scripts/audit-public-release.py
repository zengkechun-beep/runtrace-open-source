"""Read-only credential screening. Reports locations, never matching secret values.

This is a heuristic release check, not proof that a repository has no secrets.
Run from the repo root: python scripts/audit-public-release.py --history
"""
import argparse
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RULES = {
    'private-key': re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'),
    'github-token': re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b'),
    'aliyun-access-key': re.compile(r'\bLTAI[A-Za-z0-9]{12,}\b'),
    'openai-style-key': re.compile(r'\bsk-[A-Za-z0-9_-]{24,}\b'),
    'credential-in-url': re.compile(r'(?:https?|postgres(?:ql)?(?:\+psycopg)?|mysql|redis)://[^\s/@:]+:(?!(?:runtrace|postgres|password|pass|test|secret|example|change-me)@)[^\s/@\"\'<>]{3,}@', re.I),
    'literal-signing-password': re.compile(r'-(?:storepass|keypass)\s+[\"\']?[A-Za-z0-9!@#%&*_.-]{6,}'),
    'literal-json-password': re.compile(r'"(?:storepassword|certpassword)"\s*:\s*"(?!<|\$)[^"\s]{6,}"'),
}
SENSITIVE_NAME = re.compile(r'(?:secret|password|passwd|token|api_key|access_key)', re.I)
FORBIDDEN_FILE = re.compile(r'(?:^|/)(?:\.env(?:\.[^/]+)?|[^/]+\.(?:jks|keystore|p12|pem|key))$', re.I)


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def local_secrets():
    result = set()
    # Compare without displaying credentials from local, ignored configuration.
    for path in [ROOT / '.env', ROOT / 'server/.env']:
        if not path.exists():
            continue
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            name, sep, value = line.partition('=')
            value = value.strip().strip('\"\'')
            if sep and SENSITIVE_NAME.search(name) and len(value) >= 12 and not value.startswith(('change-', '<')):
                result.add(value)
    return result


def scan(data, path, secrets, scope, oid=None):
    findings = []
    if FORBIDDEN_FILE.search(path) and not path.endswith(('.env.example', '.env.sample')):
        findings.append({'scope': scope, 'path': path, 'line': 0, 'rule': 'private-file', 'blob': oid})
    if len(data) > 5_000_000 or b'\0' in data:
        return findings
    source = data.decode('utf-8', errors='replace')
    for line_no, line in enumerate(source.splitlines(), 1):
        for rule, pattern in RULES.items():
            if pattern.search(line):
                findings.append({'scope': scope, 'path': path, 'line': line_no, 'rule': rule, 'blob': oid})
        if any(value in line for value in secrets):
            findings.append({'scope': scope, 'path': path, 'line': line_no, 'rule': 'local-secret-match', 'blob': oid})
    return findings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--history', action='store_true', help='Scan objects reachable from all local refs')
    parser.add_argument('--report', default='.logs/open-source-audit.json')
    args = parser.parse_args()
    findings, secrets = [], local_secrets()
    files = set(git('ls-files', '-co', '--exclude-standard', '-z').decode().split('\0')) - {''}
    for name in sorted(files):
        path = ROOT / name
        if path.is_file():
            findings.extend(scan(path.read_bytes(), name, secrets, 'working-tree'))
    blobs = 0
    if args.history:
        objects = git('rev-list', '--objects', '--all').decode().splitlines()
        process = subprocess.Popen(['git', 'cat-file', '--batch'], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        try:
            for item in objects:
                oid, _, name = item.partition(' ')
                process.stdin.write((oid + '\n').encode())
                process.stdin.flush()
                header = process.stdout.readline().decode().strip().split()
                if len(header) != 3:
                    continue
                data = process.stdout.read(int(header[2]))
                process.stdout.read(1)
                if header[1] == 'blob':
                    blobs += 1
                    findings.extend(scan(data, name or '(unknown path)', secrets, 'history', oid))
                elif header[1] == 'commit':
                    findings.extend(scan(data, '(commit message)', secrets, 'history', oid))
        finally:
            process.stdin.close()
            process.wait()
    report = {'working_files': len(files), 'history_blobs': blobs, 'findings': findings}
    output = ROOT / args.report
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(1 if findings else 0)


if __name__ == '__main__':
    main()
