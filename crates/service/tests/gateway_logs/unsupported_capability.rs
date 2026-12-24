use super::*;

#[derive(Clone, Copy)]
enum Scenario {
    CompatibleFallback,
    AllUnsupported,
    TransientThenUnsupported,
}

fn rejection() -> (u16, String, String) {
    // Some relays label a pre-stream JSON error as SSE.
    (
        400,
        r#"{"error":{"type":"invalid_request_error","code":"unsupported_capability","param":"input","message":"Unsupported input for this route"}}"#.into(),
        "text/event-stream".into(),
    )
}

fn run_case(scheduled: bool, path: &str, stream: bool, scenario: Scenario) {
    let dir = new_test_dir("unsupported-capability");
    let db = dir.join("codexmanager.db");
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db.to_str().unwrap());
    let storage = Storage::open(&db).unwrap();
    let responses = match scenario {
        Scenario::CompatibleFallback => {
            let (body, mime) = success(path, stream);
            vec![rejection(), (200, body, mime)]
        }
        Scenario::AllUnsupported => vec![rejection(), rejection()],
        Scenario::TransientThenUnsupported => {
            let (_, body, mime) = rejection();
            let mut responses = vec![(503, body, mime); if scheduled { 1 } else { 4 }];
            responses.push(rejection());
            responses
        }
    };
    let expected_sends = responses.len();
    let (addr, rx, join) = start_mock_upstream_sequence_lenient_with_content_types(
        responses,
        Duration::from_millis(750),
    );
    for id in ["agg_a", "agg_b"] {
        insert_aggregate_api(&storage, id, &addr, path, now_ts());
    }
    insert_hybrid_key(&storage, "gk_model_schedule", "pk_model_schedule", now_ts());
    if scheduled {
        configure(
            &storage,
            "weighted",
            vec![
                route("agg_a", "first", 10, 1),
                route("agg_b", "second", 0, 1),
            ],
        );
    } else {
        replace_with_aggregate_only_route(&storage, "agg_a");
        seed_model_catalog_route(&storage, MODEL, "aggregate_api", "agg_b", "second", -1);
        storage
            .update_api_key_rotation_config(
                "gk_model_schedule",
                "aggregate_api_rotation",
                Some("agg_a"),
                None,
            )
            .unwrap();
    }
    let server = codexmanager_service::start_one_shot_server().unwrap();
    let audio =
        serde_json::json!({"type":"input_audio","audio_url":"data:audio/wav;base64,UklGRg=="});
    let (status, body) = if path == "/v1/responses" {
        let request = serde_json::json!({"model":MODEL,"stream":stream,
        "tools":[{"type":"custom","name":"exec"}],
        "input":[
            {"type":"custom_tool_call","call_id":"call_voice","name":"exec","input":"sample"},
            {"type":"custom_tool_call_output","call_id":"call_voice","output":[audio]}
        ]});
        post_http_raw(
            &server.addr,
            path,
            &request.to_string(),
            &[
                ("Content-Type", "application/json"),
                ("Authorization", "Bearer pk_model_schedule"),
            ],
        )
    } else {
        send(&server.addr, path, stream)
    };
    server.join();
    join.join().unwrap();
    let requests = rx.try_iter().collect::<Vec<_>>();
    assert_eq!(
        requests.len(),
        expected_sends,
        "unexpected retry count, status={status}: {body}"
    );
    let models = requests
        .iter()
        .map(|request| {
            let value: serde_json::Value =
                serde_json::from_slice(&decode_upstream_request_body(request)).unwrap();
            if path == "/v1/responses" {
                let result = value["input"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|item| item["type"] == "custom_tool_call_output")
                    .unwrap();
                assert_eq!(result["output"][0], audio, "audio must survive fallback");
            }
            value["model"].as_str().unwrap().to_owned()
        })
        .collect::<Vec<_>>();
    assert_ne!(models.first(), models.last(), "must actually switch routes");
    match scenario {
        Scenario::CompatibleFallback => {
            assert_eq!(status, 200, "{body}");
            assert!(body.contains("call_lookup"), "{body}");
        }
        Scenario::AllUnsupported => {
            assert_eq!(status, 400, "{body}");
            let value: serde_json::Value = serde_json::from_str(&body).unwrap();
            assert_eq!(value["error"]["type"], "invalid_request_error");
            assert_eq!(value["error"]["code"], "unsupported_capability");
            assert!(value["error"]["message"]
                .as_str()
                .unwrap()
                .contains("input"));
        }
        Scenario::TransientThenUnsupported => {
            assert_eq!(status, if scheduled { 503 } else { 502 }, "{body}");
            let value: serde_json::Value = serde_json::from_str(&body).unwrap();
            assert_ne!(value["error"]["code"], "unsupported_capability");
        }
    }
    let logs = storage
        .list_request_logs(Some("key:=gk_model_schedule"), 10)
        .unwrap();
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].status_code, Some(status as i64));
}

#[test]
fn aggregate_unsupported_capability_tries_other_route_once_and_preserves_tools() {
    let _lock = test_env_guard();
    for scheduled in [false, true] {
        for path in ["/v1/responses", "/v1/chat/completions"] {
            for stream in [false, true] {
                run_case(scheduled, path, stream, Scenario::CompatibleFallback);
            }
        }
    }
}

#[test]
fn aggregate_unsupported_capability_returns_400_only_after_all_routes_reject() {
    let _lock = test_env_guard();
    for scheduled in [false, true] {
        for path in ["/v1/responses", "/v1/chat/completions"] {
            for stream in [false, true] {
                run_case(scheduled, path, stream, Scenario::AllUnsupported);
            }
        }
    }
}

#[test]
fn aggregate_mixed_failures_do_not_claim_all_routes_are_unsupported() {
    let _lock = test_env_guard();
    for scheduled in [false, true] {
        run_case(
            scheduled,
            "/v1/responses",
            true,
            Scenario::TransientThenUnsupported,
        );
    }
}
