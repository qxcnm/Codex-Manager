use super::{RequestLog, RequestTokenStat, Storage};
use crate::storage::request_log_filters;
use rusqlite::{params_from_iter, types::Value};

/// 函数 `collect_query_plan_details`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - storage: 参数 storage
/// - sql: 参数 sql
///
/// # 返回
/// 返回函数执行结果
fn collect_query_plan_details_with_params(
    storage: &Storage,
    sql: &str,
    params: Vec<Value>,
) -> Vec<String> {
    let mut stmt = storage.conn.prepare(sql).expect("prepare explain");
    let mut rows = stmt.query(params_from_iter(params)).expect("query explain");
    let mut details = Vec::new();
    while let Some(row) = rows.next().expect("next explain row") {
        let detail: String = row.get(3).expect("detail");
        details.push(detail.to_ascii_lowercase());
    }
    details
}

fn query_plan_uses_index(details: &[String], index_name: &str) -> bool {
    let needle = format!(" {index_name} ");
    details.iter().any(|detail| {
        let padded = format!(" {detail} ");
        padded.contains(&needle)
    })
}

fn request_log_list_plan_for_query(
    storage: &Storage,
    query: Option<&str>,
    status_filter: Option<&str>,
    start_ts: Option<i64>,
    end_ts: Option<i64>,
) -> Vec<String> {
    let filters = request_log_filters::build_request_log_filters(
        query,
        status_filter,
        start_ts,
        end_ts,
        storage.has_table("accounts").expect("check accounts table"),
        None,
        true,
    );
    let mut params = filters.params.clone();
    params.push(Value::Integer(100));
    params.push(Value::Integer(0));
    collect_query_plan_details_with_params(
        storage,
        &format!(
            "EXPLAIN QUERY PLAN {}",
            super::request_log_list_sql(&filters)
        ),
        params,
    )
}

fn request_log_count_plan_for_query(
    storage: &Storage,
    query: Option<&str>,
    status_filter: Option<&str>,
    start_ts: Option<i64>,
    end_ts: Option<i64>,
) -> Vec<String> {
    let filters = request_log_filters::build_request_log_filters(
        query,
        status_filter,
        start_ts,
        end_ts,
        storage.has_table("accounts").expect("check accounts table"),
        None,
        true,
    );
    collect_query_plan_details_with_params(
        storage,
        &format!(
            "EXPLAIN QUERY PLAN {}",
            super::request_log_count_sql(&filters)
        ),
        filters.params.clone(),
    )
}

/// 函数 `method_exact_query_matches_composite_index`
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
fn method_exact_query_matches_composite_index() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let details = request_log_list_plan_for_query(&storage, Some("method:=POST"), None, None, None);
    assert!(query_plan_uses_index(
        &details,
        "idx_request_logs_method_created_at_id"
    ));
}

/// 函数 `key_exact_query_matches_composite_index`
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
fn key_exact_query_matches_composite_index() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let details = request_log_list_plan_for_query(&storage, Some("key:=gk_1"), None, None, None);
    assert!(query_plan_uses_index(
        &details,
        "idx_request_logs_key_id_created_at_id"
    ));
}

#[test]
fn model_exact_query_matches_composite_index() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let details = request_log_list_plan_for_query(&storage, Some("model:=gpt-5"), None, None, None);
    assert!(query_plan_uses_index(
        &details,
        "idx_request_logs_model_created_at_id"
    ));
}

#[test]
fn route_strategy_exact_query_matches_composite_index() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let details = request_log_list_plan_for_query(
        &storage,
        Some("route_strategy:=balanced"),
        None,
        None,
        None,
    );
    assert!(query_plan_uses_index(
        &details,
        "idx_request_logs_route_strategy_created_at_id"
    ));
}

#[test]
fn actual_source_id_exact_query_matches_composite_index() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let details = request_log_list_plan_for_query(
        &storage,
        Some("actual_source_id:=acc_1"),
        None,
        None,
        None,
    );
    assert!(query_plan_uses_index(
        &details,
        "idx_request_logs_actual_source_id_created_at_id"
    ));
}

#[test]
fn count_query_without_token_search_avoids_token_stats_join() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let details =
        request_log_count_plan_for_query(&storage, None, Some("2xx"), Some(1000), Some(2000));

    assert!(query_plan_uses_index(
        &details,
        "idx_request_logs_status_code_created_at_id"
    ));
    assert!(!details
        .iter()
        .any(|detail| detail.contains("request_token_stats")));
}

#[test]
fn request_log_summary_uses_status_index_and_skips_unused_account_join() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let filters = request_log_filters::build_request_log_filters(
        None,
        Some("2xx"),
        Some(1000),
        Some(2000),
        storage.has_table("accounts").expect("check accounts table"),
        None,
        true,
    );
    assert!(!filters.uses_account_lookup);

    let details = collect_query_plan_details_with_params(
        &storage,
        &format!(
            "EXPLAIN QUERY PLAN {}",
            super::request_log_summary_sql(&filters)
        ),
        filters.params.clone(),
    );
    assert!(query_plan_uses_index(
        &details,
        "idx_request_logs_status_code_created_at_id"
    ));
    assert!(details
        .iter()
        .any(|detail| detail.contains("request_token_stats")));
    assert!(
        !details.iter().any(|detail| detail.contains("accounts")),
        "status-only request log summary should not join accounts, got {details:?}"
    );
}

