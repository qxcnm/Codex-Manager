use super::*;
use codexmanager_core::storage::{
    now_ts, ApiKeyOwner, AppWalletLedgerEntry, ChargeSnapshotInputV2,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn usage_me_requires_active_credential_and_verified_monthly_debits() {
    let _guard = crate::test_env_guard();
    let db_path = new_test_db_path("codex-usage-me");
    let storage = init_test_storage(&db_path);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db_path.to_str().unwrap());
    let now = now_ts();
    let key = "gk_proxy_runtime_ws";
    let secret = "fixture-usage-key";
    insert_api_key_record(
        &storage,
        secret,
        crate::apikey_profile::ROTATION_ACCOUNT,
        None,
    );
    storage
        .set_app_setting("distribution.enabled", "true", now)
        .unwrap();
    for id in ["current", "other"] {
        storage
            .insert_app_project(&codexmanager_core::storage::AppProject {
                id: id.into(),
                name: id.into(),
                status: "active".into(),
                owner_user_id: None,
                created_at: now,
                updated_at: now,
            })
            .unwrap();
    }
    let set_owner = |project: &str| {
        storage
            .upsert_api_key_owner(&ApiKeyOwner {
                key_id: key.into(),
                owner_kind: "project".into(),
                project_id: Some(project.into()),
                owner_user_id: None,
                updated_at: now,
            })
            .unwrap()
    };
    set_owner("current");
    storage
        .ensure_wallet_for_owner("wallet", "project", "current")
        .unwrap();
    storage
        .adjust_wallet_balance(&AppWalletLedgerEntry {
            id: "grant".into(),
            wallet_id: "wallet".into(),
            entry_kind: "top_up".into(),
            amount_credit_micros: 10000000,
            balance_after_credit_micros: 0,
            request_log_id: None,
            api_key_id: None,
            pricing_rule_id: None,
            raw_usage_json: None,
            note: None,
            created_by_user_id: None,
            created_at: now,
        })
        .unwrap();
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap();
    let (addr, stop, server) = start_front_proxy_test_server(ProxyState {
        backend_base_url: String::new(),
        client: client.clone(),
    })
    .await;
    let url = format!("http://{addr}/v1/usage/me?key_id=other");
    let get = || client.get(&url).bearer_auth(secret).send();
    let missing = get().await.unwrap();
    let status = missing.status();
    let message = missing.text().await.unwrap();
    assert_eq!(status, 404, "{message}");
    assert!(message.contains("usage_unavailable"));
    assert_eq!(
        client
            .get(&url)
            .bearer_auth("invalid")
            .send()
            .await
            .unwrap()
            .status(),
        403
    );
    assert_eq!(
        client
            .post(&url)
            .bearer_auth(secret)
            .send()
            .await
            .unwrap()
            .status(),
        405
    );
    let debit = |source: &str| {
        let request_log_id = storage
            .insert_request_log(&RequestLog {
                key_id: Some(key.into()),
                request_path: "/v1/responses".into(),
                method: "POST".into(),
                created_at: now,
                ..Default::default()
            })
            .unwrap();
        storage
            .record_charge_snapshot_v2(&ChargeSnapshotInputV2 {
                request_log_id,
                model_slug: "gpt-6-luna".into(),
                usage_source: source.into(),
                input_tokens: 12345,
                rate_multiplier_millis: 1500,
                wallet_id: Some("wallet".into()),
                api_key_id: Some(key.into()),
                ..Default::default()
            })
            .unwrap()
    };
    let charge = debit("actual");
    let hash = crate::storage_helpers::hash_platform_key(secret);
    assert_ne!(charge.charged_cost_microusd, charge.base_cost_microusd);
    let at = charge.created_at;
    assert_eq!(
        storage
            .settled_spend_microusd(key, &hash, at - 10, at)
            .unwrap(),
        None
    );
    assert_eq!(
        storage
            .settled_spend_microusd(key, &hash, at, at + 1)
            .unwrap(),
        Some(charge.charged_cost_microusd)
    );
    assert_eq!(
        storage
            .settled_spend_microusd(key, "other", at, at + 1)
            .unwrap(),
        None
    );
    let response = get().await.unwrap();
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let json: serde_json::Value = response.json().await.unwrap();
    let period = &json["usage_periods"][0];
    assert_eq!(
        period["current_usage_amount"]["amount"],
        format!("0.{:06}", charge.charged_cost_microusd)
    );
    assert_eq!(period["current_usage_amount"]["unit"], "usd");
    assert_eq!(period["period"], "month");
    set_owner("other");
    assert_eq!(get().await.unwrap().status(), 404);
    set_owner("current");
    debit("estimated");
    assert_eq!(get().await.unwrap().status(), 404);
    storage.update_api_key_status(key, "disabled").unwrap();
    assert_eq!(get().await.unwrap().status(), 403);
    let _ = stop.send(());
    server.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn official_responses_websocket_enforces_new_limit_on_reconnect_and_never_replays_1009() {
    let _guard = crate::test_env_guard();
    let _no_proxy = EnvGuard::set("NO_PROXY", "*");
    let _proxy = EnvGuard::set("CODEXMANAGER_UPSTREAM_PROXY_URL", "");
    let _list = EnvGuard::set("CODEXMANAGER_PROXY_LIST", "");
    let db_path = new_test_db_path("codex-ws-limit");
    let storage = init_test_storage(&db_path);
    let _db = EnvGuard::set("CODEXMANAGER_DB_PATH", db_path.to_str().unwrap());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let target = listener.local_addr().unwrap();
    insert_api_key_record(
        &storage,
        "fixture-ws-limit",
        crate::apikey_profile::ROTATION_ACCOUNT,
        Some(format!("http://{target}/chatgpt.com/backend-api/codex")),
    );
    insert_account_and_token(&storage);
    crate::gateway::reload_runtime_config_from_env();
    let (addr, stop, server) = start_front_proxy_test_server(ProxyState {
        backend_base_url: String::new(),
        client: Client::new(),
    })
    .await;
    let mock = tokio::spawn(async move {
        for limit in ["bad", "1", "65536"] {
            let (stream, _) = listener.accept().await.unwrap();
            let mut upstream = accept_hdr_async(stream, |_: &Request, mut response: Response| {
                response.headers_mut().insert(
                    "x-codex-websocket-max-message-bytes",
                    limit.parse().unwrap(),
                );
                Ok(response)
            })
            .await
            .unwrap();
            let frame = upstream.next().await;
            if limit == "1" {
                assert!(!matches!(frame, Some(Ok(Message::Text(_)))));
                continue;
            }
            assert!(matches!(frame, Some(Ok(Message::Text(_)))));
            if limit == "bad" {
                upstream
                    .send(Message::Text(
                        r#"{"type":"response.completed","response":{"id":"resp_ok"}}"#.into(),
                    ))
                    .await
                    .unwrap();
                upstream.close(None).await.unwrap();
            } else {
                upstream
                    .close(Some(tokio_tungstenite::tungstenite::protocol::CloseFrame {
                        code: 1009.into(),
                        reason: "too large".into(),
                    }))
                    .await
                    .unwrap();
            }
        }
        assert!(
            tokio::time::timeout(Duration::from_millis(350), listener.accept())
                .await
                .is_err()
        );
    });
    for rounds in [2, 1] {
        let request = build_ws_request(
            &format!("ws://{addr}/v1/responses"),
            "fixture-ws-limit",
            &[("OpenAI-Beta", "responses_websockets=2026-02-06")],
        );
        let (mut client, _) = connect_async(request).await.unwrap();
        for round in 1..=rounds {
            client
                .send(Message::Text(
                    r#"{"type":"response.create","model":"gpt-4.1","input":"中文测试"}"#.into(),
                ))
                .await
                .unwrap();
            let event = tokio::time::timeout(Duration::from_secs(5), client.next())
                .await
                .unwrap()
                .unwrap()
                .unwrap()
                .into_text()
                .unwrap();
            if round == rounds {
                assert!(event.contains("websocket_message_too_large"), "{event}");
                assert!(event.contains("413"));
            } else {
                assert!(event.contains("response.completed"), "{event}");
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
    }
    tokio::time::timeout(Duration::from_secs(5), mock)
        .await
        .unwrap()
        .unwrap();
    let _ = stop.send(());
    server.await.unwrap();
}
