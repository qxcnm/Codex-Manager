use super::*;
use axum::extract::State as AxumState;
use codexmanager_core::storage::{AggregateApi, ModelRouteV2};
use serde_json::{json, Value};
use std::sync::atomic::AtomicUsize;
use std::sync::Arc;

type ClientSocket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
const PLATFORM_KEY: &str = "platform_key_ws_http_bridge";

struct Capture {
    method: String,
    path: String,
    body: Value,
}

struct MockState {
    protocol: &'static str,
    mode: &'static str,
    calls: AtomicUsize,
    dropped: Arc<AtomicUsize>,
    capture: tokio::sync::mpsc::UnboundedSender<Capture>,
}

fn sse(events: Vec<Value>) -> String {
    events
        .iter()
        .map(|event| {
            format!(
                "event: {}\rdata: {event}\r\r",
                event["type"].as_str().unwrap()
            )
        })
        .collect()
}

fn response_events(round: usize, tools: bool) -> Vec<Value> {
    let response_id = format!("resp_bridge_{round}");
    let item = if tools {
        json!({"id":"fc_bridge", "type":"function_call", "status":"completed", "call_id":"call_ws_lookup", "name":"lookup", "arguments":"{\"city\":\"上海\"}"})
    } else {
        json!({"id":format!("msg_bridge_{round}"), "type":"message", "role":"assistant", "status":"completed", "content":[{"type":"output_text","text":"桥接成功","annotations":[]}]})
    };
    let mut events = vec![
        json!({"type":"response.created", "response":{"id":response_id,"status":"in_progress"}}),
    ];
    if !tools {
        events.push(json!({"type":"response.output_text.delta", "item_id":format!("msg_bridge_{round}"), "output_index":0, "content_index":0, "delta":"桥接成功"}));
    }
    events.push(json!({"type":"response.output_item.done", "output_index":0,"item":item}));
    events.push(json!({"type":"response.completed", "response":{"id":response_id,"status":"completed","output":[item],"usage":{"input_tokens":10,"output_tokens":2,"total_tokens":12}}}));
    events
}

fn streamed_tool_items() -> [Value; 3] {
    [
        json!({"type":"reasoning","id":"rs_bridge","summary":[],"status":"completed"}),
        json!({"type":"function_call","id":"fc_bridge","call_id":"call_ws_lookup",
            "name":"lookup","arguments":"{}","status":"completed"}),
        json!({"type":"custom_tool_call","id":"ctc_bridge","call_id":"call_ws_format",
            "name":"format","input":"weather","status":"completed"}),
    ]
}