#[test]
fn request_log_status_count_does_not_join_accounts_when_account_fields_are_unused() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let count = storage
        .count_request_logs(None, Some("2xx"), Some(1000), Some(2000))
        .expect("count request logs");
    assert_eq!(count, 0);

    let filters = request_log_filters::build_request_log_filters(
        None,
        Some("2xx"),
        Some(1000),
        Some(2000),
        storage.has_table("accounts").expect("check accounts table"),
        None,
        true,
    );
    assert!(!filters.uses_account_lookup);

    let details = collect_query_plan_details_with_params(
        &storage,
        &format!(
            "EXPLAIN QUERY PLAN {}",
            super::request_log_count_sql(&filters)
        ),
        filters.params.clone(),
    );
    assert!(
        !details.iter().any(|detail| detail.contains("accounts")),
        "status-only request log count should not join accounts, got {details:?}"
    );
}

#[test]
fn paginated_list_filters_logs_before_joining_token_stats() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let filters = request_log_filters::build_request_log_filters(
        Some("method:=POST"),
        None,
        None,
        None,
        storage.has_table("accounts").expect("check accounts table"),
        None,
        false,
    );
    let mut params = filters.params.clone();
    params.push(Value::Integer(20));
    params.push(Value::Integer(0));
    let details = collect_query_plan_details_with_params(
        &storage,
        &format!(
            "EXPLAIN QUERY PLAN {}",
            super::request_log_list_sql(&filters)
        ),
        params,
    );

    assert!(query_plan_uses_index(
        &details,
        "idx_request_logs_method_created_at_id"
    ));
    assert!(details
        .iter()
        .any(|detail| detail.contains("request_token_stats")));
}

#[test]
fn global_search_count_keeps_token_stats_join() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let details = request_log_count_plan_for_query(&storage, Some("42"), None, None, None);

    assert!(details
        .iter()
        .any(|detail| detail.contains("request_token_stats")));
}

