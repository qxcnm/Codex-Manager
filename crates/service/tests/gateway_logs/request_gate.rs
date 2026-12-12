use super::chat_non_stream_tools::{seed_account_route, MODEL, UPSTREAM_MODEL};
use super::protocol_roundtrip::{completed, output_message, read_turn};
use super::*;
use reqwest::blocking::Client;
use serde_json::{json, Value};

const SPLIT_ENV: &str = "CODEXMANAGER_REQUEST_GATE_SPLIT_STREAM";
const SESSION: &str = "gate-shared-session";
const WAIT: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, PartialEq)]
enum Config {
    Unset,
    Split,
    SameSession,
    SingleSlot,
    Weighted,
}

#[derive(Clone, Copy)]
enum Mode {
    Stream,
    Json,
}

enum Expect {
    Serial,
    Parallel,
}

use Expect::{Parallel, Serial};
use Mode::{Json, Stream};

#[test]
fn default_unset_serializes_stream_and_json() {
    run_pair(Config::Unset, [Stream, Json], Serial);
}

#[test]
fn split_allows_sessionless_stream_and_json_in_parallel() {
    run_pair(Config::Split, [Stream, Json], Parallel);
}

#[test]
fn split_serializes_streams() {
    run_pair(Config::Split, [Stream, Stream], Serial);
}

#[test]
fn split_serializes_non_streams() {
    run_pair(Config::Split, [Json, Json], Serial);
}

#[test]
fn split_serializes_same_session_across_modes() {
    run_pair(Config::SameSession, [Stream, Json], Serial);
}

#[test]
fn split_serializes_single_account_at_inflight_one() {
    run_pair(Config::SingleSlot, [Stream, Json], Serial);
}

#[test]
fn split_allows_parallel_modes_with_weighted_route() {
    run_pair(Config::Weighted, [Json, Stream], Parallel);
}

#[test]
fn split_serializes_streams_with_weighted_route() {
    run_pair(Config::Weighted, [Stream, Stream], Serial);
}