fn chat_sse(round: usize, tools: bool) -> String {
    let delta = if tools {
        json!({"role":"assistant","tool_calls":[{"index":0,"id":"call_ws_lookup","type":"function","function":{"name":"lookup","arguments":"{\"city\":\"上海\"}"}}]})
    } else {
        json!({"role":"assistant","content":"桥接成功"})
    };
    let mut output = String::new();
    for event in [
        json!({"id":format!("chatcmpl_bridge_{round}"),"object":"chat.completion.chunk","model":"mock-model","choices":[{"index":0,"delta":delta,"finish_reason":null}]}),
        json!({"id":format!("chatcmpl_bridge_{round}"),"object":"chat.completion.chunk","model":"mock-model","choices":[{"index":0,"delta":{},"finish_reason":if tools {"tool_calls"} else {"stop"}}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}),
    ] {
        output.push_str(&format!("data: {event}\n\n"));
    }
    output.push_str("data: [DONE]\n\n");
    output
}

fn messages_sse(round: usize, tools: bool) -> String {
    let block = if tools {
        json!({"type":"tool_use","id":"call_ws_lookup","name":"lookup","input":{}})
    } else {
        json!({"type":"text","text":""})
    };
    let delta = if tools {
        json!({"type":"input_json_delta","partial_json":"{\"city\":\"上海\"}"})
    } else {
        json!({"type":"text_delta","text":"桥接成功"})
    };
    sse(vec![
        json!({"type":"message_start","message":{"id":format!("msg_anthropic_{round}"),"type":"message","role":"assistant","model":"mock-model","content":[],"usage":{"input_tokens":10,"output_tokens":0}}}),
        json!({"type":"content_block_start","index":0,"content_block":block}),
        json!({"type":"content_block_delta","index":0,"delta":delta}),
        json!({"type":"content_block_stop","index":0}),
        json!({"type":"message_delta","delta":{"stop_reason":if tools {"tool_use"} else {"end_turn"}},"usage":{"output_tokens":2}}),
        json!({"type":"message_stop"}),
    ])
}

struct DropSignal(Arc<AtomicUsize>);
impl Drop for DropSignal {
    fn drop(&mut self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

async fn mock_http(
    AxumState(state): AxumState<Arc<MockState>>,
    request: HttpRequest<Body>,
) -> axum::response::Response {
    let (parts, body) = request.into_parts();
    let body = to_bytes(body, 1024 * 1024).await.unwrap();
    let body = if parts
        .headers
        .get("content-encoding")
        .and_then(|value| value.to_str().ok())
        == Some("zstd")
    {
        zstd::stream::decode_all(body.as_ref()).unwrap()
    } else {
        body.to_vec()
    };
    let _ = state.capture.send(Capture {
        method: parts.method.to_string(),
        path: parts.uri.path().to_string(),
        body: serde_json::from_slice(&body).unwrap(),
    });
    let round = state.calls.fetch_add(1, Ordering::SeqCst) + 1;
    if state.mode == "scheduled" && round % 2 == 1 {
        return axum::response::Response::builder()
            .status(503)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"error":{"message":"scheduled first branch unavailable"}}"#,
            ))
            .unwrap();
    }
    let tools = state.mode == "tools" && round == 1;
    let payload = if state.mode == "failed" {
        sse(vec![
            json!({"type":"response.failed","response":{"id":"resp_failed","status":"failed","error":{"code":"mock_failure","message":"mock failed"},"output":[]}}),
        ])
    } else if state.mode == "failed_after_tool" {
        sse(vec![
            json!({"type":"response.output_item.done","output_index":0,"item":streamed_tool_items()[1]}),
            json!({"type":"response.failed","response":{"id":"resp_failed","status":"failed",
                "error":{"code":"upstream_stream_read_error","message":"stream interrupted"},"output":[]}}),
        ])
    } else if state.mode == "reordered_tools" {
        let [reasoning, call, _] = streamed_tool_items();
        sse(vec![
            json!({"type":"response.output_item.done","output_index":1,"item":call}),
            json!({"type":"response.output_item.done","output_index":0,"item":reasoning}),
            json!({"type":"response.output_item.done","output_index":1,"item":call}),
            json!({"type":"response.completed","response":{"id":"resp_tools","status":"completed","output":[]}}),
        ])
    } else if state.mode == "empty_output" && round == 1 {
        let mut events = vec![
            json!({"type":"response.created","response":{"id":"resp_bridge_1","status":"in_progress"}}),
        ];
        for (index, item) in streamed_tool_items().into_iter().enumerate() {
            events
                .push(json!({"type":"response.output_item.done","output_index":index,"item":item}));
        }
        events.push(json!({"type":"response.completed","response":{
            "id":"resp_bridge_1","status":"completed","output":[]
        }}));
        sse(events)
    } else if state.mode == "stall" || state.mode == "truncated" {
        sse(vec![
            json!({"type":"response.created","response":{"id":"resp_stall","status":"in_progress"}}),
            json!({"type":"response.output_text.delta","delta":"partial","output_index":0,"content_index":0}),
        ])
    } else {
        match state.protocol {
            "chat" => chat_sse(round, tools),
            "messages" => messages_sse(round, tools),
            _ => sse(response_events(round, tools)),
        }
    };
    let body = if state.mode == "stall" {
        let state = (
            Some(Bytes::from(payload)),
            DropSignal(state.dropped.clone()),
        );
        Body::from_stream(futures_util::stream::unfold(
            state,
            |(mut bytes, guard)| async move {
                match bytes.take() {
                    Some(bytes) => Some((Ok::<_, std::io::Error>(bytes), (None, guard))),
                    None => std::future::pending().await,
                }
            },
        ))
    } else {
        // Split UTF-8 and CR separators across transport chunks.
        let chunks = payload
            .as_bytes()
            .chunks(7)
            .map(|chunk| Ok::<_, std::io::Error>(Bytes::copy_from_slice(chunk)))
            .collect::<Vec<_>>();
        Body::from_stream(futures_util::stream::iter(chunks))
    };
    axum::response::Response::builder()
        .header("content-type", "text/event-stream")
        .body(body)
        .unwrap()
}

