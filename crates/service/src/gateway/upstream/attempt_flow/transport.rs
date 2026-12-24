use crate::http::gateway_replay_guard::{UpstreamReplayGuard, AMBIGUOUS_UPSTREAM_DELIVERY_MESSAGE};
use crate::http::gateway_request::GatewayRequest as Request;
use bytes::Bytes;
use codexmanager_core::storage::Account;
use futures_util::StreamExt;
use rand::Rng;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{
    HeaderMap as WsHeaderMap, HeaderName as WsHeaderName, HeaderValue as WsHeaderValue,
};

use super::super::GatewayUpstreamResponse;

#[path = "transport_runtime.rs"]
pub(in crate::gateway) mod runtime;

const WEBSOCKET_UPSTREAM_RECOVERY_COOLDOWN: Duration = Duration::from_secs(30);
const WEBSOCKET_UPSTREAM_HEARTBEAT_INTERVAL: Duration = Duration::from_secs(30);
const WEBSOCKET_UPSTREAM_COOLDOWN_ERROR: &str =
    "WebSocket upstream recovery is cooling down; continuing with HTTP transport";

#[derive(Debug, Default, Clone, Copy)]
struct WebsocketUpstreamRecoveryState {
    last_failure: Option<Instant>,
    probe_in_flight: bool,
}

impl WebsocketUpstreamRecoveryState {
    fn is_active(&self, now: Instant, cooldown: Duration) -> bool {
        self.probe_in_flight
            || self
                .last_failure
                .and_then(|failed_at| now.checked_duration_since(failed_at))
                .is_some_and(|elapsed| elapsed < cooldown)
    }

    fn try_acquire_probe(&mut self, now: Instant, cooldown: Duration) -> bool {
        if self.probe_in_flight {
            return false;
        }
        if self
            .last_failure
            .and_then(|failed_at| now.checked_duration_since(failed_at))
            .is_some_and(|elapsed| elapsed < cooldown)
        {
            return false;
        }
        self.probe_in_flight = true;
        true
    }

    fn mark_failed(&mut self, failed_at: Instant) {
        self.probe_in_flight = false;
        self.last_failure = Some(failed_at);
    }

    fn mark_completed(&mut self) {
        self.probe_in_flight = false;
        self.last_failure = None;
    }
}

static WEBSOCKET_UPSTREAM_RECOVERY_STATES: OnceLock<
    Mutex<HashMap<String, WebsocketUpstreamRecoveryState>>,
> = OnceLock::new();

fn websocket_upstream_recovery_states(
) -> &'static Mutex<HashMap<String, WebsocketUpstreamRecoveryState>> {
    WEBSOCKET_UPSTREAM_RECOVERY_STATES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn websocket_upstream_recovery_key(account_id: &str, ws_url: &str) -> String {
    format!("{account_id}\n{ws_url}")
}

fn mark_websocket_upstream_recovery_failed(key: &str) {
    let mut states = websocket_upstream_recovery_states()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    states
        .entry(key.to_string())
        .or_default()
        .mark_failed(Instant::now());
}

fn mark_websocket_upstream_recovery_completed(key: &str) {
    let mut states = websocket_upstream_recovery_states()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(mut state) = states.remove(key) {
        state.mark_completed();
    }
}

struct WebsocketUpstreamRecoveryLease {
    key: String,
    completed: bool,
}

impl WebsocketUpstreamRecoveryLease {
    fn try_acquire(account_id: &str, ws_url: &str) -> Option<Self> {
        let key = websocket_upstream_recovery_key(account_id, ws_url);
        let mut states = websocket_upstream_recovery_states()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let now = Instant::now();
        states.retain(|_, state| state.is_active(now, WEBSOCKET_UPSTREAM_RECOVERY_COOLDOWN));
        let state = states.entry(key.clone()).or_default();
        if !state.try_acquire_probe(now, WEBSOCKET_UPSTREAM_RECOVERY_COOLDOWN) {
            return None;
        }
        Some(Self {
            key,
            completed: false,
        })
    }

    fn mark_completed(&mut self) {
        if self.completed {
            return;
        }
        self.completed = true;
        mark_websocket_upstream_recovery_completed(self.key.as_str());
    }
}