fn run_pair(config: Config, modes: [Mode; 2], expected: Expect) {
    let _lock = test_env_guard();
    let _backend = EnvGuard::set("CODEXMANAGER_STORAGE_BACKEND", "sqlite");
    let _url = EnvGuard::set("CODEXMANAGER_DATABASE_URL", "");
    std::env::remove_var("CODEXMANAGER_DATABASE_URL");
    let db = new_test_dir("codexmanager-request-gate").join("codexmanager.db");
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_string_lossy().as_ref());
    let storage = Storage::open(&db).expect("open isolated gateway db");
    seed_account_route(&storage);
    let path = if config == Config::Weighted {
        let mut model = storage.get_managed_model_v2(MODEL).unwrap().unwrap();
        model.capabilities["route_policy"] = json!("weighted");
        storage
            .upsert_managed_model_v2(&ManagedModelV2Upsert {
                previous_slug: None,
                model,
            })
            .unwrap();
        "/v1/chat/completions"
    } else {
        "/v1/responses"
    };

    let mock = bind_test_listener("request gate upstream");
    let _upstream = EnvGuard::set(
        "CODEXMANAGER_UPSTREAM_BASE_URL",
        &format!("http://{}/backend-api/codex", mock.local_addr().unwrap()),
    );
    let _proxy = EnvGuard::set("CODEXMANAGER_UPSTREAM_PROXY_URL", "");
    let _proxies = EnvGuard::set("CODEXMANAGER_PROXY_LIST", "");
    let _timeout = EnvGuard::set("CODEXMANAGER_UPSTREAM_TOTAL_TIMEOUT_MS", "20000");
    let _stream_timeout = EnvGuard::set("CODEXMANAGER_UPSTREAM_STREAM_TIMEOUT_MS", "20000");
    let _gate_wait = EnvGuard::set("CODEXMANAGER_REQUEST_GATE_WAIT_TIMEOUT_MS", "0");
    let limit: usize = if config == Config::SingleSlot { 1 } else { 0 };
    let _limit = EnvGuard::set("CODEXMANAGER_ACCOUNT_MAX_INFLIGHT", &limit.to_string());
    let _split = EnvGuard::set(SPLIT_ENV, "1");
    if config == Config::Unset {
        std::env::remove_var(SPLIT_ENV);
    }

    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(20))
        .build()
        .unwrap();
    // Reload process-wide gateway settings without starting background polling.
    // The pair needs a single multi-request router that also serves /metrics.
    let init = codexmanager_service::start_one_shot_server().expect("initialize gateway");
    client
        .get(format!("http://{}/health", init.addr))
        .timeout(WAIT)
        .header("Connection", "close")
        .send()
        .unwrap()
        .error_for_status()
        .unwrap();
    init.join();
    assert_eq!(
        codexmanager_service::current_gateway_account_max_inflight(),
        limit
    );
    if config == Config::Unset {
        assert!(std::env::var_os(SPLIT_ENV).is_none());
    }

    let runtime = codexmanager_service::process_runtime().unwrap();
    let listener = runtime
        .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
        .unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let session = config == Config::SameSession;
    let send = |mode: Mode, marker: &str| {
        let stream = matches!(mode, Stream);
        let mut body = json!({"model": MODEL, "stream": stream});
        let input = if path == "/v1/responses" {
            "input"
        } else {
            "messages"
        };
        body[input] = json!([{"role": "user", "content": marker}]);
        let mut request = client
            .post(format!("{base}{path}"))
            .bearer_auth("pk_non_stream_tools")
            .json(&body);
        if session {
            request = request.header("session_id", SESSION);
        }
        let response = request.send().expect("gateway response");
        let status = response.status();
        let body = response.text().expect("complete gateway response");
        assert_eq!(status, 200, "{marker}: {body}");
        assert_eq!(read_turn(path, stream, &body).0, marker);
    };
    thread::scope(|scope| {
        // Drop the sender before the scope joins the server, also on assertion failure.
        let (_stop, stopped) = tokio::sync::oneshot::channel::<()>();
        scope.spawn(move || {
            runtime.block_on(async move {
                let server = codexmanager_service::serve(
                    listener,
                    codexmanager_service::AppState::new(),
                    async move {
                        let _ = stopped.await;
                    },
                );
                tokio::time::timeout(Duration::from_secs(40), server)
                    .await
                    .expect("gateway shutdown timed out")
                    .unwrap();
            });
        });

        let first = scope.spawn(|| send(modes[0], "gate-first"));
        let held = receive(&mock, "gate-first", session);
        let second = scope.spawn(|| send(modes[1], "gate-second"));
        match expected {
            Parallel => {
                // The second client must finish before we even answer the first.
                reply(receive(&mock, "gate-second", session), "gate-second");
                second.join().unwrap();
                reply(held, "gate-first");
            }
            Serial => {
                wait_for_two_active(&client, &base);
                assert!(
                    accept_http_request(&mock, Duration::from_millis(400)).is_none(),
                    "second request reached the upstream while the first was held"
                );
                reply(held, "gate-first");
                reply(receive(&mock, "gate-second", session), "gate-second");
                second.join().unwrap();
            }
        }
        first.join().unwrap();
    });

    if config == Config::Weighted {
        // After serve drains deferred responses, prove both requests used the scheduler.
        let logs = storage
            .list_request_logs(Some("key:=gk_non_stream_tools"), 10)
            .unwrap();
        assert_eq!(logs.len(), 2);
        for log in logs {
            assert_eq!(log.route_source.as_deref(), Some("model_route"));
            assert_eq!(log.route_strategy.as_deref(), Some("model_priority_weight"));
        }
    }
}

fn wait_for_two_active(client: &Client, base: &str) {
    // Start the negative observation only after both requests entered the gateway.
    let deadline = Instant::now() + WAIT;
    loop {
        let metrics = client
            .get(format!("{base}/metrics"))
            .timeout(Duration::from_secs(2))
            .send()
            .unwrap()
            .error_for_status()
            .unwrap()
            .text()
            .unwrap();
        if metrics
            .lines()
            .any(|l| l == "codexmanager_gateway_requests_active 2")
        {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "second request never entered the gateway"
        );
        thread::sleep(Duration::from_millis(10));
    }
}

fn receive(mock: &TcpListener, marker: &str, session: bool) -> TcpStream {
    let (socket, request) = accept_http_request(mock, WAIT)
        .unwrap_or_else(|| panic!("timed out waiting for {marker} upstream"));
    assert_eq!(request.path, "/backend-api/codex/responses");
    let payload: Value = serde_json::from_slice(&decode_upstream_request_body(&request)).unwrap();
    assert_eq!(payload["model"], UPSTREAM_MODEL);
    // Both client modes use SSE on this account route. Identify them by input instead.
    assert_eq!(payload["stream"], true);
    assert!(
        payload["input"].to_string().contains(marker),
        "expected {marker}: {payload}"
    );
    if session {
        assert_eq!(payload["prompt_cache_key"], SESSION);
    }
    socket
}

fn reply(mut socket: TcpStream, marker: &str) {
    let wire = completed(json!([output_message(marker)]));
    socket.set_write_timeout(Some(WAIT)).unwrap();
    write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{wire}", wire.len()).unwrap();
}
