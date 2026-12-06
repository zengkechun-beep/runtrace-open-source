"""Export a fresh source snapshot without copying private Git history.

Output is a new ignored directory under .logs; existing directories are never overwritten.
"""
import datetime
import importlib.util
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main():
    spec = importlib.util.spec_from_file_location('release_audit', ROOT / 'scripts/audit-public-release.py')
    audit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(audit)
    names = set(subprocess.check_output(
        ['git', 'ls-files', '-co', '--exclude-standard', '-z'], cwd=ROOT
    ).decode().split('\0')) - {''}
    files, findings = [], []
    secrets = audit.local_secrets()
    for name in sorted(names):
        path = ROOT / name
        if path.is_symlink() or not path.resolve().is_relative_to(ROOT):
            raise RuntimeError('Refusing linked path: ' + name)
        if not path.is_file():
            continue
        findings.extend(audit.scan(path.read_bytes(), name, secrets, 'export'))
        files.append(name)
    if findings:
        for hit in findings:
            print(f"BLOCKED {hit['path']}:{hit['line']} {hit['rule']}")
        raise SystemExit('Source export blocked; review findings first.')
    stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    destination = ROOT / '.logs' / ('public-source-' + stamp)
    destination.mkdir(parents=True, exist_ok=False)
    for name in files:
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, target)
    print(f'Exported {len(files)} files to {destination}')
    print('No Git history copied. Review this directory before publishing.')


if __name__ == '__main__':
    main()