async fn start_mock(
    protocol: &'static str,
    mode: &'static str,
) -> (
    String,
    Arc<MockState>,
    tokio::sync::mpsc::UnboundedReceiver<Capture>,
    tokio::task::JoinHandle<()>,
) {
    let (capture, captures) = tokio::sync::mpsc::unbounded_channel();
    let state = Arc::new(MockState {
        protocol,
        mode,
        calls: AtomicUsize::new(0),
        dropped: Arc::new(AtomicUsize::new(0)),
        capture,
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let app = axum::Router::new()
        .fallback(mock_http)
        .with_state(state.clone());
    let task = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (addr, state, captures, task)
}

fn seed_aggregate_route(storage: &Storage, addr: &str, protocol: &str, source_id: &str) {
    let now = chrono::Utc::now().timestamp();
    storage
        .insert_aggregate_api(&AggregateApi {
            id: source_id.into(),
            provider_type: if protocol == "messages" {
                "claude"
            } else {
                "codex"
            }
            .into(),
            supplier_name: Some("WS bridge test".into()),
            sort: 0,
            url: format!("http://{addr}"),
            auth_type: "apikey".into(),
            auth_params_json: None,
            action: Some(
                match protocol {
                    "chat" => "/v1/chat/completions",
                    "messages" => "/v1/messages",
                    _ => "/v1/responses",
                }
                .into(),
            ),
            model_override: None,
            user_agent: None,
            status: "active".into(),
            created_at: now,
            updated_at: now,
            last_test_at: None,
            last_test_status: None,
            last_test_error: None,
            balance_query_enabled: false,
            balance_query_template: None,
            balance_query_base_url: None,
            balance_query_user_id: None,
            balance_query_config_json: None,
            last_balance_at: None,
            last_balance_status: None,
            last_balance_error: None,
            last_balance_json: None,
        })
        .unwrap();
    storage
        .upsert_aggregate_api_secret(source_id, "mock-source-secret")
        .unwrap();
    let mut model = storage.get_managed_model_v2("gpt-6-luna").unwrap().unwrap();
    model.routes = vec![ModelRouteV2 {
        id: String::new(),
        source_kind: "aggregate_api".into(),
        source_id: source_id.into(),
        upstream_model: "mock-model".into(),
        enabled: true,
        priority: 0,
        weight: 1,
    }];
    if protocol == "scheduled" {
        model.capabilities["route_policy"] = json!("weighted");
        let mut preferred = model.routes[0].clone();
        preferred.upstream_model = "unavailable-model".into();
        preferred.priority = 100;
        model.routes.insert(0, preferred);
    }
    storage
        .upsert_managed_model_v2(&ManagedModelV2Upsert {
            previous_slug: None,
            model,
        })
        .unwrap();
}

async fn connect_bridge(
    storage: &Storage,
    addr: &str,
    protocol: &str,
    rotation: &str,
) -> (
    ClientSocket,
    oneshot::Sender<()>,
    tokio::task::JoinHandle<()>,
) {
    connect_bridge_with_limits(storage, addr, protocol, rotation, None).await
}

async fn connect_bridge_with_limits(
    storage: &Storage,
    addr: &str,
    protocol: &str,
    rotation: &str,
    limits: Option<crate::http::middleware::RequestLimits>,
) -> (
    ClientSocket,
    oneshot::Sender<()>,
    tokio::task::JoinHandle<()>,
) {
    insert_api_key_record(storage, PLATFORM_KEY, rotation, None);
    seed_aggregate_route(storage, addr, protocol, "agg_ws_bridge");
    connect_seeded_bridge(limits).await
}

async fn connect_seeded_bridge(
    limits: Option<crate::http::middleware::RequestLimits>,
) -> (
    ClientSocket,
    oneshot::Sender<()>,
    tokio::task::JoinHandle<()>,
) {
    tokio::task::spawn_blocking(crate::gateway::reload_runtime_config_from_env)
        .await
        .unwrap();
    let state = ProxyState {
        backend_base_url: String::new(),
        client: Client::new(),
    };
    let (front, shutdown, server) = match limits {
        None => start_front_proxy_test_server(state).await,
        Some(limits) => {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let front = listener.local_addr().unwrap().to_string();
            let app = crate::http::proxy_runtime::build_front_proxy_app_with_limits(state, limits);
            let (shutdown, receiver) = oneshot::channel();
            let server = tokio::spawn(async move {
                axum::serve(listener, app)
                    .with_graceful_shutdown(async move {
                        let _ = receiver.await;
                    })
                    .await
                    .unwrap();
            });
            (front, shutdown, server)
        }
    };
    let (socket, response) = connect_async(build_ws_request(
        &format!("ws://{front}/v1/responses"),
        PLATFORM_KEY,
        &[],
    ))
    .await
    .unwrap();
    assert_eq!(response.status(), StatusCode::SWITCHING_PROTOCOLS);
    (socket, shutdown, server)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_obeys_shared_stream_admission() {
    let _guard = crate::test_env_guard();
    let db = new_test_db_path("codexmanager-ws-http-admission");
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let (addr, mock, _, upstream) = start_mock("responses", "text").await;
    let limits = crate::http::middleware::RequestLimits::new(1, 1);
    let held = limits.try_acquire(true).unwrap();
    let (mut socket, signal, server) = connect_bridge_with_limits(
        &storage,
        &addr,
        "responses",
        crate::apikey_profile::ROTATION_AGGREGATE_API,
        Some(limits),
    )
    .await;
    for generate in [false, true] {
        send(&mut socket,json!({"type":"response.create","model":"gpt-6-luna","input":"capacity test","generate":generate})).await;
        let event = next_event(&mut socket).await;
        assert_eq!(event["type"], "error");
        assert_eq!(event["status"], 503);
        assert_eq!(mock.calls.load(Ordering::SeqCst), 0);
    }
    drop(held);
    send(
        &mut socket,
        json!({"type":"response.create","model":"gpt-6-luna","input":"capacity available"}),
    )
    .await;
    assert_eq!(terminal(&mut socket).await["type"], "response.completed");
    assert_eq!(mock.calls.load(Ordering::SeqCst), 1);
    shutdown(socket, signal, server, upstream).await;
}

async fn send(socket: &mut ClientSocket, value: Value) {
    socket
        .send(Message::Text(value.to_string().into()))
        .await
        .unwrap();
}

async fn next_event(socket: &mut ClientSocket) -> Value {
    loop {
        let message = tokio::time::timeout(Duration::from_secs(10), socket.next())
            .await
            .expect("WS event timeout")
            .expect("WS open")
            .expect("WS frame");
        match message {
            Message::Text(text) => return serde_json::from_str(&text).unwrap(),
            Message::Ping(bytes) => {
                socket.send(Message::Pong(bytes)).await.unwrap();
            }
            Message::Pong(_) => {}
            other => panic!("unexpected WS event {other:?}"),
        }
    }
}

async fn terminal(socket: &mut ClientSocket) -> Value {
    loop {
        let event = next_event(socket).await;
        assert_ne!(event["type"], "error", "bridge error: {event}");
        if matches!(
            event["type"].as_str(),
            Some("response.completed" | "response.failed" | "response.incomplete")
        ) {
            return event;
        }
    }
}

async fn shutdown(
    mut socket: ClientSocket,
    signal: oneshot::Sender<()>,
    server: tokio::task::JoinHandle<()>,
    upstream: tokio::task::JoinHandle<()>,
) {
    socket.close(None).await.unwrap();
    let _ = signal.send(());
    tokio::time::timeout(Duration::from_secs(10), server)
        .await
        .unwrap()
        .unwrap();
    crate::http::gateway_endpoint::drain_domain_workers().await;
    upstream.abort();
    let _ = upstream.await;
}

async fn tools_and_history_case(protocol: &'static str, rotation: &str) {
    let _guard = crate::test_env_guard();
    eprintln!("WS bridge matrix: protocol={protocol}, rotation={rotation}");
    let db = new_test_db_path(&format!("codexmanager-ws-http-tools-{protocol}"));
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let (addr, mock, mut captures, upstream) = start_mock(protocol, "tools").await;
    let (mut socket, signal, server) = connect_bridge(&storage, &addr, protocol, rotation).await;
    send(&mut socket,json!({"type":"response.create","model":"gpt-6-luna","generate":false,"input":"warmup context"})).await;
    let warmup = terminal(&mut socket).await;
    assert_eq!(warmup["response"]["usage"]["total_tokens"], 0);
    assert_eq!(
        mock.calls.load(Ordering::SeqCst),
        0,
        "warmup must never call upstream"
    );
    send(&mut socket,json!({"type":"response.create","model":"gpt-6-luna","stream":false,"previous_response_id":warmup["response"]["id"],"input":"look up the city","tools":[{"type":"function","name":"lookup","parameters":{"type":"object","properties":{"city":{"type":"string"}}}}]})).await;
    let first = terminal(&mut socket).await;
    assert_eq!(first["type"], "response.completed");
    let mut calls = first["response"]["output"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|item| item["type"] == "function_call");
    let tool = calls.next().expect("tool call survives conversion");
    assert!(calls.next().is_none(), "duplicate tool call in completion");
    assert_eq!(tool["call_id"], "call_ws_lookup");
    assert_eq!(
        serde_json::from_str::<Value>(tool["arguments"].as_str().unwrap()).unwrap(),
        json!({"city":"上海"})
    );
    let first_capture = captures.recv().await.unwrap();
    assert_eq!(first_capture.method, "POST");
    assert!(first_capture.body.to_string().contains("warmup context"));
    assert_eq!(first_capture.body["stream"], true);
    assert!(first_capture.body.get("previous_response_id").is_none());
    assert_eq!(
        first_capture.path,
        match protocol {
            "chat" => "/v1/chat/completions",
            "messages" => "/v1/messages",
            _ => "/v1/responses",
        }
    );
    send(&mut socket,json!({"type":"response.create","model":"gpt-6-luna","previous_response_id":first["response"]["id"],"input":[{"type":"function_call_output","call_id":"call_ws_lookup","output":"上海天气晴朗"}]})).await;
    let second = terminal(&mut socket).await;
    assert_eq!(second["type"], "response.completed");
    assert!(second.to_string().contains("桥接成功"));
    let followup = captures.recv().await.unwrap();
    assert_eq!(followup.method, "POST");
    if protocol == "responses" {
        assert_eq!(
            followup.body["input"]
                .as_array()
                .unwrap()
                .iter()
                .filter(
                    |item| item["type"] == "function_call" && item["call_id"] == "call_ws_lookup"
                )
                .count(),
            1
        );
    }
    for value in [
        "warmup context",
        "look up the city",
        "call_ws_lookup",
        "上海天气晴朗",
    ] {
        assert!(
            followup.body.to_string().contains(value),
            "missing {value} in {protocol} follow-up"
        );
    }
    assert_eq!(mock.calls.load(Ordering::SeqCst), 2);
    shutdown(socket, signal, server, upstream).await;
    for _ in 0..100 {
        if storage.list_request_logs(None, 10).unwrap().len() >= 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let logs = storage.list_request_logs(None, 10).unwrap();
    assert_eq!(logs.len(), 2, "warmup creates no upstream charge");
    assert!(logs.iter().all(|log| log.status_code == Some(200)
        && log.request_type.as_deref() == Some("ws")
        && log.method == "POST"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_responses_preserves_warmup_tools_and_history() {
    tools_and_history_case("responses", crate::apikey_profile::ROTATION_AGGREGATE_API).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_replays_streamed_tools_with_empty_output() {
    let _guard = crate::test_env_guard();
    let db = new_test_db_path("codexmanager-ws-http-empty-output");
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let (addr, mock, mut captures, upstream) = start_mock("responses", "empty_output").await;
    let (mut socket, signal, server) = connect_bridge(
        &storage,
        &addr,
        "responses",
        crate::apikey_profile::ROTATION_HYBRID,
    )
    .await;
    check_empty_output_history(&mut socket, &mut captures, "/v1/responses").await;
    assert_eq!(mock.calls.load(Ordering::SeqCst), 2);
    shutdown(socket, signal, server, upstream).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_replays_empty_output_on_same_hybrid_account() {
    let _guard = crate::test_env_guard();
    let db = new_test_db_path("codexmanager-ws-http-account-empty-output");
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let (addr, mock, mut captures, upstream) = start_mock("responses", "empty_output").await;
    let base = format!("http://{addr}/backend-api/codex");
    let _upstream = EnvGuard::set("CODEXMANAGER_UPSTREAM_BASE_URL", &base);
    let _fallback = EnvGuard::set("CODEXMANAGER_UPSTREAM_FALLBACK_BASE_URL", &base);
    insert_api_key_record(
        &storage,
        PLATFORM_KEY,
        crate::apikey_profile::ROTATION_HYBRID,
        Some(base),
    );
    storage
        .update_api_key_model_config("gk_proxy_runtime_ws", Some("gpt-6-sol"), None, None)
        .unwrap();
    insert_account_and_token(&storage);
    let (mut socket, signal, server) = connect_seeded_bridge(None).await;
    check_empty_output_history(&mut socket, &mut captures, "/backend-api/codex/responses").await;
    assert_eq!(mock.calls.load(Ordering::SeqCst), 2);
    shutdown(socket, signal, server, upstream).await;
}

async fn check_empty_output_history(
    socket: &mut ClientSocket,
    captures: &mut tokio::sync::mpsc::UnboundedReceiver<Capture>,
    expected_path: &str,
) {
    let user = json!({"type":"message","role":"user","content":[
        {"type":"input_text","text":"look up and format the weather"}
    ]});
    send(
        socket,
        json!({"type":"response.create","model":"mock-model","input":[user]}),
    )
    .await;
    let first = terminal(socket).await;
    assert_eq!(first["type"], "response.completed");
    let items = streamed_tool_items();
    assert_eq!(first["response"]["output"], json!(items));
    let first_capture = captures.recv().await.unwrap();
    assert_eq!(first_capture.method, "POST");
    assert_eq!(first_capture.path, expected_path);

    let results = json!([
        {"type":"function_call_output","call_id":"call_ws_lookup","output":"sunny"},
        {"type":"custom_tool_call_output","call_id":"call_ws_format","output":"formatted"}
    ]);
    send(
        socket,
        json!({"type":"response.create","model":"mock-model",
            "previous_response_id":first["response"]["id"],"input":results}),
    )
    .await;
    assert_eq!(terminal(socket).await["type"], "response.completed");
    let followup = captures.recv().await.unwrap();
    assert_eq!(followup.method, "POST");
    assert_eq!(followup.path, expected_path);
    assert!(followup.body.get("previous_response_id").is_none());
    assert_eq!(
        followup.body["input"],
        json!([user, items[0], items[1], items[2], results[0], results[1]])
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_replays_ordered_tools_across_upstreams() {
    let _guard = crate::test_env_guard();
    let db = new_test_db_path("codexmanager-ws-http-reordered-tools");
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let (addr, mock, mut captures, upstream) = start_mock("responses", "reordered_tools").await;
    let (mut socket, signal, server) = connect_bridge(
        &storage,
        &addr,
        "responses",
        crate::apikey_profile::ROTATION_HYBRID,
    )
    .await;
    send(
        &mut socket,
        json!({"type":"response.create","model":"mock-model","input":"check weather"}),
    )
    .await;
    let first = terminal(&mut socket).await;
    let [reasoning, call, _] = streamed_tool_items();
    assert_eq!(first["response"]["output"], json!([reasoning, call]));
    assert_eq!(captures.recv().await.unwrap().path, "/v1/responses");

    // Route the same socket's next turn to a different Chat Completions server.
    let (chat_addr, chat, mut chat_captures, chat_upstream) = start_mock("chat", "text").await;
    seed_aggregate_route(&storage, &chat_addr, "chat", "agg_ws_chat");
    send(
        &mut socket,
        json!({"type":"response.create","model":"mock-model",
            "previous_response_id":first["response"]["id"],
            "input":[{"type":"function_call_output","call_id":"call_ws_lookup","output":"sunny"}]}),
    )
    .await;
    assert_eq!(terminal(&mut socket).await["type"], "response.completed");
    assert_eq!(mock.calls.load(Ordering::SeqCst), 1);
    assert_eq!(chat.calls.load(Ordering::SeqCst), 1);
    let followup = chat_captures.recv().await.unwrap();
    assert_eq!(followup.path, "/v1/chat/completions");
    let messages = followup.body["messages"].as_array().unwrap();
    assert_eq!(messages[1]["tool_calls"].as_array().unwrap().len(), 1);
    assert_eq!(messages[1]["tool_calls"][0]["id"], "call_ws_lookup");
    assert_eq!(
        messages[2],
        json!({"role":"tool","tool_call_id":"call_ws_lookup","content":"sunny"})
    );
    shutdown(socket, signal, server, upstream).await;
    chat_upstream.abort();
    let _ = chat_upstream.await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_schedules_same_source_branches_per_turn() {
    let _guard = crate::test_env_guard();
    let db = new_test_db_path("codexmanager-ws-model-route-schedule");
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let (addr, mock, mut captures, upstream) = start_mock("scheduled", "scheduled").await;
    let (mut socket, signal, server) = connect_bridge(
        &storage,
        &addr,
        "scheduled",
        crate::apikey_profile::ROTATION_HYBRID,
    )
    .await;
    for _ in 0..2 {
        send(
            &mut socket,
            json!({"type":"response.create","model":"gpt-6-luna","input":"route test",
            "tools":[{"type":"function","name":"lookup","parameters":{"type":"object"}}]}),
        )
        .await;
        assert_eq!(terminal(&mut socket).await["type"], "response.completed");
        let first = captures.recv().await.unwrap();
        let second = captures.recv().await.unwrap();
        assert_eq!(first.body["model"], "unavailable-model");
        assert_eq!(second.body["model"], "mock-model");
        assert_eq!(second.body["tools"][0]["name"], "lookup");
    }
    assert_eq!(mock.calls.load(Ordering::SeqCst), 4);
    shutdown(socket, signal, server, upstream).await;
    // A delivered terminal frame precedes the asynchronous request-log write.
    // Wait for both writes, then assert the exact count and statuses below.
    let logs = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let logs = storage.list_request_logs(None, 10).unwrap();
            if logs.len() >= 2 {
                break logs;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("both delivered turns must have a persisted request log");
    assert_eq!(logs.len(), 2);
    assert!(logs
        .iter()
        .all(|log| log.status_code == Some(200) && log.request_type.as_deref() == Some("ws")));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_account_key_uses_http_for_opt_in_model_routes() {
    let _guard = crate::test_env_guard();
    let db = new_test_db_path("codexmanager-ws-account-model-schedule");
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_string_lossy().as_ref());
    let (addr, mock, mut captures, upstream) = start_mock("responses", "normal").await;
    // Native WebSocket and HTTP account executors resolve their bases through
    // different configuration paths. Keep both, including fallback, loopback-only.
    let base = format!("http://{addr}/chatgpt.com/backend-api/codex");
    let _upstream = EnvGuard::set("CODEXMANAGER_UPSTREAM_BASE_URL", &base);
    let _fallback = EnvGuard::set("CODEXMANAGER_UPSTREAM_FALLBACK_BASE_URL", &base);
    insert_api_key_record(
        &storage,
        PLATFORM_KEY,
        crate::apikey_profile::ROTATION_ACCOUNT,
        Some(base),
    );
    storage
        .update_api_key_model_config("gk_proxy_runtime_ws", None, None, None)
        .unwrap();
    assert!(storage
        .find_api_key_by_id("gk_proxy_runtime_ws")
        .unwrap()
        .unwrap()
        .model_slug
        .is_none());
    insert_account_and_token(&storage);
    let mut model = storage.get_managed_model_v2("gpt-6-sol").unwrap().unwrap();
    model.id.clear();
    model.slug = "scheduled-account-model".into();
    model.origin = "custom".into();
    model.capabilities["route_policy"] = json!("weighted");
    model.routes = vec![
        ModelRouteV2 {
            source_kind: "account_pool".into(),
            source_id: "default".into(),
            upstream_model: "mock-account-primary".into(),
            enabled: true,
            priority: 100,
            weight: 1,
            ..Default::default()
        },
        ModelRouteV2 {
            source_kind: "account_pool".into(),
            source_id: "default".into(),
            upstream_model: "mock-account-secondary".into(),
            enabled: true,
            priority: 0,
            weight: 1,
            ..Default::default()
        },
    ];
    storage
        .upsert_managed_model_v2(&ManagedModelV2Upsert {
            previous_slug: None,
            model,
        })
        .unwrap();
    assert!(storage.get_managed_model_v2("gpt-6-sol").unwrap().is_some());
    tokio::task::spawn_blocking(crate::gateway::reload_runtime_config_from_env)
        .await
        .unwrap();
    let (front, signal, server) = start_front_proxy_test_server(ProxyState {
        backend_base_url: String::new(),
        client: Client::new(),
    })
    .await;
    let (mut socket, _) = connect_async(build_ws_request(
        &format!("ws://{front}/v1/responses"),
        PLATFORM_KEY,
        &[],
    ))
    .await
    .unwrap();
    for (model, expected) in [
        ("scheduled-account-model", "mock-account-primary"),
        ("gpt-6-sol", "gpt-6-sol"),
    ] {
        send(
            &mut socket,
            json!({"type":"response.create", "model":model, "input":"test account routing"}),
        )
        .await;
        assert_eq!(terminal(&mut socket).await["type"], "response.completed");
        let capture = captures.recv().await.unwrap();
        assert_eq!(capture.method, "POST");
        assert_eq!(capture.body["model"], expected);
    }
    assert_eq!(mock.calls.load(Ordering::SeqCst), 2);
    shutdown(socket, signal, server, upstream).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_chat_preserves_warmup_tools_and_history() {
    tools_and_history_case("chat", crate::apikey_profile::ROTATION_HYBRID).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_messages_preserves_warmup_tools_and_history() {
    tools_and_history_case(
        "messages",
        crate::apikey_profile::ROTATION_HYBRID_AGGREGATE_FIRST,
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_cancel_drops_upstream_and_does_not_replay() {
    let _guard = crate::test_env_guard();
    let db = new_test_db_path("codexmanager-ws-http-cancel");
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let (addr, mock, mut captures, upstream) = start_mock("responses", "stall").await;
    let (mut socket, signal, server) = connect_bridge(
        &storage,
        &addr,
        "responses",
        crate::apikey_profile::ROTATION_AGGREGATE_API,
    )
    .await;
    send(
        &mut socket,
        json!({"type":"response.create","model":"gpt-6-luna","input":"cancel this turn"}),
    )
    .await;
    while next_event(&mut socket).await["type"] != "response.output_text.delta" {}
    send(
        &mut socket,
        json!({"type":"response.create","model":"gpt-6-luna","input":"overlap"}),
    )
    .await;
    let error = next_event(&mut socket).await;
    assert_eq!(error["error"]["code"], "response_in_flight");
    send(&mut socket, json!({"type":"response.interrupt"})).await;
    assert_eq!(
        next_event(&mut socket).await["type"],
        "response.interrupt.accepted"
    );
    let interrupted = terminal(&mut socket).await;
    assert_eq!(interrupted["type"], "response.incomplete");
    assert_eq!(
        interrupted["response"]["incomplete_details"]["reason"],
        "interrupted"
    );
    for _ in 0..100 {
        if mock.dropped.load(Ordering::SeqCst) > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(
        mock.dropped.load(Ordering::SeqCst) > 0,
        "cancel must release upstream HTTP body"
    );
    assert_eq!(
        mock.calls.load(Ordering::SeqCst),
        1,
        "cancellation cannot replay"
    );
    assert!(captures.try_recv().is_ok());
    send(&mut socket,json!({"type":"response.create","model":"gpt-6-luna","generate":false,"previous_response_id":interrupted["response"]["id"],"input":"safe next turn"})).await;
    assert_eq!(terminal(&mut socket).await["type"], "response.completed");
    assert_eq!(mock.calls.load(Ordering::SeqCst), 1);
    shutdown(socket, signal, server, upstream).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_revalidates_key_and_rejects_unknown_history() {
    let _guard = crate::test_env_guard();
    let db = new_test_db_path("codexmanager-ws-http-key");
    let storage = init_test_storage(&db);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let (addr, mock, _, upstream) = start_mock("responses", "text").await;
    let (mut socket, signal, server) = connect_bridge(
        &storage,
        &addr,
        "responses",
        crate::apikey_profile::ROTATION_AGGREGATE_API,
    )
    .await;
    send(&mut socket,json!({"type":"response.create","model":"gpt-6-luna","previous_response_id":"not-owned-by-this-session","input":"hi"})).await;
    assert_eq!(
        next_event(&mut socket).await["error"]["code"],
        "responses_websocket_context_rebase_failed"
    );
    storage
        .update_api_key_status("gk_proxy_runtime_ws", "disabled")
        .unwrap();
    send(
        &mut socket,
        json!({"type":"response.create","model":"gpt-6-luna","generate":false,"input":"hi"}),
    )
    .await;
    assert_eq!(next_event(&mut socket).await["status"], 403);
    assert_eq!(mock.calls.load(Ordering::SeqCst), 0);
    shutdown(socket, signal, server, upstream).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn responses_websocket_http_bridge_reports_failed_and_truncated_streams() {
    let _guard = crate::test_env_guard();
    for mode in ["failed", "truncated", "failed_after_tool"] {
        let db = new_test_db_path("codexmanager-ws-http-error");
        let storage = init_test_storage(&db);
        let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
        let (addr, mock, _, upstream) = start_mock("responses", mode).await;
        let (mut socket, signal, server) = connect_bridge(
            &storage,
            &addr,
            "responses",
            crate::apikey_profile::ROTATION_AGGREGATE_API,
        )
        .await;
        send(
            &mut socket,
            json!({"type":"response.create","model":"gpt-6-luna","input":"trigger failure"}),
        )
        .await;
        if mode == "failed_after_tool" {
            let tool = next_event(&mut socket).await;
            assert_eq!(tool["type"], "response.output_item.done");
            assert_eq!(tool["item"]["call_id"], "call_ws_lookup");
        }
        loop {
            let event = next_event(&mut socket).await;
            assert_ne!(
                event["type"], "response.completed",
                "failure cannot become success"
            );
            if event["type"] == "error" || event["type"] == "response.failed" {
                if mode == "failed_after_tool" {
                    assert_eq!(event["type"], "response.failed");
                    assert_eq!(event["response"]["output"], json!([]));
                    send(
                        &mut socket,
                        json!({"type":"response.create","model":"mock-model",
                        "previous_response_id":"resp_failed","input":"retry"}),
                    )
                    .await;
                    assert_eq!(
                        next_event(&mut socket).await["error"]["code"],
                        "responses_websocket_context_rebase_failed"
                    );
                }
                break;
            }
        }
        assert_eq!(
            mock.calls.load(Ordering::SeqCst),
            1,
            "visible output/failure must not replay"
        );
        shutdown(socket, signal, server, upstream).await;
    }
}
