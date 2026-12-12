use super::*;
use futures_util::FutureExt;
use std::time::Duration;

#[tokio::test(flavor = "current_thread")]
async fn async_waiters_release_and_cancel_without_blocking_runtime() {
    let lock = Arc::new(RequestGateLock::default());
    let first = lock.acquire(RequestGateLane::Exclusive).await;
    let cancelled_lock = Arc::clone(&lock);
    let cancelled =
        tokio::spawn(async move { cancelled_lock.acquire(RequestGateLane::Exclusive).await });
    tokio::task::yield_now().await;
    cancelled.abort();
    assert!(matches!(cancelled.await, Err(error) if error.is_cancelled()));
    let waiting_lock = Arc::clone(&lock);
    let waiting =
        tokio::spawn(async move { waiting_lock.acquire(RequestGateLane::Exclusive).await });
    tokio::task::yield_now().await;
    assert!(!waiting.is_finished());
    drop(first);
    let next = tokio::time::timeout(Duration::from_secs(1), waiting)
        .await
        .expect("waiter woken")
        .unwrap();
    assert!(lock
        .acquire(RequestGateLane::Exclusive)
        .now_or_never()
        .is_none());
    drop(next);
    assert!(lock
        .acquire(RequestGateLane::Exclusive)
        .now_or_never()
        .is_some());
}

/// 函数 `same_scope_reuses_same_lock_instance`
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
#[test]
fn same_scope_reuses_same_lock_instance() {
    let _guard = crate::test_env_guard();
    clear_request_gate_locks_for_tests();
    let first = request_gate_lock("gk_1", "/v1/responses", Some("gpt-5.3-codex"));
    let second = request_gate_lock("gk_1", "/v1/responses", Some("gpt-5.3-codex"));
    assert!(Arc::ptr_eq(&first, &second));
}

/// 函数 `different_scope_uses_different_lock_instances`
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
#[test]
fn different_scope_uses_different_lock_instances() {
    let _guard = crate::test_env_guard();
    clear_request_gate_locks_for_tests();
    let first = request_gate_lock("gk_1", "/v1/responses", Some("gpt-5.3-codex"));
    let second = request_gate_lock("gk_1", "/v1/responses", Some("gpt-5.3-codex-high"));
    assert!(!Arc::ptr_eq(&first, &second));
}

/// 函数 `stale_unshared_lock_entry_is_reclaimed`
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
#[test]
fn stale_unshared_lock_entry_is_reclaimed() {
    let _guard = crate::test_env_guard();
    clear_request_gate_locks_for_tests();
    let key = gate_key("gk_1", "/v1/responses", Some("gpt-5.3-codex"));
    let first = request_gate_lock("gk_1", "/v1/responses", Some("gpt-5.3-codex"));
    let weak = Arc::downgrade(&first);
    drop(first);

    let lock = REQUEST_GATE_LOCKS.get_or_init(|| Mutex::new(RequestGateLockTable::default()));
    let mut table = lock.lock().expect("request gate table lock");
    let now = now_ts();
    table
        .entries
        .get_mut(&key)
        .expect("request gate entry")
        .last_seen_at = now - REQUEST_GATE_LOCK_TTL_SECS - 1;
    table.last_cleanup_at = now - REQUEST_GATE_LOCK_CLEANUP_INTERVAL_SECS - 1;
    drop(table);

    let _second = request_gate_lock("gk_1", "/v1/responses", Some("gpt-5.3-codex"));
    assert!(weak.upgrade().is_none());
}

/// 函数 `stale_shared_lock_entry_is_not_reclaimed`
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
#[test]
fn stale_shared_lock_entry_is_not_reclaimed() {
    let _guard = crate::test_env_guard();
    clear_request_gate_locks_for_tests();
    let key = gate_key("gk_1", "/v1/responses", Some("gpt-5.3-codex"));
    let first = request_gate_lock("gk_1", "/v1/responses", Some("gpt-5.3-codex"));

    let lock = REQUEST_GATE_LOCKS.get_or_init(|| Mutex::new(RequestGateLockTable::default()));
    let mut table = lock.lock().expect("request gate table lock");
    let now = now_ts();
    table
        .entries
        .get_mut(&key)
        .expect("request gate entry")
        .last_seen_at = now - REQUEST_GATE_LOCK_TTL_SECS - 1;
    table.last_cleanup_at = now - REQUEST_GATE_LOCK_CLEANUP_INTERVAL_SECS - 1;
    drop(table);

    let second = request_gate_lock("gk_1", "/v1/responses", Some("gpt-5.3-codex"));
    assert!(Arc::ptr_eq(&first, &second));
}

#[tokio::test(flavor = "current_thread")]
async fn acquire_waits_until_previous_guard_released() {
    let lock = Arc::new(RequestGateLock::default());
    let first = lock.acquire(RequestGateLane::Exclusive).await;
    let mut second = Box::pin(lock.acquire(RequestGateLane::Exclusive));
    assert!(second.as_mut().now_or_never().is_none());
    drop(first);
    // A new arrival must not overtake the queued waiter.
    assert!(lock
        .acquire(RequestGateLane::Exclusive)
        .now_or_never()
        .is_none());
    assert!(second.now_or_never().is_some());
}

#[tokio::test(flavor = "current_thread")]
async fn split_lanes_serialize_each_mode_and_exclusive_blocks_both() {
    use RequestGateLane::*;
    let lock = Arc::new(RequestGateLock::default());
    let stream = lock.acquire(Stream).await;
    let json = lock
        .acquire(NonStream)
        .now_or_never()
        .expect("separate lane");
    for lane in [Stream, NonStream, Exclusive] {
        assert!(lock.acquire(lane).now_or_never().is_none());
    }
    drop(stream);
    let mut exclusive = Box::pin(lock.acquire(Exclusive));
    assert!(exclusive.as_mut().now_or_never().is_none());
    assert!(lock.acquire(Stream).now_or_never().is_none());
    drop(json);
    let held = exclusive.now_or_never().expect("both lanes released");
    for lane in [Stream, NonStream] {
        assert!(lock.acquire(lane).now_or_never().is_none());
    }
    drop(held);
    assert!(lock.acquire(Exclusive).now_or_never().is_some());
}

#[tokio::test(flavor = "current_thread")]
async fn reload_does_not_replace_a_gate_held_by_deferred_delivery() {
    let _guard = crate::test_env_guard();
    let gate = || request_gate_lock("gk_reload", "/v1/responses", Some("model"));
    let held = gate().acquire(RequestGateLane::NonStream).await;
    clear_runtime_state();
    assert!(gate()
        .acquire(RequestGateLane::Exclusive)
        .now_or_never()
        .is_none());
    assert!(gate()
        .acquire(RequestGateLane::Stream)
        .now_or_never()
        .is_some());
    drop(held);
    assert!(gate()
        .acquire(RequestGateLane::Exclusive)
        .now_or_never()
        .is_some());
}