/// 函数 `insert_request_log_with_token_stat_is_visible_via_join`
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
fn insert_request_log_with_token_stat_is_visible_via_join() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    let created_at = 123456_i64;
    let log = RequestLog {
        trace_id: Some("trc-1".to_string()),
        key_id: Some("gk_1".to_string()),
        account_id: Some("acc_1".to_string()),
        initial_account_id: Some("acc_1".to_string()),
        attempted_account_ids_json: Some(r#"["acc_1"]"#.to_string()),
        request_path: "/v1/responses".to_string(),
        original_path: Some("/v1/chat/completions".to_string()),
        adapted_path: Some("/v1/responses".to_string()),
        method: "POST".to_string(),
        request_type: Some("http".to_string()),
        route_strategy: Some("balanced".to_string()),
        route_source: Some("conversation_bound".to_string()),
        client_model: Some("gpt-5-client".to_string()),
        model: Some("gpt-5".to_string()),
        model_source: Some("gateway_override".to_string()),
        upstream_model: Some("gpt-provider-5".to_string()),
        actual_source_kind: Some("openai_account".to_string()),
        actual_source_id: Some("acc_1".to_string()),
        client_reasoning_effort: Some("low".to_string()),
        reasoning_effort: Some("medium".to_string()),
        reasoning_source: Some("api_key_profile".to_string()),
        service_tier: Some("fast".to_string()),
        effective_service_tier: Some("priority".to_string()),
        service_tier_source: Some("gateway_override".to_string()),
        response_adapter: Some("OpenAIChatCompletionsJson".to_string()),
        upstream_url: Some("https://example.test".to_string()),
        aggregate_api_supplier_name: None,
        aggregate_api_url: None,
        status_code: Some(200),
        duration_ms: Some(1234),
        first_response_ms: Some(456),
        input_tokens: None,
        cached_input_tokens: None,
        output_tokens: None,
        total_tokens: None,
        reasoning_output_tokens: None,
        estimated_cost_usd: None,
        error: None,
        created_at,
        ..Default::default()
    };

    let stat = RequestTokenStat {
        request_log_id: 0,
        key_id: log.key_id.clone(),
        account_id: log.account_id.clone(),
        model: log.model.clone(),
        input_tokens: Some(10),
        cached_input_tokens: Some(1),
        output_tokens: Some(2),
        total_tokens: Some(12),
        reasoning_output_tokens: Some(3),
        estimated_cost_usd: Some(0.123),
        created_at,
        ..RequestTokenStat::default()
    };

    let (_request_log_id, token_err) = storage
        .insert_request_log_with_token_stat(&log, &stat)
        .expect("insert request log with token stat");
    assert!(token_err.is_none(), "token stat should insert");

    let logs = storage
        .list_request_logs(None, 10)
        .expect("list request logs");
    assert_eq!(logs.len(), 1);
    let row = &logs[0];
    assert_eq!(row.trace_id.as_deref(), Some("trc-1"));
    assert_eq!(row.initial_account_id.as_deref(), Some("acc_1"));
    assert_eq!(
        row.attempted_account_ids_json.as_deref(),
        Some(r#"["acc_1"]"#)
    );
    assert_eq!(row.request_path, log.request_path);
    assert_eq!(row.original_path.as_deref(), Some("/v1/chat/completions"));
    assert_eq!(row.adapted_path.as_deref(), Some("/v1/responses"));
    assert_eq!(row.request_type.as_deref(), Some("http"));
    assert_eq!(row.route_strategy.as_deref(), Some("balanced"));
    assert_eq!(row.route_source.as_deref(), Some("conversation_bound"));
    assert_eq!(row.client_model.as_deref(), Some("gpt-5-client"));
    assert_eq!(row.model.as_deref(), Some("gpt-5"));
    assert_eq!(row.model_source.as_deref(), Some("gateway_override"));
    assert_eq!(row.upstream_model.as_deref(), Some("gpt-provider-5"));
    assert_eq!(row.actual_source_kind.as_deref(), Some("openai_account"));
    assert_eq!(row.actual_source_id.as_deref(), Some("acc_1"));
    assert_eq!(row.client_reasoning_effort.as_deref(), Some("low"));
    assert_eq!(row.reasoning_effort.as_deref(), Some("medium"));
    assert_eq!(row.reasoning_source.as_deref(), Some("api_key_profile"));
    assert_eq!(row.service_tier.as_deref(), Some("fast"));
    assert_eq!(row.effective_service_tier.as_deref(), Some("priority"));
    assert_eq!(row.service_tier_source.as_deref(), Some("gateway_override"));
    assert_eq!(row.first_response_ms, Some(456));
    assert_eq!(
        row.response_adapter.as_deref(),
        Some("OpenAIChatCompletionsJson")
    );
    assert_eq!(row.input_tokens, Some(10));
    assert_eq!(row.cached_input_tokens, Some(1));
    assert_eq!(row.output_tokens, Some(2));
    assert_eq!(row.total_tokens, Some(12));
    assert_eq!(row.reasoning_output_tokens, Some(3));
    assert_eq!(row.estimated_cost_usd, Some(0.123));
}

/// 函数 `token_stat_failure_still_commits_request_log`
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
fn token_stat_failure_still_commits_request_log() {
    let storage = Storage::open_in_memory().expect("open");
    // Only create request_logs table, so request_token_stats insert fails.
    storage
        .ensure_request_logs_table()
        .expect("ensure logs table");

    let created_at = 42_i64;
    let log = RequestLog {
        trace_id: Some("trc-2".to_string()),
        key_id: Some("gk_1".to_string()),
        account_id: Some("acc_1".to_string()),
        initial_account_id: Some("acc_1".to_string()),
        attempted_account_ids_json: Some(r#"["acc_1"]"#.to_string()),
        request_path: "/v1/responses".to_string(),
        original_path: Some("/v1/responses".to_string()),
        adapted_path: Some("/v1/responses".to_string()),
        method: "POST".to_string(),
        model: Some("gpt-5".to_string()),
        reasoning_effort: None,
        response_adapter: Some("Passthrough".to_string()),
        upstream_url: None,
        aggregate_api_supplier_name: None,
        aggregate_api_url: None,
        status_code: Some(200),
        duration_ms: None,
        first_response_ms: None,
        input_tokens: None,
        cached_input_tokens: None,
        output_tokens: None,
        total_tokens: None,
        reasoning_output_tokens: None,
        estimated_cost_usd: None,
        error: None,
        created_at,
        ..Default::default()
    };

    let stat = RequestTokenStat {
        request_log_id: 0,
        key_id: log.key_id.clone(),
        account_id: log.account_id.clone(),
        model: log.model.clone(),
        input_tokens: Some(1),
        cached_input_tokens: None,
        output_tokens: None,
        total_tokens: None,
        reasoning_output_tokens: None,
        estimated_cost_usd: None,
        created_at,
        ..RequestTokenStat::default()
    };

    let (_request_log_id, token_err) = storage
        .insert_request_log_with_token_stat(&log, &stat)
        .expect("insert request log with token stat");
    assert!(token_err.is_some(), "token stat insert should fail");

    let count: i64 = storage
        .conn
        .query_row("SELECT COUNT(1) FROM request_logs", [], |row| row.get(0))
        .expect("count request_logs");
    assert_eq!(count, 1);
}

/// 函数 `request_logs_support_backend_pagination_and_status_filters`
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
fn request_logs_support_backend_pagination_and_status_filters() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    for index in 0..5_i64 {
        let created_at = 1_000 + index;
        let status_code = match index {
            0 | 1 => Some(200),
            2 => Some(404),
            _ => Some(502),
        };
        let error = if status_code.unwrap_or_default() >= 500 {
            Some("upstream interrupted".to_string())
        } else {
            None
        };
        let request_log_id = storage
            .insert_request_log(&RequestLog {
                trace_id: Some(format!("trc-{index}")),
                key_id: Some("gk-log".to_string()),
                account_id: Some("acc-log".to_string()),
                initial_account_id: Some("acc-log".to_string()),
                attempted_account_ids_json: Some(r#"["acc-log"]"#.to_string()),
                request_path: format!("/v1/responses/{index}"),
                original_path: Some("/v1/responses".to_string()),
                adapted_path: Some("/v1/responses".to_string()),
                method: "POST".to_string(),
                model: Some("gpt-5".to_string()),
                reasoning_effort: Some("high".to_string()),
                response_adapter: Some("Passthrough".to_string()),
                upstream_url: Some("https://chatgpt.com/backend-api/codex/responses".to_string()),
                aggregate_api_supplier_name: None,
                aggregate_api_url: None,
                status_code,
                duration_ms: Some(200 + index),
                first_response_ms: None,
                input_tokens: None,
                cached_input_tokens: None,
                output_tokens: None,
                total_tokens: None,
                reasoning_output_tokens: None,
                estimated_cost_usd: None,
                error,
                created_at,
                ..Default::default()
            })
            .expect("insert request log");
        storage
            .insert_request_token_stat(&RequestTokenStat {
                request_log_id,
                key_id: Some("gk-log".to_string()),
                account_id: Some("acc-log".to_string()),
                model: Some("gpt-5".to_string()),
                input_tokens: Some(10 + index),
                cached_input_tokens: Some(1),
                output_tokens: Some(2),
                total_tokens: Some(20 + index),
                reasoning_output_tokens: Some(0),
                estimated_cost_usd: Some(0.01),
                created_at,
                ..RequestTokenStat::default()
            })
            .expect("insert token stat");
    }

    let page = storage
        .list_request_logs_paginated(None, Some("5xx"), None, None, 0, 1)
        .expect("list paginated logs");
    assert_eq!(page.len(), 1);
    assert_eq!(page[0].trace_id.as_deref(), Some("trc-4"));
    assert_eq!(page[0].input_tokens, Some(14));
    assert_eq!(page[0].total_tokens, Some(24));

    let total_5xx = storage
        .count_request_logs(None, Some("5xx"), None, None)
        .expect("count 5xx logs");
    assert_eq!(total_5xx, 2);
}

/// 函数 `request_logs_filtered_summary_aggregates_counts_and_tokens`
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
fn request_logs_filtered_summary_aggregates_counts_and_tokens() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    for (index, status_code, total_tokens, error) in [
        (0_i64, Some(200_i64), Some(30_i64), None),
        (1_i64, Some(200_i64), Some(50_i64), None),
        (2_i64, Some(502_i64), Some(70_i64), Some("upstream error")),
    ] {
        let created_at = 2_000 + index;
        let request_log_id = storage
            .insert_request_log(&RequestLog {
                trace_id: Some(format!("trc-sum-{index}")),
                key_id: Some("gk-sum".to_string()),
                account_id: Some("acc-sum".to_string()),
                initial_account_id: Some("acc-sum".to_string()),
                attempted_account_ids_json: Some(r#"["acc-sum"]"#.to_string()),
                request_path: "/v1/responses".to_string(),
                original_path: Some("/v1/responses".to_string()),
                adapted_path: Some("/v1/responses".to_string()),
                method: "POST".to_string(),
                model: Some("gpt-5".to_string()),
                reasoning_effort: Some("medium".to_string()),
                response_adapter: Some("Passthrough".to_string()),
                upstream_url: Some("https://chatgpt.com/backend-api/codex/responses".to_string()),
                aggregate_api_supplier_name: None,
                aggregate_api_url: None,
                status_code,
                duration_ms: Some(900),
                first_response_ms: None,
                input_tokens: None,
                cached_input_tokens: None,
                output_tokens: None,
                total_tokens: None,
                reasoning_output_tokens: None,
                estimated_cost_usd: None,
                error: error.map(|value| value.to_string()),
                created_at,
                ..Default::default()
            })
            .expect("insert request log");
        storage
            .insert_request_token_stat(&RequestTokenStat {
                request_log_id,
                key_id: Some("gk-sum".to_string()),
                account_id: Some("acc-sum".to_string()),
                model: Some("gpt-5".to_string()),
                input_tokens: None,
                cached_input_tokens: None,
                output_tokens: None,
                total_tokens,
                reasoning_output_tokens: Some(0),
                estimated_cost_usd: Some(0.01),
                created_at,
                ..RequestTokenStat::default()
            })
            .expect("insert token stat");
    }

    let summary = storage
        .summarize_request_logs_filtered(None, Some("all"), None, None)
        .expect("summarize filtered logs");
    assert_eq!(summary.count, 3);
    assert_eq!(summary.success_count, 2);
    assert_eq!(summary.error_count, 1);
    assert_eq!(summary.total_tokens, 80);
    assert_eq!(summary.estimated_cost_usd, 0.02);
}

#[test]
fn request_logs_summary_is_empty_after_logs_are_cleared() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    for (index, status_code, total_tokens, estimated_cost_usd) in [
        (0_i64, Some(200_i64), Some(30_i64), Some(0.01)),
        (1_i64, Some(502_i64), Some(70_i64), Some(0.02)),
    ] {
        let created_at = 3_000 + index;
        let request_log_id = storage
            .insert_request_log(&RequestLog {
                trace_id: Some(format!("trc-cleared-summary-{index}")),
                key_id: Some("gk-cleared-summary".to_string()),
                account_id: Some("acc-cleared-summary".to_string()),
                request_path: "/v1/responses".to_string(),
                method: "POST".to_string(),
                status_code,
                created_at,
                ..Default::default()
            })
            .expect("insert request log");
        storage
            .insert_request_token_stat(&RequestTokenStat {
                request_log_id,
                key_id: Some("gk-cleared-summary".to_string()),
                account_id: Some("acc-cleared-summary".to_string()),
                model: Some("gpt-5".to_string()),
                total_tokens,
                estimated_cost_usd,
                created_at,
                ..RequestTokenStat::default()
            })
            .expect("insert token stat");
    }

    storage.clear_request_logs().expect("clear request logs");

    let summary = storage
        .summarize_request_logs_filtered(None, None, None, None)
        .expect("summarize unfiltered cleared usage");
    assert_eq!(summary.count, 0);
    assert_eq!(summary.success_count, 0);
    assert_eq!(summary.error_count, 0);
    assert_eq!(summary.total_tokens, 0);
    assert_eq!(summary.estimated_cost_usd, 0.0);

    let hourly_summary = storage
        .summarize_request_logs_filtered(None, None, Some(0), Some(3_600))
        .expect("summarize hourly cleared usage");
    assert_eq!(hourly_summary.count, 0);
    assert_eq!(hourly_summary.success_count, 0);
    assert_eq!(hourly_summary.error_count, 0);
    assert_eq!(hourly_summary.total_tokens, 0);
    assert_eq!(hourly_summary.estimated_cost_usd, 0.0);

    let filtered = storage
        .summarize_request_logs_filtered(None, Some("5xx"), None, None)
        .expect("summarize filtered cleared logs");
    assert_eq!(filtered.count, 0);
    assert_eq!(filtered.total_tokens, 0);
}

#[test]
fn keyed_request_logs_summary_is_empty_after_logs_are_cleared() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    for (index, key_id, total_tokens) in [
        (0_i64, "gk-cleared-owned", Some(30_i64)),
        (1_i64, "gk-cleared-other", Some(70_i64)),
    ] {
        let created_at = 3_000 + index;
        let request_log_id = storage
            .insert_request_log(&RequestLog {
                trace_id: Some(format!("trc-keyed-cleared-summary-{index}")),
                key_id: Some(key_id.to_string()),
                request_path: "/v1/responses".to_string(),
                method: "POST".to_string(),
                status_code: Some(200),
                created_at,
                ..Default::default()
            })
            .expect("insert request log");
        storage
            .insert_request_token_stat(&RequestTokenStat {
                request_log_id,
                key_id: Some(key_id.to_string()),
                model: Some("gpt-5".to_string()),
                total_tokens,
                estimated_cost_usd: Some(0.01),
                created_at,
                ..RequestTokenStat::default()
            })
            .expect("insert token stat");
    }

    storage.clear_request_logs().expect("clear request logs");

    let summary = storage
        .summarize_request_logs_filtered_for_keys(
            None,
            None,
            None,
            None,
            &["gk-cleared-owned".to_string()],
        )
        .expect("summarize keyed cleared usage");
    assert_eq!(summary.count, 0);
    assert_eq!(summary.total_tokens, 0);

    let filtered = storage
        .summarize_request_logs_filtered_for_keys(
            None,
            Some("2xx"),
            None,
            None,
            &["gk-cleared-owned".to_string()],
        )
        .expect("summarize keyed filtered cleared logs");
    assert_eq!(filtered.count, 0);
    assert_eq!(filtered.total_tokens, 0);
}