impl Drop for WebsocketUpstreamRecoveryLease {
    fn drop(&mut self) {
        if !self.completed {
            mark_websocket_upstream_recovery_failed(self.key.as_str());
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RequestCompression {
    None,
    Zstd,
}

#[derive(Debug, Clone, Copy)]
pub(in super::super) struct UpstreamRequestContext<'a> {
    pub(in super::super) request_path: &'a str,
    pub(in super::super) original_body: Option<&'a [u8]>,
    pub(in super::super) protocol_type: &'a str,
    pub(in super::super) is_fedramp: bool,
    pub(in super::super) capture: Option<super::super::super::OutboundPayloadContext<'a>>,
    pub(in super::super) replay_guard: Option<&'a UpstreamReplayGuard>,
}

impl<'a> UpstreamRequestContext<'a> {
    /// 函数 `from_request`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - in super: 参数 in super
    ///
    /// # 返回
    /// 返回函数执行结果
    pub(in super::super) fn from_request(request: &'a Request, protocol_type: &'a str) -> Self {
        Self {
            request_path: request.url(),
            original_body: Some(request.original_body()),
            protocol_type,
            is_fedramp: false,
            capture: None,
            replay_guard: Some(request.upstream_replay_guard()),
        }
    }

    pub(in super::super) fn with_capture(
        mut self,
        capture: super::super::super::OutboundPayloadContext<'a>,
    ) -> Self {
        self.capture = Some(capture);
        self
    }

    pub(in super::super) fn with_fedramp(mut self, is_fedramp: bool) -> Self {
        self.is_fedramp = is_fedramp;
        self
    }

    pub(in super::super) fn replay_is_blocked(self) -> bool {
        self.replay_guard
            .is_some_and(UpstreamReplayGuard::is_blocked)
    }

    fn block_replay(self) {
        if let Some(guard) = self.replay_guard {
            guard.block_after_ambiguous_delivery();
        }
    }
}

/// 函数 `should_force_connection_close`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - target_url: 参数 target_url
///
/// # 返回
/// 返回函数执行结果
fn should_force_connection_close(target_url: &str) -> bool {
    reqwest::Url::parse(target_url)
        .ok()
        .and_then(|url| url.host_str().map(|host| host.to_ascii_lowercase()))
        .is_some_and(|host| matches!(host.as_str(), "127.0.0.1" | "localhost" | "::1"))
}

/// 函数 `force_connection_close`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - headers: 参数 headers
///
/// # 返回
/// 无
fn force_connection_close(headers: &mut Vec<(String, String)>) {
    if let Some((_, value)) = headers
        .iter_mut()
        .find(|(name, _)| name.eq_ignore_ascii_case("connection"))
    {
        *value = "close".to_string();
    } else {
        headers.push(("Connection".to_string(), "close".to_string()));
    }
}

fn is_session_scoped_header(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "session-id"
            | "thread-id"
            | "x-client-request-id"
            | "x-codex-window-id"
            | "x-codex-turn-state"
            | "session_id"
    )
}

/// 函数 `extract_prompt_cache_key`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - body: 参数 body
///
/// # 返回
/// 返回函数执行结果
fn extract_prompt_cache_key(body: &[u8]) -> Option<String> {
    if body.is_empty() || body.len() > 64 * 1024 {
        return None;
    }
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(body) else {
        return None;
    };
    value
        .get("prompt_cache_key")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
}

fn strip_compact_service_tier_for_transport(body: &Bytes, preserve_service_tier: bool) -> Bytes {
    if preserve_service_tier || body.is_empty() {
        return body.clone();
    }
    let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(body) else {
        return body.clone();
    };
    let Some(object) = value.as_object_mut() else {
        return body.clone();
    };
    if object.remove("service_tier").is_none() {
        return body.clone();
    }
    serde_json::to_vec(&value)
        .map(Bytes::from)
        .unwrap_or_else(|_| body.clone())
}

/// 函数 `is_compact_request_path`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - path: 参数 path
///
/// # 返回
/// 返回函数执行结果
fn is_compact_request_path(path: &str) -> bool {
    path == "/v1/responses/compact" || path.starts_with("/v1/responses/compact?")
}

fn should_preserve_client_identity(protocol_type: &str) -> bool {
    let _ = protocol_type;
    false
}

fn is_gemini_codex_compat(protocol_type: &str, request_path: &str, target_url: &str) -> bool {
    protocol_type == crate::apikey_profile::PROTOCOL_GEMINI_NATIVE
        && request_path.starts_with("/v1/responses")
        && super::super::config::is_chatgpt_backend_base(target_url)
}

fn is_anthropic_codex_compat(protocol_type: &str, request_path: &str, target_url: &str) -> bool {
    protocol_type == crate::apikey_profile::PROTOCOL_ANTHROPIC_NATIVE
        && request_path.starts_with("/v1/responses")
        && super::super::config::is_chatgpt_backend_base(target_url)
}

const CPA_GEMINI_CODEX_ORIGINATOR: &str = "codex-tui";

fn normalize_header_value(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

fn set_or_replace_header(headers: &mut Vec<(String, String)>, name: &str, value: String) {
    if let Some((_, current)) = headers
        .iter_mut()
        .find(|(header_name, _)| header_name.eq_ignore_ascii_case(name))
    {
        *current = value;
    } else {
        headers.push((name.to_string(), value));
    }
}

fn remove_header(headers: &mut Vec<(String, String)>, name: &str) {
    headers.retain(|(header_name, _)| !header_name.eq_ignore_ascii_case(name));
}

fn random_cpa_session_id() -> String {
    let mut rng = rand::thread_rng();
    let a: u32 = rng.gen();
    let b: u16 = rng.gen();
    let c: u16 = (rng.gen::<u16>() & 0x0fff) | 0x4000;
    let d: u16 = (rng.gen::<u16>() & 0x3fff) | 0x8000;
    let e: u64 = rng.gen::<u64>() & 0x0000_ffff_ffff_ffff;
    format!("{a:08x}-{b:04x}-{c:04x}-{d:04x}-{e:012x}")
}

fn apply_gemini_codex_compat_header_profile(
    headers: &mut Vec<(String, String)>,
    incoming_originator: Option<&str>,
) {
    set_or_replace_header(
        headers,
        "User-Agent",
        crate::gateway::current_gateway_user_agent(),
    );
    set_or_replace_header(
        headers,
        "originator",
        normalize_header_value(incoming_originator)
            .unwrap_or(CPA_GEMINI_CODEX_ORIGINATOR)
            .to_string(),
    );
    set_or_replace_header(headers, "Connection", "Keep-Alive".to_string());
    // 中文注释：CPA 的 Gemini->Codex 兼容路径只补 Session_id，不带窗口/turn 粘性头。
    remove_header(headers, "x-codex-window-id");
    remove_header(headers, "x-codex-turn-state");
    remove_header(headers, "x-codex-parent-thread-id");
    remove_header(headers, "x-openai-subagent");
    remove_header(headers, "session-id");
    remove_header(headers, "thread-id");
    if !has_header(headers, "session_id") {
        headers.push(("Session_id".to_string(), random_cpa_session_id()));
    }
}

fn apply_final_upstream_header_policy(
    headers: &mut Vec<(String, String)>,
    gemini_codex_compat: bool,
    incoming_originator: Option<&str>,
    drop_session_headers: bool,
) {
    if gemini_codex_compat {
        apply_gemini_codex_compat_header_profile(headers, incoming_originator);
    }
    if drop_session_headers {
        headers.retain(|(name, _)| !is_session_scoped_header(name));
    }
}

/// 函数 `has_header`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - headers: 参数 headers
/// - name: 参数 name
///
/// # 返回
/// 返回函数执行结果
fn has_header(headers: &[(String, String)], name: &str) -> bool {
    headers
        .iter()
        .any(|(header_name, _)| header_name.eq_ignore_ascii_case(name))
}

/// 函数 `resolve_chatgpt_account_header`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - account: 参数 account
/// - target_url: 参数 target_url
///
/// # 返回
/// 返回函数执行结果
fn resolve_chatgpt_account_header<'a>(account: &'a Account, target_url: &str) -> Option<&'a str> {
    if !super::super::config::should_send_chatgpt_account_header(target_url) {
        return None;
    }
    account
        .chatgpt_account_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .or_else(|| {
            account
                .workspace_id
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
        })
}

/// 函数 `resolve_request_compression_with_flag`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - enabled: 参数 enabled
/// - target_url: 参数 target_url
/// - request_path: 参数 request_path
/// - is_stream: 参数 is_stream
///
/// # 返回
/// 返回函数执行结果
fn resolve_request_compression_with_flag(
    enabled: bool,
    target_url: &str,
    request_path: &str,
    is_stream: bool,
) -> RequestCompression {
    if !enabled {
        return RequestCompression::None;
    }
    if !is_stream {
        return RequestCompression::None;
    }
    if is_compact_request_path(request_path) || !request_path.starts_with("/v1/responses") {
        return RequestCompression::None;
    }
    if !super::super::config::is_chatgpt_backend_base(target_url) {
        return RequestCompression::None;
    }
    RequestCompression::Zstd
}

/// 函数 `resolve_request_compression`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - target_url: 参数 target_url
/// - request_path: 参数 request_path
/// - is_stream: 参数 is_stream
///
/// # 返回
/// 返回函数执行结果
fn resolve_request_compression(
    protocol_type: &str,
    target_url: &str,
    request_path: &str,
    is_stream: bool,
) -> RequestCompression {
    if is_gemini_codex_compat(protocol_type, request_path, target_url) {
        // 中文注释：CPA 的 Gemini->Codex 路径不做 zstd 请求压缩。
        return RequestCompression::None;
    }
    if is_anthropic_codex_compat(protocol_type, request_path, target_url) {
        // 中文注释：Claude Code 兼容路径经过 /v1/responses 适配，但不是原生 Codex 客户端；
        // 禁用 zstd 请求压缩可降低 ChatGPT 边缘把兼容请求误判为 challenge 的概率。
        return RequestCompression::None;
    }
    resolve_request_compression_with_flag(
        super::super::super::request_compression_enabled(),
        target_url,
        request_path,
        is_stream,
    )
}

fn should_retry_transport_without_compression(
    target_url: &str,
    request_path: &str,
    is_stream: bool,
    compression: RequestCompression,
) -> bool {
    compression == RequestCompression::Zstd
        && is_stream
        && request_path.starts_with("/v1/responses")
        && !is_compact_request_path(request_path)
        && super::super::config::is_chatgpt_backend_base(target_url)
}

fn should_wrap_upstream_as_stream_response(request_path: &str, is_stream: bool) -> bool {
    is_stream && request_path.starts_with("/v1/responses") && !is_compact_request_path(request_path)
}

/// Returns whether the async reqwest bridge should be used for this request.
///
/// Non-streaming calls are included deliberately: the synchronous gateway
/// layers consume the returned stream through `read_all_bytes`, while network
/// I/O runs on a bounded worker with Tokio.
#[cfg(test)]
fn should_use_async_http_transport(_request_path: &str, _is_stream: bool) -> bool {
    true
}

const STREAM_ERROR_PREVIEW_MAX_BYTES: usize = 64 * 1024;
const STREAM_ERROR_PREVIEW_TIMEOUT: Duration = Duration::from_millis(250);

