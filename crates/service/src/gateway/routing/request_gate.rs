use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

use codexmanager_core::storage::now_ts;

const REQUEST_GATE_LOCK_TTL_SECS: i64 = 30 * 60;
const REQUEST_GATE_LOCK_CLEANUP_INTERVAL_SECS: i64 = 60;

struct RequestGateLockEntry {
    lock: Arc<RequestGateLock>,
    last_seen_at: i64,
}

#[derive(Default)]
struct RequestGateLockTable {
    entries: HashMap<String, RequestGateLockEntry>,
    last_cleanup_at: i64,
}

static REQUEST_GATE_LOCKS: OnceLock<Mutex<RequestGateLockTable>> = OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RequestGateLane {
    Exclusive,
    Stream,
    NonStream,
}

#[derive(Default)]
pub(crate) struct RequestGateLock {
    stream: Arc<AsyncMutex<()>>,
    non_stream: Arc<AsyncMutex<()>>,
}

impl RequestGateLock {
    pub(crate) async fn acquire(self: &Arc<Self>, lane: RequestGateLane) -> RequestGateGuard {
        // Both modes use the same pair of FIFO locks. Always take stream first
        // for exclusive requests, including on reload. Dropping a pending wait
        // (timeout/disconnect) also releases any partially acquired permit.
        let stream = match lane {
            RequestGateLane::NonStream => None,
            _ => Some(Arc::clone(&self.stream).lock_owned().await),
        };
        let non_stream = match lane {
            RequestGateLane::Stream => None,
            _ => Some(Arc::clone(&self.non_stream).lock_owned().await),
        };
        RequestGateGuard {
            _stream: stream,
            _non_stream: non_stream,
            _scope: Arc::clone(self),
        }
    }
}

pub(crate) struct RequestGateGuard {
    _stream: Option<OwnedMutexGuard<()>>,
    _non_stream: Option<OwnedMutexGuard<()>>,
    // Keep the table entry live until deferred response accounting finishes.
    _scope: Arc<RequestGateLock>,
}

/// 函数 `gate_key`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - key_id: 参数 key_id
/// - path: 参数 path
/// - model: 参数 model
///
/// # 返回
/// 返回函数执行结果
fn gate_key(key_id: &str, path: &str, model: Option<&str>) -> String {
    format!(
        "{}|{}|{}",
        key_id.trim(),
        path.trim(),
        model
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or("-")
    )
}

/// 函数 `request_gate_lock`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - crate: 参数 crate
///
/// # 返回
/// 返回函数执行结果
pub(crate) fn request_gate_lock(
    key_id: &str,
    path: &str,
    model: Option<&str>,
) -> Arc<RequestGateLock> {
    let lock = REQUEST_GATE_LOCKS.get_or_init(|| Mutex::new(RequestGateLockTable::default()));
    let mut table = crate::lock_utils::lock_recover(lock, "request_gate_locks");
    let now = now_ts();
    maybe_cleanup_request_gate_locks(&mut table, now);
    let entry = table
        .entries
        .entry(gate_key(key_id, path, model))
        .or_insert_with(|| RequestGateLockEntry {
            lock: Arc::new(RequestGateLock::default()),
            last_seen_at: now,
        });
    entry.last_seen_at = now;
    entry.lock.clone()
}

/// 函数 `maybe_cleanup_request_gate_locks`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - table: 参数 table
/// - now: 参数 now
///
/// # 返回
/// 无
fn maybe_cleanup_request_gate_locks(table: &mut RequestGateLockTable, now: i64) {
    if table.last_cleanup_at != 0
        && now.saturating_sub(table.last_cleanup_at) < REQUEST_GATE_LOCK_CLEANUP_INTERVAL_SECS
    {
        return;
    }
    table.last_cleanup_at = now;
    table.entries.retain(|_, entry| {
        let stale = now.saturating_sub(entry.last_seen_at) > REQUEST_GATE_LOCK_TTL_SECS;
        !stale || Arc::strong_count(&entry.lock) > 1
    });
}

/// 函数 `clear_runtime_state`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - super: 参数 super
///
/// # 返回
/// 无
pub(super) fn clear_runtime_state() {
    let lock = REQUEST_GATE_LOCKS.get_or_init(|| Mutex::new(RequestGateLockTable::default()));
    let mut table = crate::lock_utils::lock_recover(lock, "request_gate_locks");
    // Reload must not create a second gate alongside in-flight requests or waiters.
    table
        .entries
        .retain(|_, entry| Arc::strong_count(&entry.lock) > 1);
    table.last_cleanup_at = 0;
}

/// 函数 `clear_request_gate_locks_for_tests`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// 无
///
/// # 返回
/// 无
#[cfg(test)]
fn clear_request_gate_locks_for_tests() {
    clear_runtime_state();
}

#[cfg(test)]
#[path = "tests/request_gate_tests.rs"]
mod tests;
