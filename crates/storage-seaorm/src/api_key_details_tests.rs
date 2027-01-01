use super::*;
use crate::{RequestTokenStatRecord, RequestTokenStatsRepository, SeaOrmStorage};
use codexmanager_core::storage::StorageBackendKind;

fn fixture_key(suffix: &str, stamp: i64) -> ApiKeyRecord {
    ApiKeyRecord {
        id: format!("api-details-{suffix}"),
        name: Some("original".into()),
        model_slug: Some("gpt-test".into()),
        reasoning_effort: None,
        service_tier: None,
        rotation_strategy: "account_rotation".into(),
        aggregate_api_id: None,
        account_plan_filter: None,
        account_group_filter: Some("group-a".into()),
        client_type: "codex".into(),
        protocol_type: "openai_compat".into(),
        auth_scheme: "authorization_bearer".into(),
        upstream_base_url: None,
        static_headers_json: None,
        key_hash: format!("hash-{suffix}"),
        status: "active".into(),
        created_at: stamp,
        last_used_at: None,
    }
}

pub(crate) async fn exercise(db: &DatabaseConnection, suffix: &str, stamp: i64) {
    let key = fixture_key(suffix, stamp);
    let id = key.id.clone();
    ApiKeyDetailsRepository::create(db, key.clone(), "fixture-secret".into(), Some(100))
        .await
        .expect("atomic create");
    assert_eq!(
        ApiKeyDetailsRepository::secret(db, &id)
            .await
            .unwrap()
            .as_deref(),
        Some("fixture-secret")
    );
    assert_eq!(
        ApiKeyDetailsRepository::quota(db, &id).await.unwrap(),
        Some(100)
    );
    let mut duplicate = key.clone();
    duplicate.id.push_str("-duplicate");
    assert!(ApiKeyDetailsRepository::create(
        db,
        duplicate.clone(),
        "replacement".into(),
        Some(500)
    )
    .await
    .is_err());
    assert!(ApiKeysRepository::get(db, &duplicate.id)
        .await
        .unwrap()
        .is_none());
    assert!(ApiKeyDetailsRepository::secret(db, &duplicate.id)
        .await
        .unwrap()
        .is_none());
    assert!(
        ApiKeyDetailsRepository::update(db, &id, Some(Some(500)), |key| {
            key.name = Some("must roll back".into());
            Err("invalid routing".into())
        })
        .await
        .is_err()
    );
    assert_eq!(
        ApiKeysRepository::get(db, &id)
            .await
            .unwrap()
            .unwrap()
            .name
            .as_deref(),
        Some("original")
    );
    assert_eq!(
        ApiKeyDetailsRepository::quota(db, &id).await.unwrap(),
        Some(100)
    );
    ApiKeyDetailsRepository::update(db, &id, Some(None), |key| {
        key.status = "disabled".into();
        Ok(())
    })
    .await
    .unwrap();
    assert_eq!(
        ApiKeysRepository::get(db, &id)
            .await
            .unwrap()
            .unwrap()
            .status,
        "disabled"
    );
    assert_eq!(ApiKeyDetailsRepository::quota(db, &id).await.unwrap(), None);

    record_usage_with_rollups(db, &id, stamp).await;
    assert_usage_and_delete(db, id, stamp).await;
}

async fn record_usage_with_rollups(db: &DatabaseConnection, id: &str, stamp: i64) {
    let stat = RequestTokenStatRecord {
        request_log_id: stamp,
        key_id: Some(id.to_owned()),
        account_id: None,
        model: Some("gpt-test".into()),
        actual_source_kind: None,
        actual_source_id: None,
        input_tokens: Some(40),
        cached_input_tokens: Some(10),
        output_tokens: Some(5),
        total_tokens: None,
        reasoning_output_tokens: Some(3),
        estimated_cost_usd: Some(0.1),
        usage_included: true,
        created_at: stamp,
    };
    RequestTokenStatsRepository::upsert(db, stat.clone())
        .await
        .unwrap();
    let mut excluded = stat;
    excluded.request_log_id += 1;
    excluded.usage_included = false;
    excluded.total_tokens = Some(10000);
    RequestTokenStatsRepository::upsert(db, excluded)
        .await
        .unwrap();
    crate::api_key_rollups::hourly::ActiveModel {
        bucket_start: Set(stamp),
        bucket_end: Set(stamp + 3600),
        key_id: Set(id.to_owned()),
        account_id: Set(String::new()),
        model: Set("gpt-test".into()),
        actual_source_kind: Set(String::new()),
        actual_source_id: Set(String::new()),
        owner_user_id: Set(String::new()),
        input_tokens: Set(20),
        cached_input_tokens: Set(0),
        output_tokens: Set(5),
        total_tokens: Set(25),
        reasoning_output_tokens: Set(2),
        estimated_cost_usd: Set(0.2),
        request_count: Set(1),
        success_count: Set(1),
        error_count: Set(0),
        updated_at: Set(stamp),
    }
    .insert(db)
    .await
    .unwrap();
    crate::api_key_rollups::legacy::ActiveModel {
        key_id: Set(id.to_owned()),
        account_id: Set(String::new()),
        model: Set("gpt-test".into()),
        input_tokens: Set(8),
        cached_input_tokens: Set(0),
        output_tokens: Set(2),
        total_tokens: Set(10),
        reasoning_output_tokens: Set(0),
        estimated_cost_usd: Set(0.3),
        source_rows: Set(1),
        updated_at: Set(stamp),
    }
    .insert(db)
    .await
    .unwrap();
}

