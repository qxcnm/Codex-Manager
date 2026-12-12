use super::super::support::deadline;
use crate::gateway::request_gate::{RequestGateGuard, RequestGateLane};
use std::time::Instant;

pub(in super::super) async fn acquire_request_gate_async(
    trace_id: &str,
    key_id: &str,
    path: &str,
    model_for_log: Option<&str>,
    client_is_stream: bool,
    require_exclusive: bool,
    request_deadline: Option<Instant>,
) -> Option<RequestGateGuard> {
    // Responses may use upstream SSE even when the client requested JSON.
    let lane = if require_exclusive || !crate::gateway::runtime_config::request_gate_split_stream()
    {
        RequestGateLane::Exclusive
    } else if client_is_stream {
        RequestGateLane::Stream
    } else {
        RequestGateLane::NonStream
    };
    let lock = super::super::super::request_gate_lock(key_id, path, model_for_log);
    super::super::super::trace_log::log_request_gate_wait(trace_id, key_id, path, model_for_log);
    let started = Instant::now();
    let timeout = match super::super::super::request_gate_wait_timeout() {
        Some(timeout) => deadline::cap_wait(timeout, request_deadline),
        None => deadline::remaining(request_deadline),
    };
    let wait = async {
        match timeout {
            _ if deadline::is_expired(request_deadline) => None,
            Some(timeout) => tokio::time::timeout(timeout, lock.acquire(lane)).await.ok(),
            None => Some(lock.acquire(lane).await),
        }
    };
    let result = crate::http::gateway_request::with_response_cancellation(wait).await;
    if let Ok(Some(guard)) = result {
        super::super::super::trace_log::log_request_gate_acquired(
            trace_id,
            key_id,
            path,
            model_for_log,
            started.elapsed().as_millis(),
        );
        return Some(guard);
    }
    let reason = match result {
        Err(()) => "client_cancelled",
        _ if deadline::is_expired(request_deadline) => "total_timeout",
        _ => "gate_wait_timeout",
    };
    super::super::super::trace_log::log_request_gate_skip(
        trace_id,
        reason,
        started.elapsed().as_millis(),
    );
    None
}

#[cfg(test)]
#[path = "request_gate_tests.rs"]
mod tests;
