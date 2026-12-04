"""Checks the deployed apps the way a judge reaches them. Read only: no code is redeemed, no vote is cast.

Usage: python scripts/uptime/check.py [base_url ...]
With no argument it checks both production apps. Exit 0 when every check passes, 1 otherwise.
After the retirement date it prints that it is retired and exits 0.
"""

import json
import sys
import urllib.request
from datetime import datetime, timezone

APPS = ["https://poppy-design-arena.vercel.app", "https://poppy-writing-arena.vercel.app"]
# Judging ends 2027-01-29 and winners are announced 2027-02-03 (Devpost key dates).
RETIRE_AFTER = datetime(2027, 2, 4, tzinfo=timezone.utc)


def get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "poppy-uptime"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.status, response.read()


def check_app(base):
    failures = []

    def expect(name, ok):
        print(("ok   " if ok else "FAIL ") + base + " " + name)
        if not ok:
            failures.append(name)

    try:
        status, body = get(base + "/")
        expect("page 200 and app root", status == 200 and b'id="root"' in body)
    except Exception as error:  # noqa: BLE001
        expect("page reachable (" + type(error).__name__ + ")", False)
    for path, test in [
        ("/v1/status", lambda d: "modelBudget" in d and "runsCompleted" in d),
        ("/v1/arenas", lambda d: isinstance(d.get("arenas"), list) and len(d["arenas"]) >= 1),
        ("/v1/verdicts", lambda d: isinstance(d.get("items"), list)),
    ]:
        try:
            status, body = get(base + path)
            data = json.loads(body)
            expect(path + " 200 with the expected shape", status == 200 and test(data))
        except Exception as error:  # noqa: BLE001
            expect(path + " reachable (" + type(error).__name__ + ")", False)
    return failures


def main(argv):
    if datetime.now(timezone.utc) > RETIRE_AFTER:
        print("retired: judging is over")
        return 0
    bases = argv[1:] or APPS
    failures = []
    for base in bases:
        failures += check_app(base.rstrip("/"))
    checked = len(bases) * 4
    print(str(checked) + " checks, " + str(len(failures)) + " failed")
    return 1 if failures or checked == 0 else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
