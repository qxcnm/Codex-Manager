"""Measure end-to-end account/list against an isolated service, never a user database."""
import argparse
import asyncio
import base64
import json
import math
from pathlib import Path
import runpy
import sqlite3
from contextlib import closing
import statistics
import tempfile
import time

import aiohttp

probe = runpy.run_path(str(Path(__file__).with_name("migration-client-performance.py")))


def seed(path, start, count):
    now = int(time.time())
    with closing(sqlite3.connect(path)) as db, db:
        for i in range(start, count):
            key = f"fixture-{i}"
            claims = json.dumps({"sub": key, "email": f"row{i}@example.invalid"}).encode()
            token = "e30." + base64.urlsafe_b64encode(claims).decode().rstrip("=") + ".fixture"
            db.execute("INSERT INTO accounts(id,label,issuer,workspace_id,sort,status,created_at,updated_at) "
                       "VALUES(?,?,?,?,?,?,?,?)", (key, f"导入账号{i}", "local", key, i, "disabled", now, now))
            db.execute("INSERT INTO tokens(account_id,id_token,access_token,refresh_token,last_refresh) "
                       "VALUES(?,?,?,?,?)", (key, token, "fixture-access", "", now))


async def run(binary, repetitions):
    with tempfile.TemporaryDirectory(prefix="account-bench-") as tmp:
        folder = Path(tmp)
        port = probe["free_port"]()
        base = f"http://127.0.0.1:{port}"
        env = probe["child_environment"](folder, port, probe["free_port"]())
        async with aiohttp.ClientSession(trust_env=False, timeout=aiohttp.ClientTimeout(total=30)) as session:
            previous = 0
            for count in (0, 10, 100, 500, 1000):
                if count:
                    seed(folder / "fixture.sqlite", previous, count)
                process = probe["launch"](binary, folder, env, "service")
                try:
                    await probe["wait_ready"](session, base, process)
                    if not count:
                        continue  # initial schema migration
                    samples = []
                    for _ in range(repetitions + 3):
                        start = time.perf_counter()
                        status, data = await probe["rpc"](session, base, "account/list", direct=True)
                        samples.append((time.perf_counter() - start) * 1000)
                        assert status == 200 and data["result"]["total"] == count
                        items = data["result"]["items"]
                        assert len(items) == count and all(
                            row["label"] == f"row{row['id'][8:]}@example.invalid" for row in items)
                        assert "fixture-access" not in str(items)
                    samples = sorted(samples[3:])
                    print(json.dumps({"accounts": count, "samples": repetitions,
                                      "median_ms": round(statistics.median(samples), 2),
                                      "p95_ms": round(samples[math.ceil(repetitions * .95) - 1], 2)}), flush=True)
                    previous = count
                finally:
                    stopped = await probe["stop"](session, process, base)
                    assert not stopped["forced_termination"] and stopped["exit_code"] == 0, stopped


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--service-bin", required=True, type=Path)
    parser.add_argument("--repetitions", type=int, default=30)
    args = parser.parse_args()
    if args.repetitions < 1:
        parser.error("--repetitions must be positive")
    asyncio.run(run(args.service_bin, args.repetitions))