fn first_header_value<'a>(headers: &'a reqwest::header::HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn header_value_contains(headers: &reqwest::header::HeaderMap, name: &str, needle: &str) -> bool {
    let needle = needle.to_ascii_lowercase();
    first_header_value(headers, name)
        .map(str::to_ascii_lowercase)
        .is_some_and(|value| value.contains(needle.as_str()))
}

fn content_type_is(headers: &reqwest::header::HeaderMap, needle: &str) -> bool {
    header_value_contains(headers, reqwest::header::CONTENT_TYPE.as_str(), needle)
}

fn has_cloudflare_header_signal(headers: &reqwest::header::HeaderMap) -> bool {
    first_header_value(headers, "cf-ray").is_some()
        || header_value_contains(headers, "server", "cloudflare")
        || header_value_contains(headers, "cf-mitigated", "challenge")
}

fn should_fast_close_non_sse_error_stream(
    request_path: &str,
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
) -> bool {
    if is_compact_request_path(request_path) || !request_path.starts_with("/v1/responses") {
        return false;
    }
    if status.as_u16() < 400 {
        return false;
    }
    if content_type_is(headers, "text/event-stream") || content_type_is(headers, "application/json")
    {
        return false;
    }
    content_type_is(headers, "text/html")
        || header_value_contains(headers, "cf-mitigated", "challenge")
        || (matches!(status.as_u16(), 401 | 403) && has_cloudflare_header_signal(headers))
}

async fn read_stream_error_preview(response: reqwest::Response) -> (Bytes, Option<String>, bool) {
    let mut stream = response.bytes_stream();
    let deadline = tokio::time::Instant::now() + STREAM_ERROR_PREVIEW_TIMEOUT;
    let mut preview = Vec::new();
    let mut read_error = None;
    let mut timed_out = false;

    while preview.len() < STREAM_ERROR_PREVIEW_MAX_BYTES {
        let now = tokio::time::Instant::now();
        if now >= deadline {
            timed_out = true;
            break;
        }
        match tokio::time::timeout(deadline - now, stream.next()).await {
            Ok(Some(Ok(bytes))) => {
                let remaining = STREAM_ERROR_PREVIEW_MAX_BYTES - preview.len();
                let take = bytes.len().min(remaining);
                preview.extend_from_slice(&bytes[..take]);
                if take < bytes.len() {
                    break;
                }
            }
            Ok(Some(Err(err))) => {
                read_error = Some(err.to_string());
                break;
            }
            Ok(None) => break,
            Err(_) => {
                timed_out = true;
                break;
            }
        }
    }

    (Bytes::from(preview), read_error, timed_out)
}

async fn fast_close_non_sse_error_stream(
    request_path: &str,
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
    response: reqwest::Response,
    body_tx: tokio::sync::mpsc::Sender<super::super::GatewayByteStreamItem>,
) {
    let content_type =
        first_header_value(headers, reqwest::header::CONTENT_TYPE.as_str()).unwrap_or("-");
    let cf_ray = first_header_value(headers, "cf-ray").unwrap_or("-");
    let (preview, read_error, timed_out) = read_stream_error_preview(response).await;
    let preview_bytes = preview.len();
    log::warn!(
        "event=gateway_stream_non_sse_error_fast_closed path={} status={} content_type={} cf_ray={} preview_bytes={} timed_out={} read_error={}",
        request_path,
        status.as_u16(),
        content_type,
        cf_ray,
        preview_bytes,
        timed_out,
        read_error.as_deref().unwrap_or("-")
    );
    if !preview.is_empty()
        && body_tx
            .send(super::super::GatewayByteStreamItem::Chunk(preview))
            .await
            .is_err()
    {
        return;
    }
    let _ = body_tx.send(super::super::GatewayByteStreamItem::Eof).await;
}

#[derive(Debug)]
pub(in crate::gateway) enum AsyncStreamRequestError {
    Request(reqwest::Error),
    ResponseHeadersTimeout(Duration),
    WorkerLimit,
    WorkerUnavailable(String),
    ResponseMetadataUnavailable,
    ReplayBlocked,
    AttemptBudgetExhausted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TransportReplaySafety {
    ConnectRetry,
    NotSent,
    Ambiguous,
}

impl AsyncStreamRequestError {
    fn replay_safety(&self) -> TransportReplaySafety {
        match self {
            Self::Request(err) if err.is_connect() => TransportReplaySafety::ConnectRetry,
            Self::Request(err) if err.is_builder() => TransportReplaySafety::NotSent,
            Self::Request(_)
            | Self::ResponseHeadersTimeout(_)
            | Self::ResponseMetadataUnavailable
            | Self::ReplayBlocked => TransportReplaySafety::Ambiguous,
            Self::WorkerLimit | Self::WorkerUnavailable(_) | Self::AttemptBudgetExhausted => {
                TransportReplaySafety::NotSent
            }
        }
    }

    pub(in crate::gateway) fn can_retry_connect(&self) -> bool {
        self.replay_safety() == TransportReplaySafety::ConnectRetry
    }

    fn error_for_request(&self, request_ctx: UpstreamRequestContext<'_>) -> String {
        if self.replay_safety() == TransportReplaySafety::Ambiguous {
            request_ctx.block_replay();
            format!("{AMBIGUOUS_UPSTREAM_DELIVERY_MESSAGE}: {self}")
        } else {
            self.to_string()
        }
    }
}

impl std::fmt::Display for AsyncStreamRequestError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Request(err) => err.fmt(formatter),
            Self::ResponseHeadersTimeout(timeout) => write!(
                formatter,
                "upstream response headers timed out after {} ms",
                timeout.as_millis()
            ),
            Self::WorkerLimit => write!(
                formatter,
                "async upstream stream worker limit reached; retry later"
            ),
            Self::WorkerUnavailable(error) => {
                write!(formatter, "async upstream worker unavailable: {error}")
            }
            Self::ResponseMetadataUnavailable => {
                write!(
                    formatter,
                    "upstream response metadata channel closed before response headers"
                )
            }
            Self::ReplayBlocked => formatter.write_str(AMBIGUOUS_UPSTREAM_DELIVERY_MESSAGE),
            Self::AttemptBudgetExhausted => {
                formatter.write_str("model route attempt budget exhausted")
            }
        }
    }
}

impl std::error::Error for AsyncStreamRequestError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Request(err) => Some(err),
            Self::ResponseHeadersTimeout(_)
            | Self::WorkerLimit
            | Self::AttemptBudgetExhausted
            | Self::WorkerUnavailable(_)
            | Self::ResponseMetadataUnavailable
            | Self::ReplayBlocked => None,
        }
    }
}

async fn send_request_for_response_headers(
    builder: reqwest::RequestBuilder,
    timeout: Option<Duration>,
) -> Result<reqwest::Response, AsyncStreamRequestError> {
    match timeout {
        Some(timeout) => match tokio::time::timeout(timeout, builder.send()).await {
            Ok(result) => result.map_err(AsyncStreamRequestError::Request),
            Err(_) => Err(AsyncStreamRequestError::ResponseHeadersTimeout(timeout)),
        },
        None => builder
            .send()
            .await
            .map_err(AsyncStreamRequestError::Request),
    }
}

#[cfg(test)]
pub(in crate::gateway) fn send_async_stream_request(
    client: &reqwest::Client,
    method: &reqwest::Method,
    target_url: &str,
    request_path: &str,
    request_deadline: Option<Instant>,
    request_headers: &[(String, String)],
    request_body: &Bytes,
    is_stream: bool,
) -> Result<super::super::GatewayStreamResponse, AsyncStreamRequestError> {
    runtime::upstream_runtime()?.block_on(send_stream_request(
        client,
        method,
        target_url,
        request_path,
        request_deadline,
        request_headers,
        request_body,
        is_stream,
    ))
}