#[test]
fn clear_request_logs_hides_billed_rows_without_discarding_billing_audit_data() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    let request_log_id = storage
        .insert_request_log(&RequestLog {
            trace_id: Some("trc-billed-clear".to_string()),
            key_id: Some("gk-billed-clear".to_string()),
            request_path: "/v1/responses".to_string(),
            method: "POST".to_string(),
            status_code: Some(200),
            created_at: 3_000,
            ..Default::default()
        })
        .expect("insert billed request log");
    storage
        .insert_request_token_stat(&RequestTokenStat {
            request_log_id,
            key_id: Some("gk-billed-clear".to_string()),
            model: Some("gpt-5.4-mini".to_string()),
            input_tokens: Some(12),
            cached_input_tokens: Some(2),
            output_tokens: Some(3),
            total_tokens: Some(13),
            reasoning_output_tokens: Some(1),
            estimated_cost_usd: Some(0.01),
            created_at: 3_000,
            ..RequestTokenStat::default()
        })
        .expect("insert billed token stat");
    storage
        .conn
        .execute(
            "INSERT INTO request_charge_snapshots(
               request_log_id, model_id, model_slug, tier_min_input_tokens, usage_source,
               input_tokens, cached_input_tokens, output_tokens,
               input_microusd_per_1m, cached_input_microusd_per_1m,
               output_microusd_per_1m, rate_multiplier_millis,
               base_cost_microusd, charged_cost_microusd, currency, created_at
             ) VALUES(
               ?1, NULL, 'gpt-5.4-mini', 0, 'actual',
               12, 2, 3, 100, 10, 200, 1000, 1, 1, 'USD', 3000
             )",
            [request_log_id],
        )
        .expect("insert charge snapshot");

    storage.clear_request_logs().expect("clear billed logs");

    assert_eq!(
        storage
            .count_request_logs(None, None, None, None)
            .expect("count visible logs"),
        0
    );
    assert!(storage
        .list_request_logs(None, 10)
        .expect("list visible logs")
        .is_empty());
    let visible_summary = storage
        .summarize_request_logs_filtered(None, None, None, None)
        .expect("summarize visible logs");
    assert_eq!(visible_summary.count, 0);
    assert_eq!(visible_summary.total_tokens, 0);

    let cleared_at: Option<i64> = storage
        .conn
        .query_row(
            "SELECT cleared_at FROM request_logs WHERE id = ?1",
            [request_log_id],
            |row| row.get(0),
        )
        .expect("read retained billed log");
    assert!(cleared_at.is_some());
    let snapshot_count: i64 = storage
        .conn
        .query_row(
            "SELECT COUNT(*) FROM request_charge_snapshots WHERE request_log_id = ?1",
            [request_log_id],
            |row| row.get(0),
        )
        .expect("count retained charge snapshot");
    assert_eq!(snapshot_count, 1);

    let usage = storage
        .summarize_request_logs_between(0, 3_600)
        .expect("summarize retained usage");
    assert_eq!(usage.input_tokens, 12);
    assert_eq!(usage.cached_input_tokens, 2);
    assert_eq!(usage.output_tokens, 3);
    assert_eq!(usage.reasoning_output_tokens, 1);

    storage
        .insert_request_log(&RequestLog {
            trace_id: Some("trc-after-clear".to_string()),
            request_path: "/v1/responses".to_string(),
            method: "POST".to_string(),
            status_code: Some(200),
            created_at: 3_001,
            ..Default::default()
        })
        .expect("insert log after clear");
    let visible_logs = storage
        .list_request_logs(None, 10)
        .expect("list logs after clear");
    assert_eq!(visible_logs.len(), 1);
    assert_eq!(visible_logs[0].trace_id.as_deref(), Some("trc-after-clear"));
}

