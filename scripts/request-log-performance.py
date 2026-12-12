"""Measure real requestlog/list_with_summary RPCs against a temporary SQLite fixture.

Run with --service-bin target/debug/codexmanager-service[.exe]. Requires aiohttp and psutil.
No production DB, service listener or upstream is used. Output: JSON lines, milliseconds.
"""
import argparse
import asyncio
from contextlib import closing
import json
import math
from pathlib import Path
import runpy
import sqlite3
import statistics
import tempfile
import time

import aiohttp

probe = runpy.run_path(str(Path(__file__).with_name('migration-client-performance.py')))
START = 1_800_000_000
SIZE = 20


def seed(db, first, last):
    with db:
        db.execute('''WITH RECURSIVE seq(i) AS (VALUES (?) UNION ALL SELECT i+1 FROM seq WHERE i<?)
            INSERT INTO request_logs(id, trace_id, key_id, request_path, method, model,
                actual_source_id, status_code, error, created_at)
            SELECT i, 'trace-'||i, 'key-'||(i%100), '/v1/responses', 'POST', 'fixture',
                'src-'||(i%32), CASE WHEN i%20=0 THEN 503 ELSE 200 END,
                CASE WHEN i%25=0 THEN 'fixture error' END, ?+i/10 FROM seq''', (first, last, START))
        db.execute('''INSERT INTO request_token_stats(request_log_id,key_id,input_tokens,
            cached_input_tokens,output_tokens,estimated_cost_usd,usage_included,created_at)
            SELECT id,key_id,12,3,1,0.125,id%20<>0,created_at FROM request_logs
            WHERE id BETWEEN ? AND ?''', (first, last))


def describe(samples):
    return {'median': round(statistics.median(samples), 2),
            'p95': round(sorted(samples)[math.ceil(.95 * len(samples)) - 1], 2)}


def plans(db, n):
    # Probe the ordered ID subquery separately from RPC timings (Python SQLite).
    return {label: [row[3] for row in db.execute('EXPLAIN QUERY PLAN SELECT id FROM request_logs '
            f'WHERE cleared_at IS NULL {cond} ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET {n-20}')]
            for label, cond in [('deep', ''), ('key', "AND key_id='key-1'"), ('5xx', 'AND status_code>=500')]}


async def measure(session, base, repeats, n, db):
    async def read(**params):
        t = time.perf_counter()
        status, payload = await probe['rpc'](session, base, 'requestlog/list_with_summary',
                                             {'pageSize': SIZE, **params}, direct=True)
        elapsed = (time.perf_counter() - t) * 1000
        assert status == 200 and 'items' in payload.get('result', {}), payload
        return elapsed, payload['result']

    data = {'rows': n, 'plans': plans(db, n)}
    for name, params, count, top in [
        ('first', {}, n, n), ('deep', {'page': n // SIZE}, n, SIZE),
        ('key', {'query': 'key:=key-1'}, n // 100, n - 99),
        ('5xx', {'statusFilter': '5xx'}, n // 20, n),
    ]:
        samples = []
        for _ in range(repeats + 1):
            elapsed, result = await read(**params)
            summary = result['summary']
            assert result['total'] == count == summary['filteredCount'], summary
            assert summary['totalCount'] == (n if name == '5xx' else count), summary
            assert len(result['items']) == SIZE and result['items'][0]['traceId'] == f'trace-{top}'
            if name in ('first', 'deep'):
                assert summary['errorCount'] == n * 8 // 100, summary
                assert summary['totalTokens'] == n * 19 // 20 * 10, summary
                assert summary['totalCostUsd'] == n * 19 // 20 * .125, summary
            samples.append(elapsed)
        data[name] = {'initial': round(samples[0], 2), **describe(samples[1:])}

    # A separate WAL writer appends and commits in small batches during a summary read.
    database = db.execute("PRAGMA database_list").fetchone()[2]
    def append():
        with closing(sqlite3.connect(database)) as writer:
            times = []
            for i in range(10):
                t = time.perf_counter()
                seed(writer, n + i * 10 + 1, n + i * 10 + 10)
                times.append((time.perf_counter() - t) * 1000)
                time.sleep(.002)
            return times

    times, (elapsed, result) = await asyncio.gather(asyncio.to_thread(append), read())
    assert n <= result['total'] <= n + 100
    _, fresh = await read()
    assert fresh['total'] == fresh['summary']['filteredCount'] == n + 100
    assert fresh['items'][0]['traceId'] == f'trace-{n + 100}'
    data['concurrent_read'] = round(elapsed, 2)
    data['write_10'] = describe(times)
    return data


async def run(args):
    print(json.dumps({'binary': probe['sha256'](args.service_bin), 'repeats': args.repeats,
                      'sqlite': sqlite3.sqlite_version}), flush=True)
    with tempfile.TemporaryDirectory(prefix='cm-log-probe-') as tmp:
        folder = Path(tmp)
        port = probe['free_port']()
        base = f'http://127.0.0.1:{port}'
        env = probe['child_environment'](folder, port, probe['free_port']())
        async with aiohttp.ClientSession(trust_env=False, timeout=aiohttp.ClientTimeout(total=90)) as session:
            process = probe['launch'](args.service_bin, folder, env, 'service')
            try:
                await probe['wait_ready'](session, base, process)
                with closing(sqlite3.connect(folder / 'fixture.sqlite')) as db:
                    first = 1
                    for n in (10_000, 100_000, 1_000_000):
                        t = time.perf_counter()
                        seed(db, first, n)
                        seed_ms = round((time.perf_counter() - t) * 1000, 2)
                        report = await measure(session, base, args.repeats, n, db)
                        print(json.dumps({**report, 'seed_ms': seed_ms}), flush=True)
                        first = n + 101
            finally:
                status = await probe['stop'](session, process, base)
                print(json.dumps(status), flush=True)
                assert not status['forced_termination'] and status['exit_code'] == 0, status


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--service-bin', required=True, type=Path)
    parser.add_argument('--repeats', type=int, default=7)
    options = parser.parse_args()
    if options.repeats < 1:
        parser.error('--repeats must be positive')
    asyncio.run(run(options))