#[cfg(test)]
pub(in crate::gateway) async fn send_stream_request(
    client: &reqwest::Client,
    method: &reqwest::Method,
    target_url: &str,
    request_path: &str,
    request_deadline: Option<Instant>,
    request_headers: &[(String, String)],
    request_body: &Bytes,
    is_stream: bool,
) -> Result<super::super::GatewayStreamResponse, AsyncStreamRequestError> {
    send_stream_request_with_capture(
        client,
        method,
        target_url,
        request_path,
        request_deadline,
        request_headers,
        request_body,
        is_stream,
        None,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub(in crate::gateway) async fn send_stream_request_with_capture(
    client: &reqwest::Client,
    method: &reqwest::Method,
    target_url: &str,
    request_path: &str,
    request_deadline: Option<Instant>,
    request_headers: &[(String, String)],
    request_body: &Bytes,
    is_stream: bool,
    capture: Option<super::super::super::OutboundPayloadContext<'_>>,
    logical_body: Option<&Bytes>,
) -> Result<super::super::GatewayStreamResponse, AsyncStreamRequestError> {
    // Capture before spawning: runtime workers do not inherit task-local state.
    // The caller retains this handle while awaiting metadata, across all routes.
    let replay_guard = crate::http::gateway_replay_guard::current_upstream_replay_guard();
    if replay_guard
        .as_ref()
        .is_some_and(UpstreamReplayGuard::is_blocked)
    {
        return Err(AsyncStreamRequestError::ReplayBlocked);
    }
    if !super::super::model_route_scheduler::take_transport_attempt() {
        return Err(AsyncStreamRequestError::AttemptBudgetExhausted);
    }
    let logical_body = logical_body.cloned();
    let capture = capture.map(|scope| (scope.trace_id.to_string(), scope.key_id.to_string()));
    let client = client.clone();
    let method = method.clone();
    let target_url = target_url.to_string();
    let request_path = request_path.to_string();
    let request_headers = request_headers.to_vec();
    let request_body = request_body.clone();
    let (meta_tx, meta_rx) = tokio::sync::oneshot::channel();
    let (body_tx, body_rx) = tokio::sync::mpsc::channel(128);
    let (cancel_tx, mut cancel_rx) = tokio::sync::oneshot::channel::<()>();
    // Construct this before awaiting headers so aborting during connect/send
    // drops the cancellation sender and cancels the network task too.
    let body = super::super::GatewayByteStream::from_receiver_with_cancel(body_rx, Some(cancel_tx));
    runtime::spawn_http_worker(async move {
        if let Some((trace_id, key_id)) = capture.as_ref() {
            super::super::super::capture_outbound_payload(
                super::super::super::OutboundPayloadContext { trace_id, key_id },
                method.as_str(),
                target_url.as_str(),
                "http",
                &request_headers,
                &request_body,
                logical_body.as_ref(),
            );
        }
        let mut builder = client.request(method, target_url);
        let send_timeout =
            super::super::support::deadline::send_timeout(request_deadline, is_stream);
        if !is_stream {
            if let Some(timeout) = send_timeout {
                builder = builder.timeout(timeout);
            }
        }
        for (name, value) in &request_headers {
            builder = builder.header(name, value);
        }
        if !request_body.is_empty() {
            builder = builder.body(request_body);
        }
        let response = tokio::select! {
            _ = &mut cancel_rx => return,
            result = send_request_for_response_headers(builder, send_timeout) => result,
        };
        match response {
            Ok(response) => {
                let status = response.status();
                let headers = response.headers().clone();
                let should_fast_close = is_stream
                    && should_fast_close_non_sse_error_stream(&request_path, status, &headers);
                if meta_tx.send(Ok((status, headers.clone()))).is_err() {
                    return;
                }
                if should_fast_close {
                    tokio::select! {
                        _ = &mut cancel_rx => {},
                        _ = fast_close_non_sse_error_stream(&request_path, status, &headers, response, body_tx) => {},
                    }
                    return;
                }
                let mut stream = response.bytes_stream();
                loop {
                    let item = tokio::select! {
                        _ = &mut cancel_rx => return,
                        item = stream.next() => item,
                    };
                    let (item, terminal) = match item {
                        Some(Ok(bytes)) => {
                            (super::super::GatewayByteStreamItem::Chunk(bytes), false)
                        }
                        Some(Err(err)) => (
                            super::super::GatewayByteStreamItem::Error(err.to_string()),
                            true,
                        ),
                        None => (super::super::GatewayByteStreamItem::Eof, true),
                    };
                    // Awaiting channel capacity propagates backpressure without
                    // occupying a runtime thread. Receiver drop unblocks send.
                    if body_tx.send(item).await.is_err() || terminal {
                        return;
                    }
                }
            }
            Err(err) => {
                let _ = meta_tx.send(Err(err));
            }
        }
    })?;
    let metadata = crate::http::gateway_request::with_response_cancellation(meta_rx)
        .await
        .map_err(|()| {
            AsyncStreamRequestError::WorkerUnavailable("downstream request cancelled".to_owned())
        })?;
    let result = match metadata {
        Ok(Ok((status, headers))) => Ok(super::super::GatewayStreamResponse::new(
            status, headers, body,
        )
        .classify_provider_rejection(request_deadline)
        .await),
        Ok(Err(err)) => Err(err),
        Err(_) => Err(AsyncStreamRequestError::ResponseMetadataUnavailable),
    };
    if result
        .as_ref()
        .is_err_and(|err| err.replay_safety() == TransportReplaySafety::Ambiguous)
    {
        if let Some(guard) = replay_guard {
            guard.block_after_ambiguous_delivery();
        }
    }
    result
}

/// 函数 `encode_request_body`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - request_path: 参数 request_path
/// - body: 参数 body
/// - compression: 参数 compression
/// - headers: 参数 headers
///
/// # 返回
/// 返回函数执行结果
fn encode_request_body(
    request_path: &str,
    body: &Bytes,
    compression: RequestCompression,
    headers: &mut Vec<(String, String)>,
) -> Bytes {
    if body.is_empty() || compression == RequestCompression::None {
        return body.clone();
    }
    if has_header(headers, "Content-Encoding") {
        log::warn!(
            "event=gateway_request_compression_skipped reason=content_encoding_exists path={}",
            request_path
        );
        return body.clone();
    }
    match compression {
        RequestCompression::None => body.clone(),
        RequestCompression::Zstd => {
            match zstd::stream::encode_all(std::io::Cursor::new(body.as_ref()), 3) {
                Ok(compressed) => {
                    let post_bytes = compressed.len();
                    headers.push(("Content-Encoding".to_string(), "zstd".to_string()));
                    log::info!(
                    "event=gateway_request_compressed path={} algorithm=zstd pre_bytes={} post_bytes={}",
                    request_path,
                    body.len(),
                    post_bytes
                );
                    Bytes::from(compressed)
                }
                Err(err) => {
                    log::warn!(
                        "event=gateway_request_compression_failed path={} algorithm=zstd err={}",
                        request_path,
                        err
                    );
                    body.clone()
                }
            }
        }
    }
}

/// 函数 `send_upstream_request`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - in super: 参数 in super
///
/// # 返回
/// 返回函数执行结果
pub(in super::super) async fn send_upstream_request(
    client: &reqwest::Client,
    method: &reqwest::Method,
    target_url: &str,
    request_deadline: Option<Instant>,
    request_ctx: UpstreamRequestContext<'_>,
    incoming_headers: &super::super::super::IncomingHeaderSnapshot,
    body: &Bytes,
    is_stream: bool,
    auth_token: &str,
    account: &Account,
    strip_session_affinity: bool,
) -> Result<GatewayUpstreamResponse, String> {
    send_upstream_request_with_compression_override(
        client,
        method,
        target_url,
        request_deadline,
        request_ctx,
        incoming_headers,
        body,
        is_stream,
        auth_token,
        account,
        strip_session_affinity,
        false,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub(in super::super) async fn send_upstream_request_without_session_headers(
    client: &reqwest::Client,
    method: &reqwest::Method,
    target_url: &str,
    request_deadline: Option<Instant>,
    request_ctx: UpstreamRequestContext<'_>,
    incoming_headers: &super::super::super::IncomingHeaderSnapshot,
    body: &Bytes,
    is_stream: bool,
    auth_token: &str,
    account: &Account,
) -> Result<GatewayUpstreamResponse, String> {
    // This is the existing same-account 400 compatibility attempt. Repeating
    // zstd would leave an encoding-related rejection unchanged after stripping
    // session headers. Keep the exact JSON/history and try plain transport once.
    send_upstream_request_with_compression_override(
        client,
        method,
        target_url,
        request_deadline,
        request_ctx,
        incoming_headers,
        body,
        is_stream,
        auth_token,
        account,
        true,
        true,
        Some(RequestCompression::None),
    )
    .await
}

/// 函数 `send_upstream_request_without_compression`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-04
///
/// # 参数
/// - in super: 参数 in super
///
/// # 返回
/// 返回函数执行结果
pub(in super::super) async fn send_upstream_request_without_compression(
    client: &reqwest::Client,
    method: &reqwest::Method,
    target_url: &str,
    request_deadline: Option<Instant>,
    request_ctx: UpstreamRequestContext<'_>,
    incoming_headers: &super::super::super::IncomingHeaderSnapshot,
    body: &Bytes,
    is_stream: bool,
    auth_token: &str,
    account: &Account,
    strip_session_affinity: bool,
) -> Result<GatewayUpstreamResponse, String> {
    send_upstream_request_with_compression_override(
        client,
        method,
        target_url,
        request_deadline,
        request_ctx,
        incoming_headers,
        body,
        is_stream,
        auth_token,
        account,
        strip_session_affinity,
        false,
        Some(RequestCompression::None),
    )
    .await
}

/// 函数 `send_upstream_request_with_compression_override`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-04
///
/// # 参数
/// - compression_override: 参数 compression_override
///
/// # 返回
/// 返回函数执行结果
async fn send_upstream_request_with_compression_override(
    client: &reqwest::Client,
    method: &reqwest::Method,
    target_url: &str,
    request_deadline: Option<Instant>,
    request_ctx: UpstreamRequestContext<'_>,
    incoming_headers: &super::super::super::IncomingHeaderSnapshot,
    body: &Bytes,
    is_stream: bool,
    auth_token: &str,
    account: &Account,
    strip_session_affinity: bool,
    drop_session_headers: bool,
    compression_override: Option<RequestCompression>,
) -> Result<GatewayUpstreamResponse, String> {
    if request_ctx.replay_is_blocked() {
        return Err(AMBIGUOUS_UPSTREAM_DELIVERY_MESSAGE.to_owned());
    }
    let attempt_started_at = Instant::now();
    let is_compact_request = is_compact_request_path(request_ctx.request_path);
    let chatgpt_account_header = resolve_chatgpt_account_header(account, target_url);
    let body_for_transport = if is_compact_request {
        strip_compact_service_tier_for_transport(body, chatgpt_account_header.is_some())
    } else {
        body.clone()
    };
    let reviewer = incoming_headers.guardian_reviewer();
    let body_for_transport = if reviewer {
        crate::gateway::codex_routing::reviewer_body(target_url, &body_for_transport)
            .map(Bytes::from)
            .unwrap_or(body_for_transport)
    } else {
        body_for_transport
    };
    let prompt_cache_key = extract_prompt_cache_key(body_for_transport.as_ref());
    let request_affinity = super::super::super::session_affinity::derive_outgoing_session_affinity(
        incoming_headers.session_id(),
        incoming_headers.client_request_id(),
        incoming_headers.turn_state(),
        incoming_headers.conversation_id(),
    );
    let account_id = account
        .chatgpt_account_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .or_else(|| {
            account
                .workspace_id
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
        });
    let gemini_codex_compat = is_gemini_codex_compat(
        request_ctx.protocol_type,
        request_ctx.request_path,
        target_url,
    );
    super::super::super::session_affinity::log_outgoing_session_affinity(
        request_ctx.request_path,
        account_id,
        incoming_headers.session_id(),
        incoming_headers.client_request_id(),
        incoming_headers.turn_state(),
        incoming_headers.conversation_id(),
        prompt_cache_key.as_deref(),
        request_affinity,
        strip_session_affinity,
    );
    let mut upstream_headers = if is_compact_request {
        let installation_id = if gemini_codex_compat {
            None
        } else {
            super::super::header_profile::resolve_codex_installation_id(
                incoming_headers.codex_installation_id(),
            )
        };
        let header_input = super::super::header_profile::CodexCompactUpstreamHeaderInput {
            auth_token,
            is_fedramp: request_ctx.is_fedramp,
            chatgpt_account_id: chatgpt_account_header,
            installation_id: installation_id.as_deref(),
            incoming_user_agent: incoming_headers.user_agent(),
            incoming_originator: incoming_headers.originator(),
            preserve_client_identity: should_preserve_client_identity(request_ctx.protocol_type),
            incoming_session_id: if gemini_codex_compat {
                incoming_headers.session_id()
            } else {
                request_affinity.incoming_session_id
            },
            thread_id: if gemini_codex_compat {
                None
            } else {
                request_affinity.fallback_session_id
            },
            incoming_window_id: if gemini_codex_compat {
                None
            } else {
                incoming_headers.window_id()
            },
            incoming_subagent: if gemini_codex_compat {
                None
            } else {
                incoming_headers.subagent()
            },
            incoming_parent_thread_id: if gemini_codex_compat {
                None
            } else {
                incoming_headers.parent_thread_id()
            },
            incoming_oai_attestation: incoming_headers.oai_attestation(),
            passthrough_codex_headers: incoming_headers.passthrough_codex_headers(),
            fallback_session_id: if gemini_codex_compat {
                None
            } else {
                request_affinity.fallback_session_id
            },
            strip_session_affinity,
            has_body: !body_for_transport.is_empty(),
        };
        super::super::header_profile::build_codex_compact_upstream_headers(header_input)
    } else {
        let header_input = super::super::header_profile::CodexUpstreamHeaderInput {
            auth_token,
            is_fedramp: request_ctx.is_fedramp,
            chatgpt_account_id: chatgpt_account_header,
            incoming_user_agent: incoming_headers.user_agent(),
            incoming_originator: incoming_headers.originator(),
            preserve_client_identity: should_preserve_client_identity(request_ctx.protocol_type),
            incoming_session_id: if gemini_codex_compat {
                incoming_headers.session_id()
            } else {
                request_affinity.incoming_session_id
            },
            incoming_window_id: if gemini_codex_compat {
                None
            } else {
                incoming_headers.window_id()
            },
            incoming_client_request_id: if gemini_codex_compat {
                incoming_headers.client_request_id()
            } else {
                request_affinity.incoming_client_request_id
            },
            incoming_subagent: if gemini_codex_compat {
                None
            } else {
                incoming_headers.subagent()
            },
            incoming_beta_features: incoming_headers.beta_features(),
            incoming_turn_metadata: incoming_headers.turn_metadata(),
            incoming_parent_thread_id: if gemini_codex_compat {
                None
            } else {
                incoming_headers.parent_thread_id()
            },
            incoming_responsesapi_include_timing_metrics: incoming_headers
                .responsesapi_include_timing_metrics(),
            incoming_inference_call_id: incoming_headers.codex_inference_call_id(),
            incoming_oai_attestation: incoming_headers.oai_attestation(),
            passthrough_codex_headers: incoming_headers.passthrough_codex_headers(),
            fallback_session_id: if gemini_codex_compat {
                None
            } else {
                request_affinity.fallback_session_id
            },
            incoming_turn_state: if gemini_codex_compat {
                None
            } else {
                request_affinity.incoming_turn_state
            },
            include_turn_state: !gemini_codex_compat,
            strip_session_affinity,
            has_body: !body_for_transport.is_empty(),
        };
        super::super::header_profile::build_codex_upstream_headers(header_input)
    };
    apply_final_upstream_header_policy(
        &mut upstream_headers,
        gemini_codex_compat,
        incoming_headers.originator(),
        drop_session_headers,
    );
    super::super::header_profile::apply_codex_target_accept_header(
        &mut upstream_headers,
        target_url,
    );
    if should_force_connection_close(target_url) {
        // 中文注释：本地 loopback mock/代理更容易复用到脏 keep-alive 连接；
        // 对 localhost/127.0.0.1 强制 close，避免请求落到已失效连接。
        force_connection_close(&mut upstream_headers);
    }
    if let Some((name, value)) =
        crate::gateway::codex_routing::routing_header(target_url, &body_for_transport, reviewer)
    {
        upstream_headers.push((name.into(), value));
    }
    let upstream_headers_uncompressed = upstream_headers.clone();
    let request_compression = compression_override.unwrap_or_else(|| {
        resolve_request_compression(
            request_ctx.protocol_type,
            target_url,
            request_ctx.request_path,
            is_stream,
        )
    });
    let body_for_request = encode_request_body(
        request_ctx.request_path,
        &body_for_transport,
        request_compression,
        &mut upstream_headers,
    );
    // HTTP headers, body delivery and retries are asynchronous for both JSON
    // and SSE. Only streaming requests may opt in to the WebSocket transport.
    let use_websocket_upstream = is_stream
        && should_wrap_upstream_as_stream_response(request_ctx.request_path, is_stream)
        && should_use_websocket_upstream(target_url);

    // Try WebSocket path first (when enabled). On handshake failure return None so
    // the caller falls through to the full HTTP async-stream retry logic below.
    let ws_early_result: Option<GatewayUpstreamResponse> = if use_websocket_upstream {
        // Always pass the *uncompressed* body and headers to the WebSocket path.
        // chatgpt.com's WebSocket endpoint expects a JSON (UTF-8) body; a
        // zstd/gzip-compressed body would fail UTF-8 validation and fall back.
        match send_websocket_upstream_request_with_capture(
            target_url,
            account.id.as_str(),
            request_deadline,
            upstream_headers_uncompressed.as_slice(),
            &body_for_transport,
            request_ctx.capture,
        )
        .await
        {
            Ok(resp) => Some(GatewayUpstreamResponse::Stream(resp)),
            Err(ws_err) => {
                // Redact query/fragment from the URL to avoid leaking sensitive
                // parameters in transport logs.
                let redacted_url = reqwest::Url::parse(target_url)
                    .map(|mut u| {
                        u.set_query(None);
                        u.set_fragment(None);
                        u.to_string()
                    })
                    .unwrap_or_else(|_| "<unparseable url>".to_string());
                if ws_err == WEBSOCKET_UPSTREAM_COOLDOWN_ERROR {
                    log::info!(
                        "event=gateway_websocket_upstream_cooldown_to_http path={} account_id={} target_url={}",
                        request_ctx.request_path,
                        account.id,
                        redacted_url
                    );
                } else {
                    log::warn!(
                        "event=gateway_websocket_upstream_fallback_to_http path={} account_id={} target_url={} err={}",
                        request_ctx.request_path,
                        account.id,
                        redacted_url,
                        ws_err
                    );
                }
                None // fall through to the full HTTP async-stream retry below
            }
        }
    } else {
        None
    };

    let result = if let Some(r) = ws_early_result {
        Ok(r)
    } else {
        match send_stream_request_with_capture(
            client,
            method,
            target_url,
            request_ctx.request_path,
            request_deadline,
            upstream_headers.as_slice(),
            &body_for_request,
            is_stream,
            request_ctx.capture,
            Some(&body_for_transport),
        )
        .await
        {
            Ok(resp) => Ok(GatewayUpstreamResponse::Stream(resp)),
            Err(first_err) if !first_err.can_retry_connect() => {
                Err(first_err.error_for_request(request_ctx))
            }
            Err(first_err) => {
                // A failed connect never submitted the body. Only that failure
                // may recover with another client or compression setting.
                let fresh_async = match super::super::super::fresh_async_upstream_client_for_account(
                    account.id.as_str(),
                ) {
                    Ok(client) => client,
                    Err(err) => return Err(err),
                };
                if should_retry_transport_without_compression(
                    target_url,
                    request_ctx.request_path,
                    is_stream,
                    request_compression,
                ) {
                    log::warn!(
                        "event=gateway_transport_retry_without_compression path={} account_id={} target_url={} first_err={}",
                        request_ctx.request_path,
                        account.id,
                        target_url,
                        first_err
                    );
                    match send_stream_request_with_capture(
                        &fresh_async,
                        method,
                        target_url,
                        request_ctx.request_path,
                        request_deadline,
                        upstream_headers_uncompressed.as_slice(),
                        &body_for_transport,
                        is_stream,
                        request_ctx.capture,
                        None,
                    )
                    .await
                    {
                        Ok(resp) => {
                            log::warn!(
                                "event=gateway_transport_retry_without_compression_succeeded path={} account_id={} target_url={}",
                                request_ctx.request_path,
                                account.id,
                                target_url
                            );
                            Ok(GatewayUpstreamResponse::Stream(resp))
                        }
                        Err(second_err) => {
                            log::warn!(
                                "event=gateway_transport_retry_without_compression_failed path={} account_id={} target_url={} first_err={} retry_err={}",
                                request_ctx.request_path,
                                account.id,
                                target_url,
                                first_err,
                                second_err
                            );
                            Err(second_err.error_for_request(request_ctx))
                        }
                    }
                } else {
                    match send_stream_request_with_capture(
                        &fresh_async,
                        method,
                        target_url,
                        request_ctx.request_path,
                        request_deadline,
                        upstream_headers.as_slice(),
                        &body_for_request,
                        is_stream,
                        request_ctx.capture,
                        Some(&body_for_transport),
                    )
                    .await
                    {
                        Ok(resp) => {
                            log::info!(
                                "event=gateway_transport_retry_with_fresh_client_succeeded path={} account_id={} target_url={}",
                                request_ctx.request_path,
                                account.id,
                                target_url
                            );
                            Ok(GatewayUpstreamResponse::Stream(resp))
                        }
                        Err(second_err) => {
                            log::warn!(
                                "event=gateway_transport_retry_with_fresh_client_failed path={} account_id={} target_url={} first_err={} retry_err={}",
                                request_ctx.request_path,
                                account.id,
                                target_url,
                                first_err,
                                second_err
                            );
                            Err(second_err.error_for_request(request_ctx))
                        }
                    }
                }
            }
        }
    };
    let duration_ms = super::super::super::duration_to_millis(attempt_started_at.elapsed());
    super::super::super::metrics::record_gateway_upstream_attempt(duration_ms, result.is_err());
    result
}

fn is_chatgpt_target_url(target_url: &str) -> bool {
    // Parse the URL and validate the host to avoid substring-match vulnerabilities
    // (e.g. "evilchatgpt.com" would incorrectly match a plain contains() check).
    match reqwest::Url::parse(target_url) {
        Ok(url) => {
            let host = url.host_str().unwrap_or("");
            host == "chatgpt.com" || host.ends_with(".chatgpt.com")
        }
        Err(_) => false,
    }
}

fn should_use_websocket_upstream(target_url: &str) -> bool {
    if !super::super::super::runtime_config::use_websocket_upstream() {
        return false;
    }
    is_chatgpt_target_url(target_url)
}

fn websocket_handshake_timeout(request_deadline: Option<Instant>) -> Duration {
    let connect_timeout = super::super::super::runtime_config::current_upstream_connect_timeout()
        .max(Duration::from_secs(1));
    match request_deadline {
        Some(deadline) => deadline
            .saturating_duration_since(Instant::now())
            .max(Duration::from_secs(1))
            .min(connect_timeout),
        None => connect_timeout,
    }
}

fn build_websocket_upstream_request(
    ws_url: &str,
    request_headers: &[(String, String)],
) -> Result<tokio_tungstenite::tungstenite::handshake::client::Request, String> {
    let mut request = ws_url
        .into_client_request()
        .map_err(|err| format!("failed to build WS request: {err}"))?;
    let headers = request.headers_mut();
    for (name, value) in request_headers.iter() {
        let name_lower = name.to_ascii_lowercase();
        if should_skip_websocket_upstream_header(name_lower.as_str()) {
            continue;
        }
        insert_websocket_upstream_header(headers, name.as_str(), value.as_str())?;
    }
    insert_websocket_upstream_header(headers, "OpenAI-Beta", "responses_websockets=2026-02-06")?;
    Ok(request)
}

fn should_skip_websocket_upstream_header(name_lower: &str) -> bool {
    matches!(
        name_lower,
        "connection"
            | "content-encoding"
            | "content-length"
            | "content-type"
            | "host"
            | "sec-websocket-extensions"
            | "sec-websocket-key"
            | "sec-websocket-protocol"
            | "sec-websocket-version"
            | "transfer-encoding"
            | "upgrade"
    )
}

fn insert_websocket_upstream_header(
    headers: &mut WsHeaderMap,
    name: &str,
    value: &str,
) -> Result<(), String> {
    let header_name = WsHeaderName::from_bytes(name.as_bytes())
        .map_err(|err| format!("invalid WS request header name {name}: {err}"))?;
    let header_value = WsHeaderValue::from_str(value)
        .map_err(|err| format!("invalid WS request header value for {name}: {err}"))?;
    headers.insert(header_name, header_value);
    Ok(())
}

fn is_websocket_upstream_terminal_text(text: &str) -> bool {
    matches!(
        websocket_upstream_event_type(text)
            .as_deref()
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "response.completed" | "response.failed" | "response.incomplete" | "error"
    )
}

fn websocket_upstream_event_type(text: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .and_then(|value| {
            value
                .get("type")
                .and_then(serde_json::Value::as_str)
                .map(|event_type| event_type.trim().to_string())
        })
}

fn is_websocket_upstream_connection_limit_text(text: &str) -> bool {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return false;
    };
    let error_code = value
        .get("error")
        .and_then(|error| error.get("code"))
        .and_then(serde_json::Value::as_str);
    let error_message = value
        .get("error")
        .and_then(|error| error.get("message"))
        .and_then(serde_json::Value::as_str);
    error_code.is_some_and(|code| code.eq_ignore_ascii_case("websocket_connection_limit_reached"))
        || error_message.is_some_and(|message| {
            message
                .to_ascii_lowercase()
                .contains("responses websocket connection limit reached")
        })
}

fn is_websocket_upstream_transport_healthy_terminal_text(text: &str) -> bool {
    is_websocket_upstream_completed_text(text) && !is_websocket_upstream_connection_limit_text(text)
}

fn websocket_upstream_sse_event(text: &str) -> String {
    match websocket_upstream_event_type(text) {
        Some(event_type) if !event_type.is_empty() => {
            format!("event: {event_type}\ndata: {text}\n\n")
        }
        _ => format!("data: {text}\n\n"),
    }
}

fn is_websocket_upstream_completed_text(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .and_then(|value| {
            value
                .get("type")
                .and_then(serde_json::Value::as_str)
                .map(|event_type| event_type.eq_ignore_ascii_case("response.completed"))
        })
        .unwrap_or(false)
}

fn websocket_upstream_request_text_from_http_body(
    request_body: &Bytes,
) -> Result<Option<String>, String> {
    if request_body.is_empty() {
        return Ok(None);
    }

    let mut request: crate::http::codex_source::ResponseCreateWsRequest =
        serde_json::from_slice(request_body.as_ref()).map_err(|err| {
            format!("request body is not a valid WebSocket response.create payload: {err}")
        })?;
    // The bridge consumes streamed upstream events even when the HTTP caller
    // requests a non-streaming response; downstream conversion aggregates them.
    // Official Codex includes this flag in its response.create frames as well.
    request.stream = true;
    request.extra.remove("background");
    serde_json::to_string(&crate::http::codex_source::ResponsesWsRequest::ResponseCreate(request))
        .map(Some)
        .map_err(|err| format!("serialize WebSocket response.create payload failed: {err}"))
}

#[cfg(test)]
async fn send_websocket_upstream_request(
    target_url: &str,
    account_id: &str,
    request_deadline: Option<Instant>,
    request_headers: &[(String, String)],
    request_body: &Bytes,
) -> Result<super::super::GatewayStreamResponse, String> {
    send_websocket_upstream_request_with_capture(
        target_url,
        account_id,
        request_deadline,
        request_headers,
        request_body,
        None,
    )
    .await
}

async fn send_websocket_upstream_request_with_capture(
    target_url: &str,
    account_id: &str,
    request_deadline: Option<Instant>,
    request_headers: &[(String, String)],
    request_body: &Bytes,
    capture: Option<super::super::super::OutboundPayloadContext<'_>>,
) -> Result<super::super::GatewayStreamResponse, String> {
    let body_text = websocket_upstream_request_text_from_http_body(request_body)?;
    if !super::super::model_route_scheduler::take_transport_attempt() {
        return Err("model route attempt budget exhausted".to_owned());
    }
    let capture = capture.map(|scope| (scope.trace_id.to_string(), scope.key_id.to_string()));

    let ws_url = if target_url.starts_with("https://") {
        format!("wss://{}", &target_url["https://".len()..])
    } else if target_url.starts_with("http://") {
        format!("ws://{}", &target_url["http://".len()..])
    } else {
        target_url.to_string()
    };
    let Some(recovery_lease) =
        WebsocketUpstreamRecoveryLease::try_acquire(account_id, ws_url.as_str())
    else {
        return Err(WEBSOCKET_UPSTREAM_COOLDOWN_ERROR.to_string());
    };
    let request_headers = request_headers.to_vec();
    let account_id = account_id.to_owned();
    let proxy_url =
        super::super::super::current_websocket_proxy_url_for_account(&account_id, ws_url.as_str())?;
    let handshake_timeout = websocket_handshake_timeout(request_deadline);

    let (meta_tx, meta_rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    // Handshake success can race the caller's timeout. Do not send until the
    // caller has committed to WS and can no longer fall through to HTTP.
    let (commit_tx, commit_rx) = tokio::sync::oneshot::channel::<()>();
    let (body_tx, body_rx) = tokio::sync::mpsc::channel::<super::super::GatewayByteStreamItem>(128);
    let (cancel_tx, mut cancel_rx) = tokio::sync::oneshot::channel::<()>();

    runtime::spawn_http_worker(async move {
        let mut recovery_lease = recovery_lease;
            use futures_util::SinkExt;
            use tokio_tungstenite::tungstenite::Message;

            let mut req = match build_websocket_upstream_request(ws_url.as_str(), &request_headers) {
                Ok(request) => request,
                Err(err) => {
                    let _ = meta_tx.send(Err(err));
                    return;
                }
            };

            let scope = capture.as_ref().and_then(|(_, key_id)| {
                crate::gateway::codex_routing::Scope::prepare(
                    &ws_url,
                    key_id,
                    &account_id,
                    req.headers_mut(),
                    body_text.as_deref()?.as_bytes(),
                )
            });
            let connect_result = tokio::select! {
            _ = &mut cancel_rx => return,
            result = tokio::time::timeout(
                handshake_timeout,
                crate::http::responses_websocket::connect_upstream_websocket_request(
                    req,
                    ws_url.as_str(),
                    proxy_url.as_deref(),
                ),
            ) => result,
        };
        match connect_result {
                Err(_) => {
                    let _ = meta_tx.send(Err("WebSocket connect timed out".to_string()));
                }
                Ok(Err(e)) => {
                    let _ = meta_tx.send(Err(format!("WebSocket connect failed: {e}")));
                }
                Ok(Ok((mut ws_stream, handshake))) => {
                    // Only pre-send errors can fall through to the HTTP transport.
                    let limit = crate::http::responses_websocket::upstream_message_limit(&handshake);
                    if body_text.as_ref().is_some_and(|text| limit.is_some_and(|n| text.len() > n)) {
                        recovery_lease.mark_completed();
                        let _ = meta_tx.send(Err("WebSocket message too large before send".into()));
                        return;
                    }
                    let routing_pin = scope.and_then(|scope| scope.capture(handshake.headers()));
                    let mut received_text = false;
                    if meta_tx.send(Ok(())).is_err() || commit_rx.await.is_err() {
                        return;
                    }
                    let mut heartbeat = tokio::time::interval_at(
                        tokio::time::Instant::now() + WEBSOCKET_UPSTREAM_HEARTBEAT_INTERVAL,
                        WEBSOCKET_UPSTREAM_HEARTBEAT_INTERVAL,
                    );
                    // body_text is the final WebSocket response.create frame.
                    if let Some(text) = body_text {
                        // The request log shares the frame buffer with the send.
                        let frame = tokio_tungstenite::tungstenite::Utf8Bytes::from(text);
                        if let Some((trace_id, key_id)) = capture.as_ref() {
                            let sent_body = Bytes::from(frame.clone());
                            super::super::super::capture_outbound_payload(
                                super::super::super::OutboundPayloadContext { trace_id, key_id },
                                "WS",
                                ws_url.as_str(),
                                "websocket",
                                &request_headers,
                                &sent_body,
                                None,
                            );
                        }
                        let send_result = tokio::select! {
                            _ = &mut cancel_rx => return,
                            result = ws_stream.send(Message::Text(frame)) => result,
                        };
                        if let Err(e) = send_result {
                            let _ = body_tx.send(super::super::GatewayByteStreamItem::Error(
                                format!("WebSocket send error: {e}"),
                            )).await;
                            return;
                        }
                    }
                    loop {
                        // Apply the remaining deadline to each WebSocket read so the
                        // asynchronous task cannot outlive the request deadline and leak.
                        let next_msg = match request_deadline {
                            Some(d) => {
                                let remaining = d
                                    .saturating_duration_since(Instant::now())
                                    .max(Duration::from_millis(100));
                                let read_result = tokio::select! {
                                    _ = &mut cancel_rx => return,
                                    _ = heartbeat.tick() => {
                                        if let Err(err) = ws_stream
                                            .send(Message::Ping(Vec::new().into()))
                                            .await
                                        {
                                            let _ = body_tx.send(
                                                super::super::GatewayByteStreamItem::Error(
                                                    format!("WebSocket heartbeat send error: {err}"),
                                                ),
                                            ).await;
                                            return;
                                        }
                                        continue;
                                    }
                                    result = tokio::time::timeout(remaining, ws_stream.next()) => result,
                                };
                                match read_result {
                                    Ok(m) => m,
                                    Err(_) => {
                                        let _ = body_tx.send(
                                            super::super::GatewayByteStreamItem::Error(
                                                "WebSocket read deadline exceeded".to_string(),
                                            ),
                                        ).await;
                                        return;
                                    }
                                }
                            }
                            None => tokio::select! {
                                _ = &mut cancel_rx => return,
                                _ = heartbeat.tick() => {
                                    if let Err(err) = ws_stream
                                        .send(Message::Ping(Vec::new().into()))
                                        .await
                                    {
                                        let _ = body_tx.send(
                                            super::super::GatewayByteStreamItem::Error(
                                                format!("WebSocket heartbeat send error: {err}"),
                                            ),
                                        ).await;
                                        return;
                                    }
                                    continue;
                                }
                                message = ws_stream.next() => message,
                            },
                        };
                        match next_msg {
                            None => {
                                let _ = body_tx.send(super::super::GatewayByteStreamItem::Eof).await;
                                return;
                            }
                            Some(Err(e)) => {
                                let _ = body_tx.send(super::super::GatewayByteStreamItem::Error(
                                    format!("WebSocket receive error: {e}"),
                                )).await;
                                return;
                            }
                            Some(Ok(Message::Text(text))) => {
                                if let Some(pin) = &routing_pin {
                                    pin.observe(&text);
                                }
                                received_text = true;
                                let sse = websocket_upstream_sse_event(text.as_ref());
                                if body_tx
                                    .send(super::super::GatewayByteStreamItem::Chunk(Bytes::from(
                                        sse.into_bytes(),
                                    ))).await
                                    .is_err()
                                {
                                    return;
                                }
                                if is_websocket_upstream_transport_healthy_terminal_text(text.as_ref()) {
                                    recovery_lease.mark_completed();
                                }
                                if is_websocket_upstream_terminal_text(text.as_ref()) {
                                    let _ = body_tx.send(super::super::GatewayByteStreamItem::Eof).await;
                                    return;
                                }
                            }
                            Some(Ok(Message::Ping(payload))) => {
                                let _ = ws_stream.send(Message::Pong(payload)).await;
                            }
                            Some(Ok(Message::Close(Some(frame)))) if u16::from(frame.code) == 1009 => {
                                // A submitted request may already have run. Surface a terminal
                                // event through the stream, never turn it into a connect failure.
                                let event = if received_text {
                                    r#"{"type":"error","status":502,"error":{"code":"upstream_closed","message":"WebSocket closed with 1009 after response began"}}"#
                                } else {
                                    r#"{"type":"error","status":413,"error":{"code":"websocket_message_too_large","message":"upstream WebSocket message too large"}}"#
                                };
                                let _ = body_tx.send(super::super::GatewayByteStreamItem::Chunk(Bytes::from(websocket_upstream_sse_event(event)))).await;
                                let _ = body_tx.send(super::super::GatewayByteStreamItem::Eof).await;
                                return;
                            }
                            Some(Ok(Message::Close(_))) => {
                                let _ = body_tx.send(super::super::GatewayByteStreamItem::Eof).await;
                                return;
                            }
                            Some(Ok(_)) => {}
                        }
                    }
                }
            }
    }).map_err(|err| err.to_string())?;

    // recv_timeout gives the task a small grace window beyond handshake_timeout to
    // deliver its meta result before we declare the operation hung.
    let metadata_timeout = if super::super::model_route_scheduler::is_scheduled_request() {
        request_deadline.map_or(handshake_timeout + Duration::from_secs(5), |deadline| {
            deadline
                .saturating_duration_since(Instant::now())
                .min(handshake_timeout + Duration::from_secs(5))
        })
    } else {
        handshake_timeout + Duration::from_secs(5)
    };
    let metadata = crate::http::gateway_request::with_response_cancellation(tokio::time::timeout(
        metadata_timeout,
        meta_rx,
    ))
    .await;
    match metadata {
        Ok(Ok(Ok(Ok(())))) => {
            commit_tx
                .send(())
                .map_err(|_| "WebSocket worker stopped before send".to_string())?;
            let mut headers = reqwest::header::HeaderMap::new();
            headers.insert(
                reqwest::header::CONTENT_TYPE,
                reqwest::header::HeaderValue::from_static("text/event-stream"),
            );
            Ok(super::super::GatewayStreamResponse::new(
                reqwest::StatusCode::OK,
                headers,
                super::super::GatewayByteStream::from_receiver_with_cancel(
                    body_rx,
                    Some(cancel_tx),
                ),
            ))
        }
        Ok(Ok(Ok(Err(err)))) => Err(err),
        _ => Err("WebSocket upstream handshake timed out or task terminated".to_string()),
    }
}

#[cfg(test)]
#[path = "transport_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "transport_replay_tests.rs"]
mod transport_replay_tests;