#[test]
fn request_logs_support_time_range_filters() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    for (index, created_at) in [1_000_i64, 1_900_i64, 3_100_i64].into_iter().enumerate() {
        let request_log_id = storage
            .insert_request_log(&RequestLog {
                trace_id: Some(format!("trc-time-{index}")),
                key_id: Some("gk-time".to_string()),
                account_id: Some("acc-time".to_string()),
                request_path: "/v1/responses".to_string(),
                method: "POST".to_string(),
                status_code: Some(200),
                created_at,
                ..Default::default()
            })
            .expect("insert request log");
        storage
            .insert_request_token_stat(&RequestTokenStat {
                request_log_id,
                key_id: Some("gk-time".to_string()),
                account_id: Some("acc-time".to_string()),
                model: Some("gpt-5".to_string()),
                total_tokens: Some(10),
                estimated_cost_usd: Some(0.01),
                created_at,
                ..Default::default()
            })
            .expect("insert token stat");
    }

    let page = storage
        .list_request_logs_paginated(None, None, Some(1_500), Some(3_000), 0, 10)
        .expect("list paginated logs");
    assert_eq!(page.len(), 1);
    assert_eq!(page[0].trace_id.as_deref(), Some("trc-time-1"));

    let total = storage
        .count_request_logs(None, None, Some(1_500), Some(3_000))
        .expect("count logs");
    assert_eq!(total, 1);

    let summary = storage
        .summarize_request_logs_filtered(None, None, Some(900), Some(2_000))
        .expect("summarize time range");
    assert_eq!(summary.count, 2);
    assert_eq!(summary.total_tokens, 20);
}