async fn assert_usage_and_delete(db: &DatabaseConnection, id: String, stamp: i64) {
    assert_eq!(
        ApiKeyDetailsRepository::token_usage(db, &id).await.unwrap(),
        70
    );
    let keys = [id.clone()];
    let bounded =
        ApiKeyDetailsRepository::usage_by_key_model(db, Some(stamp), Some(stamp + 1), Some(&keys))
            .await
            .unwrap();
    assert_eq!(bounded.len(), 1);
    assert_eq!(bounded[0].total_tokens, 60);
    assert_eq!(bounded[0].input_tokens, 60);
    assert_eq!(bounded[0].reasoning_output_tokens, 5);
    assert!((bounded[0].estimated_cost_usd - 0.3).abs() < 0.00001);
    assert!(
        ApiKeyDetailsRepository::usage_by_key_model(db, None, None, Some(&[]))
            .await
            .unwrap()
            .is_empty()
    );
    let hostile = [format!("{id}' OR 1=1 --")];
    assert!(
        ApiKeyDetailsRepository::usage_by_key_model(db, None, None, Some(&hostile))
            .await
            .unwrap()
            .is_empty()
    );
    ApiKeyDetailsRepository::delete(db, &id).await.unwrap();
    assert!(ApiKeysRepository::get(db, &id).await.unwrap().is_none());
    assert!(ApiKeyDetailsRepository::secret(db, &id)
        .await
        .unwrap()
        .is_none());
    assert_eq!(
        ApiKeyDetailsRepository::token_usage(db, &id).await.unwrap(),
        70,
        "deleting keys preserves historical accounting"
    );
}

#[tokio::test]
async fn atomic_api_keys_preserve_secrets_quotas_and_archived_accounting() {
    let storage = SeaOrmStorage::connect(StorageBackendKind::Sqlite, "sqlite::memory:")
        .await
        .unwrap();
    storage.migrate().await.unwrap();
    exercise(storage.connection(), "sqlite", 1000).await;
}

#[tokio::test]
async fn quota_overview_counts_only_current_keys_and_clamps_each_remaining_limit() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let storage = SeaOrmStorage::connect(StorageBackendKind::Sqlite, "sqlite::memory:")
        .await
        .unwrap();
    storage.migrate().await.unwrap();
    let db = storage.connection();
    for (suffix, stamp, limit) in [
        ("limited", 1000, Some(100)),
        ("over", 2000, Some(50)),
        ("idle", 3000, Some(200)),
        ("unlimited", 4000, None),
        ("deleted", 5000, Some(150)),
    ] {
        let key = fixture_key(suffix, stamp);
        let id = key.id.clone();
        ApiKeyDetailsRepository::create(db, key, "fixture-secret".into(), limit)
            .await
            .unwrap();
        if suffix != "idle" {
            record_usage_with_rollups(db, &id, stamp).await;
        }
        if suffix == "deleted" {
            ApiKeyDetailsRepository::delete(db, &id).await.unwrap();
        }
    }
    let queries = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&queries);
    let mut measured = db.clone();
    measured.set_metric_callback(move |_| {
        count.fetch_add(1, Ordering::Relaxed);
    });
    let stats = ApiKeyDetailsRepository::quota_overview_stats(&measured)
        .await
        .unwrap();
    let query_count = queries.load(Ordering::Relaxed);
    assert!(
        (1..=2).contains(&query_count),
        "expected at most two queries, got {query_count}"
    );
    assert_eq!(stats.key_count, 4);
    assert_eq!(stats.limited_key_count, 3);
    assert_eq!(stats.total_limit_tokens, 350);
    assert_eq!(stats.total_used_tokens, 210);
    assert_eq!(stats.total_remaining_tokens, 230);
    assert!((stats.estimated_cost_usd - 1.8).abs() < 0.00001);
}