#[test]
fn request_log_queries_short_circuit_empty_time_ranges() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let request_log_id = storage
        .insert_request_log(&RequestLog {
            trace_id: Some("trc-empty-range".to_string()),
            key_id: Some("gk-empty-range".to_string()),
            account_id: Some("acc-empty-range".to_string()),
            request_path: "/v1/responses".to_string(),
            method: "POST".to_string(),
            status_code: Some(200),
            created_at: 1_000,
            ..Default::default()
        })
        .expect("insert request log");
    storage
        .insert_request_token_stat(&RequestTokenStat {
            request_log_id,
            key_id: Some("gk-empty-range".to_string()),
            account_id: Some("acc-empty-range".to_string()),
            model: Some("gpt-5".to_string()),
            total_tokens: Some(10),
            estimated_cost_usd: Some(0.01),
            created_at: 1_000,
            ..RequestTokenStat::default()
        })
        .expect("insert token stat");

    let key_ids = ["gk-empty-range".to_string()];
    assert!(storage
        .list_request_logs_paginated(None, None, Some(2_000), Some(2_000), 0, 20)
        .expect("list empty range")
        .is_empty());
    assert!(
        storage
            .list_request_logs_paginated_for_keys(
                None,
                None,
                Some(2_000),
                Some(2_000),
                0,
                20,
                &key_ids,
            )
            .expect("list keyed empty range")
            .is_empty()
    );
    assert_eq!(
        storage
            .count_request_logs(None, None, Some(2_000), Some(2_000))
            .expect("count empty range"),
        0
    );
    assert_eq!(
        storage
            .count_request_logs_for_keys(None, None, Some(2_000), Some(2_000), &key_ids)
            .expect("count keyed empty range"),
        0
    );
    assert_eq!(
        storage
            .summarize_request_logs_filtered(None, None, Some(2_000), Some(2_000))
            .expect("summarize empty range")
            .count,
        0
    );
    assert_eq!(
        storage
            .summarize_request_logs_filtered_for_keys(
                None,
                None,
                Some(2_000),
                Some(2_000),
                &key_ids,
            )
            .expect("summarize keyed empty range")
            .count,
        0
    );
}

#[test]
fn request_log_prune_helper_uses_created_at_index() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    let details = collect_query_plan_details_with_params(
        &storage,
        &format!(
            "EXPLAIN QUERY PLAN {}",
            super::prune_request_logs_before_sql()
        ),
        vec![Value::Integer(1_000)],
    );

    assert!(
        query_plan_uses_index(&details, "idx_request_logs_created_at_id")
            || query_plan_uses_index(&details, "idx_request_logs_created_at"),
        "request log prune should use a created_at index, got {details:?}"
    );
}

#[test]
fn prune_request_logs_before_short_circuits_non_positive_cutoff() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    storage
        .insert_request_log(&RequestLog {
            trace_id: Some("trc-prune-cutoff".to_string()),
            key_id: Some("key-prune-cutoff".to_string()),
            request_path: "/v1/responses".to_string(),
            method: "POST".to_string(),
            status_code: Some(200),
            created_at: 1_000,
            ..Default::default()
        })
        .expect("insert request log");

    let deleted = storage
        .prune_request_logs_before(0)
        .expect("prune non-positive cutoff");
    assert_eq!(deleted, 0);

    let total = storage
        .count_request_logs(None, None, None, None)
        .expect("count logs after prune");
    assert_eq!(total, 1);
}

#[test]
fn request_logs_for_empty_key_sets_return_empty_results() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let empty_keys = vec![" ".to_string(), String::new()];

    let logs = storage
        .list_request_logs_paginated_for_keys(None, None, None, None, 0, 20, &empty_keys)
        .expect("list logs for empty keys");
    assert!(logs.is_empty());

    let total = storage
        .count_request_logs_for_keys(None, None, None, None, &empty_keys)
        .expect("count logs for empty keys");
    assert_eq!(total, 0);

    let filtered = storage
        .summarize_request_logs_filtered_for_keys(None, None, None, None, &empty_keys)
        .expect("summarize logs for empty keys");
    assert_eq!(filtered.count, 0);
    assert_eq!(filtered.total_tokens, 0);

    let today = storage
        .summarize_request_logs_between_for_keys(0, 10_000, &empty_keys)
        .expect("summarize today for empty keys");
    assert_eq!(today.input_tokens, 0);
    assert_eq!(today.estimated_cost_usd, 0.0);
}

#[test]
fn request_log_today_summary_for_keys_short_circuits_empty_range() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    let today = storage
        .summarize_request_logs_between_for_keys(10_000, 10_000, &["key-a".to_string()])
        .expect("summarize today for empty range");

    assert_eq!(today.input_tokens, 0);
    assert_eq!(today.cached_input_tokens, 0);
    assert_eq!(today.output_tokens, 0);
    assert_eq!(today.reasoning_output_tokens, 0);
    assert_eq!(today.estimated_cost_usd, 0.0);
}

#[test]
fn request_log_today_summary_for_small_key_sets_filters_raw_and_hourly_usage() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    let request_log_id = storage
        .insert_request_log(&RequestLog {
            trace_id: Some("trc-small-key-filter".to_string()),
            key_id: Some("key-a".to_string()),
            request_path: "/v1/responses".to_string(),
            method: "POST".to_string(),
            status_code: Some(200),
            created_at: 5_000,
            ..Default::default()
        })
        .expect("insert request log");
    storage
        .insert_request_token_stat(&RequestTokenStat {
            request_log_id,
            key_id: Some("key-a".to_string()),
            model: Some("gpt-5".to_string()),
            input_tokens: Some(10),
            cached_input_tokens: Some(2),
            output_tokens: Some(5),
            total_tokens: Some(13),
            estimated_cost_usd: Some(0.01),
            created_at: 5_000,
            ..RequestTokenStat::default()
        })
        .expect("insert selected token stat");
    storage
        .insert_request_token_stat(&RequestTokenStat {
            request_log_id: request_log_id + 1,
            key_id: Some("key-b".to_string()),
            model: Some("gpt-5".to_string()),
            input_tokens: Some(100),
            cached_input_tokens: Some(0),
            output_tokens: Some(50),
            total_tokens: Some(150),
            estimated_cost_usd: Some(1.00),
            created_at: 5_000,
            ..RequestTokenStat::default()
        })
        .expect("insert unselected token stat");
    storage
        .rollup_all_request_token_stats()
        .expect("roll up token stats");

    let summary = storage
        .summarize_request_logs_between_for_keys(0, 7_200, &["key-a".to_string()])
        .expect("summarize selected key usage");

    assert_eq!(summary.input_tokens, 10);
    assert_eq!(summary.cached_input_tokens, 2);
    assert_eq!(summary.output_tokens, 5);
    assert_eq!(summary.estimated_cost_usd, 0.01);
}

#[test]
fn request_logs_zero_limit_returns_empty_results() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");
    storage
        .insert_request_log(&RequestLog {
            trace_id: Some("trc-zero-limit".to_string()),
            key_id: Some("key-zero-limit".to_string()),
            request_path: "/v1/responses".to_string(),
            method: "POST".to_string(),
            status_code: Some(200),
            created_at: 5_000,
            ..Default::default()
        })
        .expect("insert request log");

    let logs = storage
        .list_request_logs_paginated(None, None, None, None, 0, 0)
        .expect("list logs with zero limit");
    assert!(logs.is_empty());

    let keyed_logs = storage
        .list_request_logs_paginated_for_keys(
            None,
            None,
            None,
            None,
            0,
            0,
            &["key-zero-limit".to_string()],
        )
        .expect("list keyed logs with zero limit");
    assert!(keyed_logs.is_empty());
}

#[test]
fn request_logs_for_large_key_sets_use_temp_filter() {
    let storage = Storage::open_in_memory().expect("open");
    storage.init().expect("init");

    let request_log_id = storage
        .insert_request_log(&RequestLog {
            trace_id: Some("trc-large-key-filter".to_string()),
            key_id: Some("key-0949".to_string()),
            account_id: Some("acc-large-key-filter".to_string()),
            request_path: "/v1/responses".to_string(),
            method: "POST".to_string(),
            status_code: Some(200),
            created_at: 5_000,
            ..Default::default()
        })
        .expect("insert request log");
    storage
        .insert_request_token_stat(&RequestTokenStat {
            request_log_id,
            key_id: Some("key-0949".to_string()),
            account_id: Some("acc-large-key-filter".to_string()),
            model: Some("gpt-5".to_string()),
            input_tokens: Some(30),
            cached_input_tokens: Some(5),
            output_tokens: Some(10),
            total_tokens: Some(40),
            reasoning_output_tokens: Some(2),
            estimated_cost_usd: Some(0.04),
            created_at: 5_000,
            ..RequestTokenStat::default()
        })
        .expect("insert token stat");

    // More than SQLITE_IN_CLAUSE_BATCH_SIZE keys forces the shared temp-table
    // path, preventing SQLite host-parameter overflows on member dashboards.
    let key_ids = (0..950)
        .map(|index| format!("key-{index:04}"))
        .collect::<Vec<_>>();

    let total = storage
        .count_request_logs_for_keys(None, None, None, None, &key_ids)
        .expect("count logs for large key set");
    assert_eq!(total, 1);

    let logs = storage
        .list_request_logs_paginated_for_keys(None, None, None, None, 0, 20, &key_ids)
        .expect("list logs for large key set");
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].trace_id.as_deref(), Some("trc-large-key-filter"));

    let summary = storage
        .summarize_request_logs_between_for_keys(4_000, 6_000, &key_ids)
        .expect("summarize today for large key set");
    assert_eq!(summary.input_tokens, 30);
    assert_eq!(summary.output_tokens, 10);
    assert_eq!(summary.estimated_cost_usd, 0.04);
}

#[test]
fn visible_log_pages_use_covering_order_after_upgrade() {
    let storage = Storage::open_in_memory().unwrap();
    storage.init().unwrap();
    storage
        .conn
        .execute_batch(
            "DROP INDEX idx_request_logs_created_at_id;
         CREATE INDEX idx_request_logs_created_at_id ON request_logs(created_at DESC, id DESC);
         DELETE FROM schema_migrations WHERE version = '148_request_logs_visible_order';",
        )
        .unwrap();
    storage.init().unwrap();
    let plan = request_log_list_plan_for_query(&storage, None, None, None, None);
    assert!(
        plan.iter()
            .any(|line| line.contains("covering index idx_request_logs_created_at_id")),
        "{plan:?}"
    );
}

#[test]
fn log_summary_invalidates_on_changes_and_never_caches_uncommitted_rows() {
    let storage = Storage::open_in_memory().unwrap();
    storage.init().unwrap();
    let all = || {
        storage
            .summarize_request_logs_filtered(None, None, None, None)
            .unwrap()
    };
    assert_eq!(all().count, 0);
    let id = storage
        .insert_request_log(&RequestLog {
            key_id: Some("mine".into()),
            request_path: "/v1/responses".into(),
            method: "POST".into(),
            status_code: Some(200),
            created_at: 100,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(all().count, 1);
    assert_eq!(all().total_tokens, 0);
    storage
        .insert_request_token_stat(&RequestTokenStat {
            request_log_id: id,
            total_tokens: Some(42),
            created_at: 100,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(all().total_tokens, 42);
    for (query, status, start, end) in [
        (Some("key:=other"), None, None, None),
        (None, Some("error"), None, None),
        (None, None, Some(101), None),
        (None, None, None, Some(99)),
    ] {
        assert_eq!(
            storage
                .summarize_request_logs_filtered(query, status, start, end)
                .unwrap()
                .count,
            0
        );
        assert_eq!(all().count, 1);
    }
    let hide = "UPDATE request_logs SET cleared_at = 110";
    {
        let tx = storage.conn.transaction().unwrap();
        tx.execute(hide, []).unwrap();
        assert_eq!(all().count, 0);
    }
    assert_eq!(all().count, 1);
    storage.conn.execute_batch("BEGIN").unwrap();
    storage.conn.execute(hide, []).unwrap();
    assert_eq!(all().count, 0);
    storage.conn.execute_batch("ROLLBACK").unwrap();
    assert_eq!(all().count, 1);
    storage.clear_request_logs().unwrap();
    assert_eq!(all().count, 0);
}
