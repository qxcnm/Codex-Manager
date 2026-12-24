use rusqlite::{Connection, Result};
use std::collections::HashSet;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};

mod traits;
pub use traits::*;

mod account_bps;
mod account_manager;
pub use account_bps::AccountBpsSettings;
mod account_metadata;
mod account_proxy_settings;
mod account_reset_warmups;
mod account_subscriptions;
mod accounts;
mod accounts_sql;
mod agent_identities;
mod aggregate_apis;
mod aggregate_apis_sql;
mod api_key_quota_limits;
mod api_keys;
mod codex_skill_repositories;
mod conversation_bindings;
mod events;
mod key_id_filters;
mod model_billing_v2;
mod model_catalog_v2;
mod model_display_order;
mod model_groups;
mod model_options;
mod model_price_rules;
mod model_sources;
mod plugins;
mod proxy_profiles;
mod proxy_tests;
mod quota_pools;
mod request_log_filters;
mod request_log_payload_batch;
mod request_log_payload_purge;
mod request_log_payload_store;
pub mod request_log_query;
mod request_logs;
mod service_health;
pub use service_health::{service_health_sample_sql, ServiceHealthLogSample, ServiceHealthRecord};
mod storage_space;
pub use request_log_payload_purge::RequestLogPayloadPurgeProgress;
use request_log_payload_purge::REQUEST_LOG_PAYLOAD_GENERATION_TABLES;
pub use storage_space::{
    wal_checkpoint_pending, DatabaseSpaceUsage, WalCheckpointOutcome, AUTO_VACUUM_FULL,
    AUTO_VACUUM_INCREMENTAL, AUTO_VACUUM_NONE,
};
mod request_token_stats;
mod reset_credit_operations;
mod settings;
mod tokens;
mod usage;

pub use account_reset_warmups::AccountResetWarmupTarget;
pub use model_billing_v2::{
    compute_charge_v2, ChargeComputationV2, ChargeSnapshotInputV2, ChargeSnapshotV2,
    ModelPriceTierV2, SETTLED_SPEND_SQL,
};
pub use model_catalog_v2::{
    validate_managed_model_price_v2, validate_managed_model_v2, ManagedModelBatchStateV2Update,
    ManagedModelPriceV2Update, ManagedModelRouteEnsureResultV2, ManagedModelRouteEnsureV2,
    ManagedModelStateV2Update, ManagedModelV2, ManagedModelV2Upsert, ModelCatalogV2Stats,
    ModelFastPolicyV2, ModelPriceV2, ModelRouteV2, ResolvedModelCapabilitiesV2,
};
pub use model_display_order::{validate_managed_model_reorder_v2, ManagedModelReorderV2Params};
mod model_route_policy;
pub use model_route_policy::ModelRoutePolicyV2;
pub use proxy_profiles::derive_proxy_profile_url_metadata;
pub use request_log_payload_batch::{is_sqlite_busy_error, RequestLogPayloadBatch};
pub use request_log_payload_store::{
    RequestLogPayloadFull, RequestLogPayloadManifest, RequestLogPayloadManifestInput,
    RequestLogPayloadManifestWrite, RequestLogPayloadParentHint, RequestLogPayloadPart,
    RequestLogUpstreamAttempt,
};
pub use reset_credit_operations::{
    ResetCreditOperation, ResetCreditOperationClaim, ResetCreditOperationStatus,
    ResetCreditOperationUpdate,
};

#[derive(Debug, Clone)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub issuer: String,
    pub chatgpt_account_id: Option<String>,
    pub workspace_id: Option<String>,
    pub group_name: Option<String>,
    pub sort: i64,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountAgentIdentity {
    pub account_id: String,
    pub agent_runtime_id: String,
    pub agent_private_key: String,
    pub task_id: Option<String>,
    pub chatgpt_user_id: String,
    pub chatgpt_account_is_fedramp: bool,
    pub auth_mode: String,
    pub workspace_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct AccountAuthRefreshTarget {
    pub id: String,
    pub label: String,
    pub issuer: String,
}

#[derive(Debug, Clone)]
pub struct AccountTokenRefreshIssuer {
    pub id: String,
    pub issuer: String,
}

#[derive(Debug, Clone)]
pub struct AccountDirectAuthProfile {
    pub id: String,
    pub issuer: String,
    pub chatgpt_account_id: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct AccountUsageRefreshTarget {
    pub id: String,
    pub status: String,
    pub workspace_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AccountUsageRefreshTokenTarget {
    pub account_id: String,
    pub workspace_id: Option<String>,
    pub token: Token,
}

#[derive(Debug, Clone)]
pub struct AccountWorkspaceIdentity {
    pub id: String,
    pub chatgpt_account_id: Option<String>,
    pub workspace_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AccountUpsertState {
    pub group_name: Option<String>,
    pub sort: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct AccountCodexProfileCandidate {
    pub id: String,
    pub label: String,
    pub issuer: String,
    pub chatgpt_account_id: Option<String>,
    pub workspace_id: Option<String>,
    pub group_name: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct AccountCleanupCandidate {
    pub id: String,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct AccountQuotaSourceSummary {
    pub id: String,
    pub label: String,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct AccountQuotaPoolSource {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone)]
pub struct AccountDashboardSourceMetadata {
    pub id: String,
    pub label: String,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct AccountImportSnapshot {
    pub id: String,
    pub label: String,
    pub issuer: String,
    pub chatgpt_account_id: Option<String>,
    pub workspace_id: Option<String>,
    pub sort: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct AccountListSummaryRow {
    pub id: String,
    pub label: String,
    pub group_name: Option<String>,
    pub sort: i64,
    pub status: String,
}

#[derive(Debug, Clone, Default)]
pub struct AccountSummaryStorageSnapshot {
    pub preferred_account_id: Option<String>,
    pub status_reasons: std::collections::HashMap<String, String>,
    pub tokens: Vec<AccountTokenPlan>,
    pub usage_snapshots: Vec<UsageSnapshotRecord>,
    pub metadata: Vec<AccountMetadata>,
    pub subscriptions: Vec<AccountSubscription>,
    pub model_assignments: Vec<QuotaSourceModelAssignment>,
    pub quota_overrides: Vec<AccountQuotaCapacityOverride>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AccountSummaryStorageSnapshotOptions {
    pub include_preferred: bool,
    pub include_status_reasons: bool,
    pub include_tokens: bool,
    pub include_details: bool,
}

impl Default for AccountSummaryStorageSnapshotOptions {
    fn default() -> Self {
        Self {
            include_preferred: true,
            include_status_reasons: true,
            include_tokens: true,
            include_details: true,
        }
    }
}

impl AccountSummaryStorageSnapshotOptions {
    pub fn light() -> Self {
        Self {
            include_preferred: true,
            include_status_reasons: true,
            include_tokens: true,
            include_details: false,
        }
    }

    pub fn dashboard_light() -> Self {
        Self {
            include_preferred: false,
            include_status_reasons: false,
            include_tokens: false,
            include_details: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountStatusCount {
    pub status: String,
    pub count: i64,
}

#[derive(Debug, Clone)]
pub struct AccountMetadata {
    pub account_id: String,
    pub note: Option<String>,
    pub tags: Option<String>,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct AccountSubscription {
    pub account_id: String,
    pub has_subscription: bool,
    pub account_plan_type: Option<String>,
    pub plan_type: Option<String>,
    pub expires_at: Option<i64>,
    pub renews_at: Option<i64>,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct AccountProxySettings {
    pub account_id: String,
    pub enabled: bool,
    pub proxy_source: Option<String>,
    pub proxy_profile_id: Option<String>,
    pub proxy_url: Option<String>,
    pub status: String,
    pub latency_ms: Option<i64>,
    pub last_download_mbps: Option<f64>,
    pub last_upload_mbps: Option<f64>,
    pub last_check_at: Option<i64>,
    pub last_error: Option<String>,
    pub ip: Option<String>,
    pub country_code: Option<String>,
    pub country_name: Option<String>,
    pub region_name: Option<String>,
    pub city_name: Option<String>,
    pub geo_checked_at: Option<i64>,
    pub geo_error: Option<String>,
    pub asn: Option<i64>,
    pub as_org: Option<String>,
    pub isp: Option<String>,
    pub as_domain: Option<String>,
    pub timezone_id: Option<String>,
    pub timezone_offset: Option<i64>,
    pub timezone_utc: Option<String>,
    pub flag_img_url: Option<String>,
    pub flag_emoji: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ProxyProfile {
    pub id: String,
    pub name: String,
    pub proxy_url: String,
    pub proxy_url_redacted: String,
    pub scheme: Option<String>,
    pub host: Option<String>,
    pub port: Option<i64>,
    pub enabled: bool,
    pub status: String,
    pub last_error: Option<String>,
    pub last_url_latency_ms: Option<i64>,
    pub last_download_mbps: Option<f64>,
    pub last_upload_mbps: Option<f64>,
    pub last_tested_at: Option<i64>,
    pub ip: Option<String>,
    pub country_code: Option<String>,
    pub country_name: Option<String>,
    pub region_name: Option<String>,
    pub city_name: Option<String>,
    pub asn: Option<i64>,
    pub as_org: Option<String>,
    pub isp: Option<String>,
    pub as_domain: Option<String>,
    pub flag_img_url: Option<String>,
    pub flag_emoji: Option<String>,
    pub timezone_id: Option<String>,
    pub timezone_offset: Option<i64>,
    pub timezone_utc: Option<String>,
    pub tags_json: Option<String>,
    pub notes: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ProxyProfileCreateInput {
    pub id: String,
    pub name: String,
    pub proxy_url: String,
    pub enabled: bool,
    pub tags_json: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ProxyProfileUpdateInput {
    pub id: String,
    pub name: Option<String>,
    pub proxy_url: Option<String>,
    pub enabled: Option<bool>,
    pub status: Option<String>,
    pub last_error: Option<String>,
    pub last_url_latency_ms: Option<i64>,
    pub last_download_mbps: Option<f64>,
    pub last_upload_mbps: Option<f64>,
    pub last_tested_at: Option<i64>,
    pub ip: Option<String>,
    pub country_code: Option<String>,
    pub country_name: Option<String>,
    pub region_name: Option<String>,
    pub city_name: Option<String>,
    pub asn: Option<i64>,
    pub as_org: Option<String>,
    pub isp: Option<String>,
    pub as_domain: Option<String>,
    pub flag_img_url: Option<String>,
    pub flag_emoji: Option<String>,
    pub timezone_id: Option<String>,
    pub timezone_offset: Option<i64>,
    pub timezone_utc: Option<String>,
    pub tags_json: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ProxyProfileUrlTest {
    pub id: i64,
    pub proxy_profile_id: String,
    pub status: String,
    pub url_latency_ms: Option<i64>,
    pub status_code: Option<i64>,
    pub test_url: String,
    pub final_url: Option<String>,
    pub redirected: bool,
    pub tested_at: i64,
    pub error_code: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ProxyProfileUrlTestInsertInput {
    pub proxy_profile_id: String,
    pub status: String,
    pub url_latency_ms: Option<i64>,
    pub status_code: Option<i64>,
    pub test_url: String,
    pub final_url: Option<String>,
    pub redirected: bool,
    pub tested_at: i64,
    pub error_code: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProxyProfileUrlMetadata {
    pub proxy_url_redacted: String,
    pub scheme: Option<String>,
    pub host: Option<String>,
    pub port: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct ProxySpeedTest {
    pub id: i64,
    pub scope: String,
    pub proxy_profile_id: Option<String>,
    pub account_id: Option<String>,
    pub status: String,
    pub provider: String,
    pub observed_ip: Option<String>,
    pub observed_country: Option<String>,
    pub observed_colo: Option<String>,
    pub max_payload_bytes: Option<i64>,
    pub samples_json: Option<String>,
    pub download_summary_json: Option<String>,
    pub upload_summary_json: Option<String>,
    pub started_at: i64,
    pub finished_at: i64,
    pub error_code: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ProxySpeedTestInsertInput {
    pub scope: String,
    pub proxy_profile_id: Option<String>,
    pub account_id: Option<String>,
    pub status: String,
    pub provider: String,
    pub observed_ip: Option<String>,
    pub observed_country: Option<String>,
    pub observed_colo: Option<String>,
    pub max_payload_bytes: Option<i64>,
    pub samples_json: Option<String>,
    pub download_summary_json: Option<String>,
    pub upload_summary_json: Option<String>,
    pub started_at: i64,
    pub finished_at: i64,
    pub error_code: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ProxyDiagnosticTest {
    pub id: i64,
    pub scope: String,
    pub proxy_profile_id: Option<String>,
    pub account_id: Option<String>,
    pub status: String,
    pub provider: String,
    pub file_size_id: String,
    pub downloaded_bytes: Option<i64>,
    pub duration_ms: Option<i64>,
    pub mbps: Option<f64>,
    pub tested_at: i64,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ProxyDiagnosticTestInsertInput {
    pub scope: String,
    pub proxy_profile_id: Option<String>,
    pub account_id: Option<String>,
    pub status: String,
    pub provider: String,
    pub file_size_id: String,
    pub downloaded_bytes: Option<i64>,
    pub duration_ms: Option<i64>,
    pub mbps: Option<f64>,
    pub tested_at: i64,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AccountProxyUrlTest {
    pub id: i64,
    pub account_id: String,
    pub status: String,
    pub url_latency_ms: Option<i64>,
    pub status_code: Option<i64>,
    pub test_url: String,
    pub final_url: Option<String>,
    pub redirected: bool,
    pub tested_at: i64,
    pub error_code: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AccountProxyUrlTestInsertInput {
    pub account_id: String,
    pub status: String,
    pub url_latency_ms: Option<i64>,
    pub status_code: Option<i64>,
    pub test_url: String,
    pub final_url: Option<String>,
    pub redirected: bool,
    pub tested_at: i64,
    pub error_code: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct QuotaSourceModelAssignment {
    pub source_kind: String,
    pub source_id: String,
    pub model_slug: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ModelSourceModel {
    pub source_kind: String,
    pub source_id: String,
    pub upstream_model: String,
    pub display_name: Option<String>,
    pub status: String,
    pub discovery_kind: String,
    pub last_synced_at: Option<i64>,
    pub extra_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ModelSourceMapping {
    pub id: String,
    pub platform_model_slug: String,
    pub source_kind: String,
    pub source_id: String,
    pub upstream_model: String,
    pub enabled: bool,
    pub priority: i64,
    pub weight: i64,
    pub billing_model_slug: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ModelSourceMappingPreference {
    pub source_kind: String,
    pub source_id: String,
    pub upstream_model: String,
    pub preference: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct AccountQuotaCapacityTemplate {
    pub plan_type: String,
    pub primary_window_tokens: Option<i64>,
    pub secondary_window_tokens: Option<i64>,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct AccountQuotaCapacityOverride {
    pub account_id: String,
    pub primary_window_tokens: Option<i64>,
    pub secondary_window_tokens: Option<i64>,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct Token {
    pub account_id: String,
    pub id_token: String,
    pub access_token: String,
    pub refresh_token: String,
    pub api_key_access_token: Option<String>,
    pub last_refresh: i64,
}

#[derive(Debug, Clone)]
pub struct AccountTokenPlan {
    pub account_id: String,
    pub id_token: String,
    pub access_token: String,
}

#[derive(Debug, Clone)]
pub struct AccountImportTokenSubject {
    pub account_id: String,
    pub id_token: String,
    pub access_token: String,
    pub refresh_token: String,
}

#[derive(Debug, Clone)]
pub struct AccountTokenCandidate {
    pub account_id: String,
    pub has_access_token: bool,
    pub has_refresh_token: bool,
    pub last_refresh: i64,
}

#[derive(Debug, Clone)]
pub struct LoginSession {
    pub login_id: String,
    pub code_verifier: String,
    pub state: String,
    pub status: String,
    pub error: Option<String>,
    pub workspace_id: Option<String>,
    pub note: Option<String>,
    pub tags: Option<String>,
    pub group_name: Option<String>,
    pub proxy_profile_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn login_session_select_columns() -> &'static str {
    "login_id, code_verifier, state, status, error, workspace_id, note, tags, group_name, created_at, updated_at, proxy_profile_id"
}

fn insert_login_session_sql() -> &'static str {
    "INSERT INTO login_sessions (login_id, code_verifier, state, status, error, workspace_id, note, tags, group_name, created_at, updated_at, proxy_profile_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)"
}

fn login_session_by_id_sql() -> String {
    format!(
        "SELECT {columns} FROM login_sessions WHERE login_id = ?1",
        columns = login_session_select_columns(),
    )
}

fn update_login_session_status_sql() -> &'static str {
    "UPDATE login_sessions SET status = ?1, error = ?2, updated_at = ?3 WHERE login_id = ?4"
}

fn update_login_session_code_verifier_sql() -> &'static str {
    "UPDATE login_sessions SET code_verifier = ?1, updated_at = ?2 WHERE login_id = ?3"
}

fn claim_login_session_for_completion_sql() -> &'static str {
    "UPDATE login_sessions
     SET status = 'completing', error = NULL, updated_at = ?1
     WHERE login_id = ?2 AND status = 'pending'"
}

fn finish_login_session_sql() -> &'static str {
    "UPDATE login_sessions
     SET status = ?1, error = ?2, code_verifier = '', updated_at = ?3
     WHERE login_id = ?4 AND status IN ('pending', 'completing')"
}

fn fail_pending_login_session_sql() -> &'static str {
    "UPDATE login_sessions
     SET status = 'failed', error = ?1, code_verifier = '', updated_at = ?2
     WHERE login_id = ?3 AND status = 'pending'"
}

fn cancel_login_session_sql() -> &'static str {
    "UPDATE login_sessions
     SET status = 'cancelled', error = NULL, code_verifier = '', updated_at = ?1
     WHERE login_id = ?2 AND status = 'pending'"
}

fn update_login_session_code_verifier_if_pending_sql() -> &'static str {
    "UPDATE login_sessions
     SET code_verifier = ?1, updated_at = ?2
     WHERE login_id = ?3 AND status = 'pending'"
}

#[derive(Debug, Clone)]
pub struct UsageSnapshotRecord {
    pub account_id: String,
    pub used_percent: Option<f64>,
    pub window_minutes: Option<i64>,
    pub resets_at: Option<i64>,
    pub secondary_used_percent: Option<f64>,
    pub secondary_window_minutes: Option<i64>,
    pub secondary_resets_at: Option<i64>,
    pub credits_json: Option<String>,
    pub captured_at: i64,
}

#[derive(Debug, Clone)]
pub struct UsageSnapshotSummaryRow {
    pub account_id: String,
    pub used_percent: Option<f64>,
    pub window_minutes: Option<i64>,
    pub secondary_used_percent: Option<f64>,
    pub secondary_window_minutes: Option<i64>,
    pub credits_json: Option<String>,
}

#[derive(Debug, Clone)]
pub struct UsageSnapshotQuotaSourceRow {
    pub account_id: String,
    pub used_percent: Option<f64>,
    pub secondary_used_percent: Option<f64>,
    pub captured_at: i64,
}

#[derive(Debug, Clone)]
pub struct UsageSnapshotCleanupRow {
    pub account_id: String,
    pub used_percent: Option<f64>,
    pub window_minutes: Option<i64>,
    pub secondary_used_percent: Option<f64>,
    pub secondary_window_minutes: Option<i64>,
    pub credits_json: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct AccountQuotaOverviewStats {
    pub account_count: i64,
    pub available_count: i64,
    pub low_quota_count: i64,
    pub primary_remain_percent_avg: Option<f64>,
    pub secondary_remain_percent_avg: Option<f64>,
    pub last_refreshed_at: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct ApiKeyQuotaOverviewStats {
    pub key_count: i64,
    pub limited_key_count: i64,
    pub total_limit_tokens: i64,
    pub total_used_tokens: i64,
    pub total_remaining_tokens: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone)]
pub struct Event {
    pub account_id: Option<String>,
    pub event_type: String,
    pub message: String,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct ConversationBinding {
    pub platform_key_hash: String,
    pub conversation_id: String,
    pub account_id: String,
    pub thread_epoch: i64,
    pub thread_anchor: String,
    pub status: String,
    pub last_model: Option<String>,
    pub last_switch_reason: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_used_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodexSkillRepositoryRecord {
    pub id: String,
    pub owner: String,
    pub repository: String,
    pub ref_name: String,
    pub enabled: bool,
    pub is_builtin: bool,
    pub revision: Option<String>,
    pub last_scanned_at: Option<i64>,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodexSkillRepositoryUpsert {
    pub id: String,
    pub owner: String,
    pub repository: String,
    pub ref_name: String,
    pub enabled: bool,
    pub is_builtin: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodexSkillRepositorySkillRecord {
    pub repository_id: String,
    pub skill_id: String,
    pub name: String,
    pub description: String,
    pub path: String,
    pub source_url: String,
    pub revision: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CodexSkillRepositoryCatalogSnapshot {
    pub repositories: Vec<CodexSkillRepositoryRecord>,
    pub skills: Vec<CodexSkillRepositorySkillRecord>,
}

/// Request payload preview attached to a gateway trace for the request log
/// detail view (preview storage mode). `payload_bytes` records the original
/// body size before the ingest-time size cap was applied; `redacted` records
/// whether credential-like keys were masked before storing.
///
/// `stage` is [`PAYLOAD_STAGE_CLIENT`] (body as received) or
/// [`PAYLOAD_STAGE_UPSTREAM`] (body actually forwarded upstream);
/// `body_hash` identifies the stored text so the upstream row can be skipped
/// when the gateway did not rewrite the body.
#[derive(Debug, Clone, Default)]
pub struct RequestLogPayload {
    pub trace_id: String,
    pub stage: String,
    pub payload: String,
    pub payload_bytes: i64,
    pub payload_truncated: bool,
    pub redacted: bool,
    pub body_hash: String,
    pub created_at: i64,
}

/// Body as received from the client.
pub const PAYLOAD_STAGE_CLIENT: &str = "client";
/// Body actually sent upstream after local rewriting.
pub const PAYLOAD_STAGE_UPSTREAM: &str = "upstream";

#[derive(Debug, Clone, Default)]
pub struct RequestLog {
    pub trace_id: Option<String>,
    pub key_id: Option<String>,
    pub account_id: Option<String>,
    pub initial_account_id: Option<String>,
    pub attempted_account_ids_json: Option<String>,
    pub initial_aggregate_api_id: Option<String>,
    pub attempted_aggregate_api_ids_json: Option<String>,
    pub request_path: String,
    pub original_path: Option<String>,
    pub adapted_path: Option<String>,
    pub method: String,
    pub request_type: Option<String>,
    pub gateway_mode: Option<String>,
    pub route_strategy: Option<String>,
    pub route_source: Option<String>,
    pub transparent_mode: Option<bool>,
    pub enhanced_mode: Option<bool>,
    pub client_model: Option<String>,
    pub model: Option<String>,
    pub model_source: Option<String>,
    pub upstream_model: Option<String>,
    pub actual_source_kind: Option<String>,
    pub actual_source_id: Option<String>,
    pub client_reasoning_effort: Option<String>,
    pub reasoning_effort: Option<String>,
    pub reasoning_source: Option<String>,
    pub service_tier: Option<String>,
    pub effective_service_tier: Option<String>,
    pub service_tier_source: Option<String>,
    pub response_adapter: Option<String>,
    pub upstream_url: Option<String>,
    pub aggregate_api_supplier_name: Option<String>,
    pub aggregate_api_url: Option<String>,
    pub status_code: Option<i64>,
    pub duration_ms: Option<i64>,
    pub first_response_ms: Option<i64>,
    pub input_tokens: Option<i64>,
    pub cached_input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub reasoning_output_tokens: Option<i64>,
    pub estimated_cost_usd: Option<f64>,
    pub error: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct RequestTokenStat {
    pub request_log_id: i64,
    pub key_id: Option<String>,
    pub account_id: Option<String>,
    pub model: Option<String>,
    pub actual_source_kind: Option<String>,
    pub actual_source_id: Option<String>,
    pub input_tokens: Option<i64>,
    pub cached_input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub reasoning_output_tokens: Option<i64>,
    pub estimated_cost_usd: Option<f64>,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct RequestLogTodaySummary {
    pub input_tokens: i64,
    pub cached_input_tokens: i64,
    pub output_tokens: i64,
    pub reasoning_output_tokens: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone, Default)]
pub struct RequestLogQuerySummary {
    pub count: i64,
    pub success_count: i64,
    pub error_count: i64,
    pub total_tokens: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone)]
pub struct ApiKeyTokenUsageSummary {
    pub key_id: String,
    pub total_tokens: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone, Default)]
pub struct TokenUsageSummary {
    pub model: String,
    pub input_tokens: i64,
    pub cached_input_tokens: i64,
    pub output_tokens: i64,
    pub reasoning_output_tokens: i64,
    pub total_tokens: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone, Default)]
pub struct ApiKeyModelTokenUsageSummary {
    pub key_id: String,
    pub model: String,
    pub input_tokens: i64,
    pub cached_input_tokens: i64,
    pub output_tokens: i64,
    pub reasoning_output_tokens: i64,
    pub total_tokens: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone, Default)]
pub struct MemberDashboardUsageBreakdownSnapshot {
    pub today_key_model_usage: Vec<ApiKeyModelTokenUsageSummary>,
    pub total_key_usage: Vec<ApiKeyTokenUsageSummary>,
    pub top_model_usage: Vec<TokenUsageSummary>,
}

#[derive(Debug, Clone, Default)]
pub struct TokenUsageRollup {
    pub input_tokens: i64,
    pub cached_input_tokens: i64,
    pub output_tokens: i64,
    pub reasoning_output_tokens: i64,
    pub total_tokens: i64,
    pub estimated_cost_usd: f64,
    pub request_count: i64,
    pub success_count: i64,
    pub error_count: i64,
}

#[derive(Debug, Clone, Default)]
pub struct DailyTokenUsageRollup {
    pub day_start_ts: i64,
    pub day_end_ts: i64,
    pub usage: TokenUsageRollup,
}

#[derive(Debug, Clone, Default)]
pub struct ModelTokenUsageRollup {
    pub bucket_start_ts: i64,
    pub bucket_end_ts: i64,
    pub model: String,
    pub usage: TokenUsageRollup,
}

#[derive(Debug, Clone, Default)]
pub struct UserTokenUsageRollup {
    pub user_id: String,
    pub usage: TokenUsageRollup,
}

#[derive(Debug, Clone, Default)]
pub struct SourceTokenUsageRollup {
    pub source_kind: String,
    pub source_id: String,
    pub usage: TokenUsageRollup,
}

#[derive(Debug, Clone)]
pub struct AppUser {
    pub id: String,
    pub username: String,
    pub display_name: Option<String>,
    pub password_hash: String,
    pub role: String,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_login_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct AppUserAccessSummary {
    pub id: String,
    pub username: String,
    pub role: String,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct DashboardAppUserSummary {
    pub id: String,
    pub username: String,
    pub display_name: Option<String>,
    pub role: String,
    pub status: String,
    pub wallet_available_credit_micros: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct PublicAppUserWithWallet {
    pub id: String,
    pub username: String,
    pub display_name: Option<String>,
    pub role: String,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_login_at: Option<i64>,
    pub wallet_id: Option<String>,
    pub wallet_owner_kind: Option<String>,
    pub wallet_owner_id: Option<String>,
    pub wallet_balance_credit_micros: Option<i64>,
    pub wallet_frozen_credit_micros: Option<i64>,
    pub wallet_status: Option<String>,
    pub wallet_created_at: Option<i64>,
    pub wallet_updated_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct AppSessionUserWithWallet {
    pub session_id: String,
    pub expires_at: i64,
    pub user: PublicAppUserWithWallet,
}

#[derive(Debug, Clone)]
pub struct AppUserSession {
    pub id: String,
    pub user_id: String,
    pub token_hash: String,
    pub expires_at: i64,
    pub created_at: i64,
    pub last_seen_at: Option<i64>,
    pub revoked_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct AppProject {
    pub id: String,
    pub name: String,
    pub owner_user_id: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct AppWallet {
    pub id: String,
    pub owner_kind: String,
    pub owner_id: String,
    pub balance_credit_micros: i64,
    pub frozen_credit_micros: i64,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct AppWalletLedgerEntry {
    pub id: String,
    pub wallet_id: String,
    pub entry_kind: String,
    pub amount_credit_micros: i64,
    pub balance_after_credit_micros: i64,
    pub request_log_id: Option<i64>,
    pub api_key_id: Option<String>,
    pub pricing_rule_id: Option<String>,
    pub raw_usage_json: Option<String>,
    pub note: Option<String>,
    pub created_by_user_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct ApiKeyOwner {
    pub key_id: String,
    pub owner_kind: String,
    pub owner_user_id: Option<String>,
    pub project_id: Option<String>,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct BillingRule {
    pub id: String,
    pub name: String,
    pub status: String,
    pub priority: i64,
    pub multiplier_millis: i64,
    pub model_pattern: Option<String>,
    pub service_tier: Option<String>,
    pub user_id: Option<String>,
    pub project_id: Option<String>,
    pub api_key_id: Option<String>,
    pub starts_at: Option<i64>,
    pub ends_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ModelGroup {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub status: String,
    pub sort: i64,
    pub is_default: bool,
    pub rate_multiplier_millis: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ModelGroupModel {
    pub group_id: String,
    pub platform_model_slug: String,
    pub enabled: bool,
    pub rate_multiplier_millis: Option<i64>,
    pub billing_model_slug: Option<String>,
    pub note: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct UserModelGroup {
    pub user_id: String,
    pub group_id: String,
    pub status: String,
    pub expires_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct ModelGroupListSnapshot {
    pub groups: Vec<ModelGroup>,
    pub models: Vec<ModelGroupModel>,
    pub user_assignments: Vec<UserModelGroup>,
}

#[derive(Debug, Clone)]
pub struct ModelGroupAccess {
    pub group_id: String,
    pub group_name: String,
    pub platform_model_slug: String,
    pub rate_multiplier_millis: i64,
    pub billing_model_slug: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ModelPriceRule {
    pub id: String,
    pub provider: String,
    pub model_pattern: String,
    pub match_type: String,
    pub billing_mode: String,
    pub currency: String,
    pub unit: String,
    pub input_price_per_1m: Option<f64>,
    pub cached_input_price_per_1m: Option<f64>,
    pub output_price_per_1m: Option<f64>,
    pub reasoning_output_price_per_1m: Option<f64>,
    pub cache_write_5m_price_per_1m: Option<f64>,
    pub cache_write_1h_price_per_1m: Option<f64>,
    pub cache_hit_price_per_1m: Option<f64>,
    pub long_context_threshold_tokens: Option<i64>,
    pub long_context_input_price_per_1m: Option<f64>,
    pub long_context_cached_input_price_per_1m: Option<f64>,
    pub long_context_output_price_per_1m: Option<f64>,
    pub source: String,
    pub source_url: Option<String>,
    pub seed_version: Option<String>,
    pub enabled: bool,
    pub priority: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ApiKey {
    pub id: String,
    pub name: Option<String>,
    pub model_slug: Option<String>,
    pub reasoning_effort: Option<String>,
    pub service_tier: Option<String>,
    pub rotation_strategy: String,
    pub aggregate_api_id: Option<String>,
    pub account_plan_filter: Option<String>,
    pub aggregate_api_url: Option<String>,
    pub client_type: String,
    pub protocol_type: String,
    pub auth_scheme: String,
    pub upstream_base_url: Option<String>,
    pub static_headers_json: Option<String>,
    pub key_hash: String,
    pub status: String,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct ApiKeyStatus {
    pub id: String,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct ApiKeyGatewayAuth {
    pub id: String,
    pub status: String,
    pub secret: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ApiKeyProfileConfig {
    pub protocol_type: String,
    pub upstream_base_url: Option<String>,
    pub static_headers_json: Option<String>,
    pub service_tier: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ApiKeyListSummary {
    pub id: String,
    pub name: Option<String>,
    pub model_slug: Option<String>,
    pub reasoning_effort: Option<String>,
    pub service_tier: Option<String>,
    pub rotation_strategy: String,
    pub aggregate_api_id: Option<String>,
    pub account_plan_filter: Option<String>,
    pub account_group_filter: Option<String>,
    pub aggregate_api_url: Option<String>,
    pub client_type: String,
    pub protocol_type: String,
    pub auth_scheme: String,
    pub upstream_base_url: Option<String>,
    pub static_headers_json: Option<String>,
    pub status: String,
    pub quota_limit_tokens: Option<i64>,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct ApiKeyQuotaSummary {
    pub id: String,
    pub name: Option<String>,
    pub model_slug: Option<String>,
    pub status: String,
    pub quota_limit_tokens: Option<i64>,
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct ApiKeyCodexProfileCandidate {
    pub id: String,
    pub name: Option<String>,
    pub model_slug: Option<String>,
    pub reasoning_effort: Option<String>,
    pub rotation_strategy: String,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct AggregateApi {
    pub id: String,
    pub provider_type: String,
    pub supplier_name: Option<String>,
    pub sort: i64,
    pub url: String,
    pub auth_type: String,
    pub auth_params_json: Option<String>,
    pub action: Option<String>,
    pub model_override: Option<String>,
    pub user_agent: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_test_at: Option<i64>,
    pub last_test_status: Option<String>,
    pub last_test_error: Option<String>,
    pub balance_query_enabled: bool,
    pub balance_query_template: Option<String>,
    pub balance_query_base_url: Option<String>,
    pub balance_query_user_id: Option<String>,
    pub balance_query_config_json: Option<String>,
    pub last_balance_at: Option<i64>,
    pub last_balance_status: Option<String>,
    pub last_balance_error: Option<String>,
    pub last_balance_json: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AggregateApiWithSecrets {
    pub api: AggregateApi,
    pub secret_value: Option<String>,
    pub balance_access_token: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AggregateApiListSummary {
    pub id: String,
    pub provider_type: String,
    pub supplier_name: Option<String>,
    pub sort: i64,
    pub url: String,
    pub auth_type: String,
    pub auth_params_json: Option<String>,
    pub action: Option<String>,
    pub model_override: Option<String>,
    pub user_agent: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_test_at: Option<i64>,
    pub last_test_status: Option<String>,
    pub last_test_error: Option<String>,
    pub balance_query_enabled: bool,
    pub balance_query_template: Option<String>,
    pub balance_query_base_url: Option<String>,
    pub balance_query_user_id: Option<String>,
    pub balance_query_config_json: Option<String>,
    pub last_balance_at: Option<i64>,
    pub last_balance_status: Option<String>,
    pub last_balance_error: Option<String>,
    pub last_balance_json: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct AggregateApiListSnapshot {
    pub items: Vec<AggregateApiListSummary>,
    pub model_assignments: Vec<QuotaSourceModelAssignment>,
}

#[derive(Debug, Clone)]
pub struct AggregateApiUpdateConfig {
    pub auth_type: String,
    pub user_agent: Option<String>,
    pub balance_query_enabled: bool,
    pub balance_query_template: Option<String>,
    pub balance_query_base_url: Option<String>,
    pub balance_query_user_id: Option<String>,
    pub balance_query_config_json: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AggregateApiSecretConfig {
    pub auth_type: String,
    pub secret_value: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AggregateApiQuotaSourceSummary {
    pub id: String,
    pub provider_type: String,
    pub supplier_name: Option<String>,
    pub url: String,
    pub status: String,
    pub balance_query_enabled: bool,
    pub last_balance_at: Option<i64>,
    pub last_balance_status: Option<String>,
    pub last_balance_error: Option<String>,
    pub last_balance_json: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AggregateApiDashboardSourceMetadata {
    pub id: String,
    pub provider_type: String,
    pub supplier_name: Option<String>,
    pub url: String,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct AggregateApiSupplierIdentity {
    pub id: String,
    pub provider_type: String,
    pub supplier_name: Option<String>,
    pub url: String,
}

#[derive(Debug, Clone, Default)]
pub struct AggregateApiOverviewStats {
    pub source_count: i64,
    pub enabled_balance_query_count: i64,
    pub ok_count: i64,
    pub error_count: i64,
    pub last_refreshed_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct AggregateApiSupplierModel {
    pub supplier_key: String,
    pub provider_type: String,
    pub upstream_model: String,
    pub display_name: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct PluginInstall {
    pub plugin_id: String,
    pub source_url: Option<String>,
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub author: Option<String>,
    pub homepage_url: Option<String>,
    pub script_url: Option<String>,
    pub script_body: String,
    pub permissions_json: String,
    pub manifest_json: String,
    pub status: String,
    pub installed_at: i64,
    pub updated_at: i64,
    pub last_run_at: Option<i64>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PluginInstallListSummary {
    pub plugin_id: String,
    pub source_url: Option<String>,
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub author: Option<String>,
    pub homepage_url: Option<String>,
    pub script_url: Option<String>,
    pub permissions_json: String,
    pub status: String,
    pub installed_at: i64,
    pub updated_at: i64,
    pub last_run_at: Option<i64>,
    pub last_error: Option<String>,
    pub manifest_version: Option<String>,
    pub category: Option<String>,
    pub runtime_kind: Option<String>,
    pub tags_json: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PluginRuntimeInstall {
    pub plugin_id: String,
    pub source_url: Option<String>,
    pub name: String,
    pub version: String,
    pub script_body: String,
    pub permissions_json: String,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct PluginTask {
    pub id: String,
    pub plugin_id: String,
    pub name: String,
    pub description: Option<String>,
    pub entrypoint: String,
    pub schedule_kind: String,
    pub interval_seconds: Option<i64>,
    pub enabled: bool,
    pub next_run_at: Option<i64>,
    pub last_run_at: Option<i64>,
    pub last_status: Option<String>,
    pub last_error: Option<String>,
    pub task_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct PluginTaskListSummary {
    pub id: String,
    pub plugin_id: String,
    pub plugin_name: String,
    pub name: String,
    pub description: Option<String>,
    pub entrypoint: String,
    pub schedule_kind: String,
    pub interval_seconds: Option<i64>,
    pub enabled: bool,
    pub next_run_at: Option<i64>,
    pub last_run_at: Option<i64>,
    pub last_status: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PluginTaskExecutionRow {
    pub id: String,
    pub plugin_id: String,
    pub name: String,
    pub description: Option<String>,
    pub entrypoint: String,
    pub schedule_kind: String,
    pub interval_seconds: Option<i64>,
    pub enabled: bool,
}

#[derive(Debug, Clone)]
pub struct PluginTaskScheduleRepairRow {
    pub id: String,
    pub interval_seconds: Option<i64>,
    pub next_run_at: Option<i64>,
    pub last_run_at: Option<i64>,
    pub last_status: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct PluginTaskCount {
    pub plugin_id: String,
    pub task_count: i64,
    pub enabled_task_count: i64,
}

#[derive(Debug, Clone)]
pub struct PluginRunLog {
    pub id: Option<i64>,
    pub plugin_id: String,
    pub task_id: Option<String>,
    pub run_type: String,
    pub status: String,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub duration_ms: Option<i64>,
    pub output_json: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PluginRunLogListSummary {
    pub id: i64,
    pub plugin_id: String,
    pub plugin_name: Option<String>,
    pub task_id: Option<String>,
    pub task_name: Option<String>,
    pub run_type: String,
    pub status: String,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub duration_ms: Option<i64>,
    pub output_json: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct ModelCatalogScopeRecord {
    pub scope: String,
    pub extra_json: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct ModelCatalogModelRecord {
    pub scope: String,
    pub slug: String,
    pub display_name: String,
    pub source_kind: String,
    pub user_edited: bool,
    pub description: Option<String>,
    pub default_reasoning_level: Option<String>,
    pub shell_type: Option<String>,
    pub visibility: Option<String>,
    pub supported_in_api: Option<bool>,
    pub priority: Option<i64>,
    pub availability_nux_json: Option<String>,
    pub upgrade_json: Option<String>,
    pub base_instructions: Option<String>,
    pub model_messages_json: Option<String>,
    pub supports_reasoning_summaries: Option<bool>,
    pub default_reasoning_summary: Option<String>,
    pub support_verbosity: Option<bool>,
    pub default_verbosity_json: Option<String>,
    pub apply_patch_tool_type: Option<String>,
    pub web_search_tool_type: Option<String>,
    pub truncation_mode: Option<String>,
    pub truncation_limit: Option<i64>,
    pub truncation_extra_json: Option<String>,
    pub supports_parallel_tool_calls: Option<bool>,
    pub supports_image_detail_original: Option<bool>,
    pub context_window: Option<i64>,
    pub auto_compact_token_limit: Option<i64>,
    pub effective_context_window_percent: Option<i64>,
    pub minimal_client_version_json: Option<String>,
    pub supports_search_tool: Option<bool>,
    pub extra_json: String,
    pub sort_index: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct ModelCatalogReasoningLevelRecord {
    pub scope: String,
    pub slug: String,
    pub effort: String,
    pub description: String,
    pub extra_json: String,
    pub sort_index: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct ModelCatalogStringItemRecord {
    pub scope: String,
    pub slug: String,
    pub value: String,
    pub sort_index: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct ModelCatalogStorageSnapshot {
    pub scope: Option<ModelCatalogScopeRecord>,
    pub models: Vec<ModelCatalogModelRecord>,
    pub reasoning_levels: Vec<ModelCatalogReasoningLevelRecord>,
    pub additional_speed_tiers: Vec<ModelCatalogStringItemRecord>,
    pub experimental_supported_tools: Vec<ModelCatalogStringItemRecord>,
    pub input_modalities: Vec<ModelCatalogStringItemRecord>,
    pub available_in_plans: Vec<ModelCatalogStringItemRecord>,
}

#[derive(Debug)]
pub struct Storage {
    conn: Connection,
    applied_migrations: Mutex<Option<HashSet<String>>>,
    request_log_summary: Mutex<Option<request_logs::CachedLogSummary>>,
}

const REQUEST_BUSY_TIMEOUT: Duration = Duration::from_secs(3);

impl Storage {
    /// Shares the existing database pool without opening a new database or
    /// checking out a connection. Async completion tasks can own this handle
    /// after their caller is cancelled, including for an in-memory database.
    pub fn shared_handle(&self) -> Self {
        Self {
            conn: self.conn.clone(),
            request_log_summary: Mutex::new(None),
            applied_migrations: Mutex::new(self.migration_cache().clone()),
        }
    }

    fn configure_connection(conn: &Connection) -> Result<()> {
        // 中文注释：复杂筛选/聚合的临时 B-tree 优先走内存，减少报表查询落盘开销。
        // journal_size_limit caps the WAL file left behind after a checkpoint, so
        // a large purge does not keep a multi-GB WAL file around afterwards.
        conn.execute_batch(
            "PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON; PRAGMA journal_size_limit=67108864;",
        )?;
        Ok(())
    }

    fn from_file_connection(conn: Connection) -> Result<Self> {
        Self::configure_connection(&conn)?;
        // 中文注释：文件库启用 WAL + NORMAL，可明显降低并发读写互斥开销；
        // 仅在 open(path) 上设置，避免影响 open_in_memory 的行为预期。
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;",
        )?;
        Ok(Self {
            conn,
            request_log_summary: Mutex::new(None),
            applied_migrations: Mutex::new(None),
        })
    }

    /// 函数 `open`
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
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.busy_timeout(REQUEST_BUSY_TIMEOUT)?;
        Self::from_file_connection(conn)
    }

    /// Apply the caller's busy timeout from the initial WAL negotiation onward.
    pub fn open_with_busy_timeout(path: impl AsRef<Path>, timeout: Duration) -> Result<Self> {
        Self::from_file_connection(Connection::open_with_busy_timeout(path, timeout)?)
    }

    /// 函数 `open_in_memory`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// 无
    ///
    /// # 返回
    /// 返回函数执行结果
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.busy_timeout(REQUEST_BUSY_TIMEOUT)?;
        Self::configure_connection(&conn)?;
        Ok(Self {
            conn,
            request_log_summary: Mutex::new(None),
            applied_migrations: Mutex::new(None),
        })
    }

    /// 函数 `init`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    ///
    /// # 返回
    /// 返回函数执行结果
    pub fn init(&self) -> Result<()> {
        self.prefer_incremental_auto_vacuum_for_new_database()?;
        self.ensure_migrations_table()?;
        *self.migration_cache() = None;

        self.apply_sql_migration("001_init", include_str!("../../migrations/001_init.sql"))?;
        self.apply_sql_migration(
            "002_login_sessions",
            include_str!("../../migrations/002_login_sessions.sql"),
        )?;
        self.apply_sql_migration(
            "003_api_keys",
            include_str!("../../migrations/003_api_keys.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "004_api_key_model",
            include_str!("../../migrations/004_api_key_model.sql"),
            |s| s.ensure_api_key_model_column(),
        )?;
        self.apply_sql_or_compat_migration(
            "005_request_logs",
            include_str!("../../migrations/005_request_logs.sql"),
            |s| s.ensure_request_logs_table(),
        )?;
        self.apply_sql_migration(
            "006_usage_snapshots_latest_index",
            include_str!("../../migrations/006_usage_snapshots_latest_index.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "007_usage_secondary_columns",
            include_str!("../../migrations/007_usage_secondary_columns.sql"),
            |s| s.ensure_usage_secondary_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "008_token_api_key_access_token",
            include_str!("../../migrations/008_token_api_key_access_token.sql"),
            |s| s.ensure_token_api_key_column(),
        )?;
        self.apply_sql_or_compat_migration(
            "009_api_key_reasoning_effort",
            include_str!("../../migrations/009_api_key_reasoning_effort.sql"),
            |s| s.ensure_api_key_reasoning_column(),
        )?;
        self.apply_sql_or_compat_migration(
            "010_request_log_reasoning_effort",
            include_str!("../../migrations/010_request_log_reasoning_effort.sql"),
            |s| s.ensure_request_log_reasoning_column(),
        )?;

        // 中文注释：先走 SQL 迁移，遇到历史库重复列冲突再回退 compat；不这样写会导致老库和新库长期两套机制并存。
        self.apply_sql_or_compat_migration(
            "011_account_meta_columns",
            include_str!("../../migrations/011_account_meta_columns.sql"),
            |s| s.ensure_account_meta_columns(),
        )?;
        self.apply_sql_migration(
            "012_request_logs_search_indexes",
            include_str!("../../migrations/012_request_logs_search_indexes.sql"),
        )?;
        self.apply_sql_migration(
            "013_drop_accounts_note_tags",
            include_str!("../../migrations/013_drop_accounts_note_tags.sql"),
        )?;
        self.apply_sql_migration(
            "014_drop_accounts_workspace_name",
            include_str!("../../migrations/014_drop_accounts_workspace_name.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "015_api_key_profiles",
            include_str!("../../migrations/015_api_key_profiles.sql"),
            |s| s.ensure_api_key_profiles_table(),
        )?;
        self.apply_sql_migration(
            "016_api_keys_key_hash_index",
            include_str!("../../migrations/016_api_keys_key_hash_index.sql"),
        )?;
        self.apply_sql_migration(
            "017_usage_snapshots_captured_id_index",
            include_str!("../../migrations/017_usage_snapshots_captured_id_index.sql"),
        )?;
        self.apply_sql_migration(
            "018_accounts_sort_updated_at_index",
            include_str!("../../migrations/018_accounts_sort_updated_at_index.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "019_api_key_secrets",
            include_str!("../../migrations/019_api_key_secrets.sql"),
            |s| s.ensure_api_key_secrets_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "020_request_logs_account_tokens_cost",
            include_str!("../../migrations/020_request_logs_account_tokens_cost.sql"),
            |s| s.ensure_request_log_account_tokens_cost_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "021_request_logs_cached_reasoning_tokens",
            include_str!("../../migrations/021_request_logs_cached_reasoning_tokens.sql"),
            |s| s.ensure_request_log_cached_reasoning_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "022_request_token_stats",
            include_str!("../../migrations/022_request_token_stats.sql"),
            |s| s.ensure_request_token_stats_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "023_request_token_stats_total_tokens",
            include_str!("../../migrations/023_request_token_stats_total_tokens.sql"),
            |s| s.ensure_request_token_stats_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "025_tokens_refresh_schedule",
            include_str!("../../migrations/025_tokens_refresh_schedule.sql"),
            |s| s.ensure_token_refresh_schedule_columns(),
        )?;
        self.apply_sql_migration(
            "026_api_key_profiles_constraints_azure",
            include_str!("../../migrations/026_api_key_profiles_constraints_azure.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "027_request_logs_trace_context",
            include_str!("../../migrations/027_request_logs_trace_context.sql"),
            |s| s.ensure_request_log_trace_context_columns(),
        )?;
        // 中文注释：旧版 request_logs 里遗留的 token 字段，需要先回填到 request_token_stats，
        // 再做表瘦身；否则压缩后会丢失历史 token 统计。
        self.ensure_request_token_stats_table()?;
        self.apply_compat_migration("028_request_logs_drop_legacy_usage_columns", |s| {
            s.compact_request_logs_legacy_usage_columns()
        })?;
        self.apply_sql_migration(
            "029_app_settings",
            include_str!("../../migrations/029_app_settings.sql"),
        )?;
        self.apply_sql_migration(
            "030_accounts_scale_indexes",
            include_str!("../../migrations/030_accounts_scale_indexes.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "031_request_logs_duration_ms",
            include_str!("../../migrations/031_request_logs_duration_ms.sql"),
            |s| s.ensure_request_log_duration_column(),
        )?;
        self.apply_sql_or_compat_migration(
            "032_request_logs_attempt_chain",
            include_str!("../../migrations/032_request_logs_attempt_chain.sql"),
            |s| s.ensure_request_log_attempt_chain_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "033_login_sessions_workspace_id",
            include_str!("../../migrations/033_login_sessions_workspace_id.sql"),
            |s| s.ensure_login_session_workspace_column(),
        )?;
        self.apply_sql_migration(
            "034_conversation_bindings",
            include_str!("../../migrations/034_conversation_bindings.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "035_api_key_profiles_service_tier",
            include_str!("../../migrations/035_api_key_profiles_service_tier.sql"),
            |s| s.ensure_api_key_service_tier_column(),
        )?;
        self.apply_sql_migration(
            "036_accounts_metadata_and_drop_group_name",
            include_str!("../../migrations/036_accounts_metadata_and_drop_group_name.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "037_aggregate_api_routing",
            include_str!("../../migrations/037_aggregate_api_routing.sql"),
            |s| {
                s.ensure_api_key_rotation_columns()?;
                s.ensure_aggregate_apis_table()?;
                s.ensure_aggregate_api_secrets_table()
            },
        )?;
        self.apply_sql_or_compat_migration(
            "038_request_logs_aggregate_api_context",
            include_str!("../../migrations/038_request_logs_aggregate_api_context.sql"),
            |s| s.ensure_request_log_aggregate_api_context_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "039_request_logs_aggregate_api_attempt_chain",
            include_str!("../../migrations/039_request_logs_aggregate_api_attempt_chain.sql"),
            |s| s.ensure_request_log_aggregate_api_attempt_chain_columns(),
        )?;
        self.apply_sql_migration(
            "040_plugins",
            include_str!("../../migrations/040_plugins.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "042_request_logs_request_type_service_tier",
            include_str!("../../migrations/042_request_logs_request_type_service_tier.sql"),
            |s| s.ensure_request_log_request_type_and_service_tier_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "043_request_logs_effective_service_tier",
            include_str!("../../migrations/043_request_logs_effective_service_tier.sql"),
            |s| s.ensure_request_log_effective_service_tier_column(),
        )?;
        self.apply_sql_or_compat_migration(
            "044_api_keys_account_plan_filter",
            include_str!("../../migrations/044_api_keys_account_plan_filter.sql"),
            |s| s.ensure_api_key_rotation_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "045_accounts_preferred",
            include_str!("../../migrations/045_accounts_preferred.sql"),
            |s| s.ensure_account_meta_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "046_request_logs_gateway_mode",
            include_str!("../../migrations/046_request_logs_gateway_mode.sql"),
            |s| s.ensure_request_log_request_type_and_service_tier_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "047_model_catalog_models",
            include_str!("../../migrations/047_model_catalog_models.sql"),
            |s| s.ensure_model_catalog_models_table(),
        )?;
        self.apply_sql_migration(
            "048_drop_model_options_cache",
            include_str!("../../migrations/048_drop_model_options_cache.sql"),
        )?;
        self.apply_model_catalog_string_items_migration()?;
        if !self.has_migration("112_model_catalog_v2")? {
            self.ensure_model_catalog_models_table()?;
        }
        self.apply_sql_migration(
            "050_api_key_profiles_drop_azure_protocol",
            include_str!("../../migrations/050_api_key_profiles_drop_azure_protocol.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "051_request_logs_first_response_ms",
            include_str!("../../migrations/051_request_logs_first_response_ms.sql"),
            |s| s.ensure_request_log_first_response_column(),
        )?;
        self.apply_sql_or_compat_migration(
            "052_account_subscriptions",
            include_str!("../../migrations/052_account_subscriptions.sql"),
            |s| s.ensure_account_subscriptions_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "053_aggregate_api_model_override",
            include_str!("../../migrations/053_aggregate_api_model_override.sql"),
            |s| s.ensure_aggregate_apis_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "053_api_key_quota_limits",
            include_str!("../../migrations/053_api_key_quota_limits.sql"),
            |s| s.ensure_api_key_quota_limits_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "054_aggregate_api_balance_query",
            include_str!("../../migrations/054_aggregate_api_balance_query.sql"),
            |s| {
                s.ensure_aggregate_apis_table()?;
                s.ensure_aggregate_api_balance_secrets_table()
            },
        )?;
        self.ensure_aggregate_apis_table()?;
        self.ensure_aggregate_api_balance_secrets_table()?;
        self.apply_sql_or_compat_migration(
            "055_model_price_rules",
            include_str!("../../migrations/055_model_price_rules.sql"),
            |s| s.ensure_model_price_rules_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "056_quota_pools",
            include_str!("../../migrations/056_quota_pools.sql"),
            |s| s.ensure_quota_pool_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "057_account_manager",
            include_str!("../../migrations/057_account_manager.sql"),
            |s| s.ensure_account_manager_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "058_model_source_mappings",
            include_str!("../../migrations/058_model_source_mappings.sql"),
            |s| s.ensure_model_source_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "059_aggregate_api_supplier_models",
            include_str!("../../migrations/059_aggregate_api_supplier_models.sql"),
            |s| s.ensure_aggregate_api_supplier_model_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "060_request_logs_route_details",
            include_str!("../../migrations/060_request_logs_route_details.sql"),
            |s| s.ensure_request_log_route_detail_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "061_model_groups",
            include_str!("../../migrations/061_model_groups.sql"),
            |s| s.ensure_model_group_tables(),
        )?;
        self.apply_compat_migration("062_observability_storage_compaction", |s| {
            s.compact_observability_storage_for_existing_databases()
        })?;
        self.apply_compat_migration("063_account_subscriptions_account_plan_type", |s| {
            s.ensure_account_subscriptions_table()
        })?;
        self.apply_sql_migration(
            "064_drop_gateway_error_logs",
            include_str!("../../migrations/064_drop_gateway_error_logs.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "065_model_source_mapping_preferences",
            include_str!("../../migrations/065_model_source_mapping_preferences.sql"),
            |s| s.ensure_model_source_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "066_request_logs_service_tier_source",
            include_str!("../../migrations/066_request_logs_service_tier_source.sql"),
            |s| s.ensure_request_log_service_tier_source_column(),
        )?;
        self.apply_sql_or_compat_migration(
            "067_request_logs_model_reasoning_sources",
            include_str!("../../migrations/067_request_logs_model_reasoning_sources.sql"),
            |s| s.ensure_request_log_model_reasoning_source_columns(),
        )?;
        self.apply_sql_or_compat_migration(
            "068_request_logs_route_strategy_source",
            include_str!("../../migrations/068_request_logs_route_strategy_source.sql"),
            |s| s.ensure_request_log_route_strategy_columns(),
        )?;
        self.apply_sql_migration(
            "069_request_logs_filter_indexes",
            include_str!("../../migrations/069_request_logs_filter_indexes.sql"),
        )?;
        self.apply_sql_migration(
            "070_request_token_stats_reporting_indexes",
            include_str!("../../migrations/070_request_token_stats_reporting_indexes.sql"),
        )?;
        self.apply_sql_migration(
            "071_model_source_lookup_indexes",
            include_str!("../../migrations/071_model_source_lookup_indexes.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "072_accounts_group_name_filter_index",
            include_str!("../../migrations/072_accounts_group_name_filter_index.sql"),
            |s| s.ensure_account_group_name_filter_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "073_events_account_status_lookup_index",
            include_str!("../../migrations/073_events_account_status_lookup_index.sql"),
            |s| s.ensure_events_account_status_lookup_index(),
        )?;
        self.apply_sql_migration(
            "074_plugin_task_due_lookup_index",
            include_str!("../../migrations/074_plugin_task_due_lookup_index.sql"),
        )?;
        self.apply_sql_migration(
            "075_billing_rules_active_order_index",
            include_str!("../../migrations/075_billing_rules_active_order_index.sql"),
        )?;
        self.apply_sql_migration(
            "076_app_users_lower_username_index",
            include_str!("../../migrations/076_app_users_lower_username_index.sql"),
        )?;
        self.apply_sql_migration(
            "077_api_key_owners_user_key_lookup_index",
            include_str!("../../migrations/077_api_key_owners_user_key_lookup_index.sql"),
        )?;
        self.apply_sql_migration(
            "078_plugin_run_logs_task_lookup_index",
            include_str!("../../migrations/078_plugin_run_logs_task_lookup_index.sql"),
        )?;
        self.apply_sql_migration(
            "079_wallet_ledger_entry_kind_index",
            include_str!("../../migrations/079_wallet_ledger_entry_kind_index.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "080_accounts_identity_lookup_indexes",
            include_str!("../../migrations/080_accounts_identity_lookup_indexes.sql"),
            |s| s.ensure_accounts_identity_lookup_indexes(),
        )?;
        self.apply_sql_or_compat_migration(
            "081_aggregate_api_balance_query_lookup_index",
            include_str!("../../migrations/081_aggregate_api_balance_query_lookup_index.sql"),
            |s| s.ensure_aggregate_api_balance_query_lookup_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "082_aggregate_api_status_order_index",
            include_str!("../../migrations/082_aggregate_api_status_order_index.sql"),
            |s| s.ensure_aggregate_api_status_order_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "083_aggregate_api_balance_query_order_index",
            include_str!("../../migrations/083_aggregate_api_balance_query_order_index.sql"),
            |s| s.ensure_aggregate_api_balance_query_order_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "084_aggregate_api_provider_status_order_index",
            include_str!("../../migrations/084_aggregate_api_provider_status_order_index.sql"),
            |s| s.ensure_aggregate_api_provider_status_order_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "085_model_price_rules_custom_exact_lookup_index",
            include_str!("../../migrations/085_model_price_rules_custom_exact_lookup_index.sql"),
            |s| s.ensure_model_price_rules_custom_exact_lookup_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "086_model_price_rules_enabled_pattern_lookup_index",
            include_str!("../../migrations/086_model_price_rules_enabled_pattern_lookup_index.sql"),
            |s| s.ensure_model_price_rules_enabled_pattern_lookup_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "087_request_token_stats_actual_source",
            include_str!("../../migrations/087_request_token_stats_actual_source.sql"),
            |s| s.ensure_request_token_stats_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "088_request_token_stat_hourly_rollups",
            include_str!("../../migrations/088_request_token_stat_hourly_rollups.sql"),
            |s| s.ensure_request_token_stats_table(),
        )?;
        self.apply_sql_migration(
            "089_request_logs_ordered_filter_indexes",
            include_str!("../../migrations/089_request_logs_ordered_filter_indexes.sql"),
        )?;
        self.apply_sql_migration(
            "090_drop_redundant_request_log_filter_indexes",
            include_str!("../../migrations/090_drop_redundant_request_log_filter_indexes.sql"),
        )?;
        self.apply_sql_migration(
            "091_aggregate_api_list_order_index",
            include_str!("../../migrations/091_aggregate_api_list_order_index.sql"),
        )?;
        self.apply_sql_migration(
            "092_drop_redundant_model_source_indexes",
            include_str!("../../migrations/092_drop_redundant_model_source_indexes.sql"),
        )?;
        self.apply_sql_migration(
            "093_drop_redundant_account_manager_indexes",
            include_str!("../../migrations/093_drop_redundant_account_manager_indexes.sql"),
        )?;
        self.apply_sql_migration(
            "094_plugin_installs_list_order_index",
            include_str!("../../migrations/094_plugin_installs_list_order_index.sql"),
        )?;
        self.apply_sql_migration(
            "095_model_catalog_scope_order_index",
            include_str!("../../migrations/095_model_catalog_scope_order_index.sql"),
        )?;
        self.apply_sql_migration(
            "096_api_keys_list_order_index",
            include_str!("../../migrations/096_api_keys_list_order_index.sql"),
        )?;
        self.apply_sql_migration(
            "097_tokens_refresh_due_order_index",
            include_str!("../../migrations/097_tokens_refresh_due_order_index.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "098_accounts_list_order_index",
            include_str!("../../migrations/098_accounts_list_order_index.sql"),
            |s| s.ensure_accounts_list_order_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "099_model_groups_list_order_index",
            include_str!("../../migrations/099_model_groups_list_order_index.sql"),
            |s| s.ensure_model_group_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "100_user_model_groups_group_lookup_index",
            include_str!("../../migrations/100_user_model_groups_group_lookup_index.sql"),
            |s| s.ensure_model_group_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "101_events_account_cleanup_index",
            include_str!("../../migrations/101_events_account_cleanup_index.sql"),
            |s| s.ensure_events_account_cleanup_index(),
        )?;
        self.apply_sql_or_compat_migration(
            "102_app_users_list_order_index",
            include_str!("../../migrations/102_app_users_list_order_index.sql"),
            |s| s.ensure_account_manager_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "103_app_project_user_lookup_indexes",
            include_str!("../../migrations/103_app_project_user_lookup_indexes.sql"),
            |s| s.ensure_account_manager_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "104_billing_rules_owner_lookup_indexes",
            include_str!("../../migrations/104_billing_rules_owner_lookup_indexes.sql"),
            |s| s.ensure_account_manager_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "105_redeem_records_lookup_indexes",
            include_str!("../../migrations/105_redeem_records_lookup_indexes.sql"),
            |s| s.ensure_account_manager_tables(),
        )?;
        self.apply_sql_or_compat_migration(
            "106_account_manager_created_by_lookup_indexes",
            include_str!("../../migrations/106_account_manager_created_by_lookup_indexes.sql"),
            |s| s.ensure_account_manager_tables(),
        )?;
        self.apply_sql_migration(
            "107_plugin_tasks_list_order_indexes",
            include_str!("../../migrations/107_plugin_tasks_list_order_indexes.sql"),
        )?;
        self.apply_sql_migration(
            "108_accounts_cleanup_status_lookup_index",
            include_str!("../../migrations/108_accounts_cleanup_status_lookup_index.sql"),
        )?;
        self.apply_sql_migration(
            "109_model_source_platform_kind_order_index",
            include_str!("../../migrations/109_model_source_platform_kind_order_index.sql"),
        )?;
        self.apply_sql_migration(
            "110_accounts_preferred_lookup_index",
            include_str!("../../migrations/110_accounts_preferred_lookup_index.sql"),
        )?;
        self.apply_sql_migration(
            "111_model_source_platform_slug_lookup_indexes",
            include_str!("../../migrations/111_model_source_platform_slug_lookup_indexes.sql"),
        )?;
        self.apply_model_catalog_v2_migration()?;
        self.apply_model_billing_v2_hardening_migration()?;
        self.apply_gpt56_pricing_migration()?;
        self.apply_model_catalog_codex_metadata_migration()?;
        self.apply_sql_or_compat_migration(
            "116_request_logs_visibility",
            include_str!("../../migrations/116_request_logs_visibility.sql"),
            |s| s.ensure_request_log_visibility_column(),
        )?;
        self.apply_sql_or_compat_migration(
            "117_account_proxy_settings",
            include_str!("../../migrations/117_account_proxy_settings.sql"),
            |s| s.ensure_account_proxy_settings_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "118_proxy_profiles",
            include_str!("../../migrations/118_proxy_profiles.sql"),
            |s| s.ensure_proxy_profiles_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "119_proxy_profile_url_tests",
            include_str!("../../migrations/119_proxy_profile_url_tests.sql"),
            |s| s.ensure_proxy_profile_url_tests_table(),
        )?;
        self.apply_sql_or_compat_migration(
            "120_proxy_history",
            include_str!("../../migrations/120_proxy_history.sql"),
            |s| s.ensure_proxy_history_tables(),
        )?;
        self.apply_gpt56_official_pricing_migration()?;
        self.apply_sql_migration(
            "122_account_agent_identities",
            include_str!("../../migrations/122_account_agent_identities.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "123_api_keys_account_group_filter",
            include_str!("../../migrations/123_api_keys_account_group_filter.sql"),
            |s| s.ensure_api_key_account_group_filter_column(),
        )?;
        self.apply_sql_migration(
            "124_codex_skill_repositories",
            include_str!("../../migrations/124_codex_skill_repositories.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "125_request_token_stats_successful_usage",
            include_str!("../../migrations/125_request_token_stats_successful_usage.sql"),
            |s| s.ensure_request_token_stats_usage_included_column(),
        )?;
        self.apply_gpt56_current_pricing_migration()?;
        self.apply_sql_migration(
            "127_model_catalog_cache_write_prices",
            include_str!("../../migrations/127_model_catalog_cache_write_prices.sql"),
        )?;
        self.apply_sql_migration(
            "128_login_sessions_group_name",
            include_str!("../../migrations/128_login_sessions_group_name.sql"),
        )?;
        self.apply_sql_migration(
            "129_model_fast_policy",
            include_str!("../../migrations/129_model_fast_policy.sql"),
        )?;
        self.apply_sql_migration(
            "130_accounts_subject_identity",
            include_str!("../../migrations/130_accounts_subject_identity.sql"),
        )?;
        self.apply_model_catalog_gpt6_astra_migration()?;
        self.apply_model_catalog_gpt56_metadata_fix_migration()?;
        self.apply_sql_or_compat_migration(
            "133_aggregate_api_user_agent",
            include_str!("../../migrations/133_aggregate_api_user_agent.sql"),
            |s| s.ensure_aggregate_apis_table(),
        )?;
        self.apply_sql_migration(
            "134_account_reset_warmups",
            include_str!("../../migrations/134_account_reset_warmups.sql"),
        )?;
        self.apply_sql_migration(
            "135_reset_credit_operations",
            include_str!("../../migrations/135_reset_credit_operations.sql"),
        )?;
        self.apply_sql_migration(
            "136_reset_credit_operation_accounts",
            include_str!("../../migrations/136_reset_credit_operation_accounts.sql"),
        )?;
        self.apply_model_catalog_revision9_migration()?;
        self.apply_model_catalog_revision10_migration()?;
        self.apply_sql_migration(
            "139_request_log_payloads",
            include_str!("../../migrations/139_request_log_payloads.sql"),
        )?;
        self.apply_sql_migration(
            "140_request_log_payload_store",
            include_str!("../../migrations/140_request_log_payload_store.sql"),
        )?;
        self.apply_sql_migration(
            "141_request_log_response_links",
            include_str!("../../migrations/141_request_log_response_links.sql"),
        )?;
        self.apply_sql_migration(
            "142_request_log_payload_purges",
            include_str!("../../migrations/142_request_log_payload_purges.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "143_request_log_payload_purge_generation",
            include_str!("../../migrations/143_request_log_payload_purge_generation.sql"),
            |storage| {
                for table in REQUEST_LOG_PAYLOAD_GENERATION_TABLES {
                    storage.ensure_column(table, "generation", "INTEGER")?;
                }
                Ok(())
            },
        )?;
        self.apply_sql_migration(
            "144_model_display_order",
            include_str!("../../migrations/144_model_display_order.sql"),
        )?;
        self.apply_sql_or_compat_migration(
            "145_login_sessions_proxy_profile_id",
            include_str!("../../migrations/145_login_sessions_proxy_profile_id.sql"),
            |storage| storage.ensure_column("login_sessions", "proxy_profile_id", "TEXT"),
        )?;
        self.apply_sql_migration(
            "146_service_health",
            include_str!("../../migrations/146_service_health.sql"),
        )?;
        self.apply_sql_migration(
            "147_account_bps_settings",
            include_str!("../../migrations/147_account_bps_settings.sql"),
        )?;
        self.ensure_api_key_rotation_columns()?;
        self.ensure_api_key_account_group_filter_column()?;
        self.ensure_aggregate_apis_table()?;
        self.ensure_aggregate_api_secrets_table()?;
        self.ensure_aggregate_api_balance_secrets_table()?;
        self.ensure_api_key_quota_limits_table()?;
        self.ensure_request_token_stats_table()?;
        self.ensure_request_log_request_type_and_service_tier_columns()?;
        self.ensure_request_log_effective_service_tier_column()?;
        self.ensure_request_log_service_tier_source_column()?;
        self.ensure_request_log_model_reasoning_source_columns()?;
        self.ensure_request_log_route_strategy_columns()?;
        self.ensure_request_log_first_response_column()?;
        self.ensure_request_log_route_detail_columns()?;
        self.ensure_request_log_visibility_column()?;
        self.apply_compat_migration("148_request_logs_visible_order", |storage| {
            // Replace the old index atomically, including on interruption or a full disk.
            let tx = storage.conn.transaction()?;
            tx.execute_batch(include_str!(
                "../../migrations/148_request_logs_visible_order.sql"
            ))?;
            tx.commit()
        })?;
        self.ensure_account_subscriptions_table()?;
        self.ensure_account_proxy_settings_table()?;
        self.ensure_proxy_profiles_table()?;
        self.ensure_proxy_profile_url_tests_table()?;
        self.ensure_proxy_history_tables()?;
        self.ensure_quota_pool_tables()?;
        self.ensure_account_manager_tables()?;
        self.seed_missing_builtin_models_v2()?;
        Ok(())
    }

    fn compact_observability_storage_for_existing_databases(&self) -> Result<()> {
        self.ensure_request_token_stats_table()?;
        self.ensure_request_logs_table()?;
        self.ensure_usage_secondary_columns()?;

        let now = now_ts();
        let mut touched = 0_usize;
        if let Some(cutoff) = request_token_stats::retention_cutoff(
            now,
            request_token_stats::request_token_stats_retain_days(),
        ) {
            touched = touched.saturating_add(self.rollup_request_token_stats_before(cutoff)?);
        }
        touched = touched.saturating_add(self.prune_request_logs_by_retention(now)?);
        touched = touched.saturating_add(
            self.prune_usage_snapshots_all_accounts(usage::usage_snapshots_retain_per_account())?,
        );

        if touched > 0 {
            let _ = self
                .conn
                .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
        }
        Ok(())
    }

    fn apply_model_catalog_string_items_migration(&self) -> Result<()> {
        const VERSION: &str = "049_model_catalog_string_items";
        if self.has_migration(VERSION)? {
            return Ok(());
        }

        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS model_catalog_string_items (
                scope TEXT NOT NULL,
                slug TEXT NOT NULL,
                item_kind TEXT NOT NULL,
                value TEXT NOT NULL,
                sort_index INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (scope, slug, item_kind, value)
             );
             CREATE INDEX IF NOT EXISTS idx_model_catalog_string_items_scope_kind_sort
               ON model_catalog_string_items(scope, item_kind, slug, sort_index, value);",
        )?;

        for (legacy_table, item_kind) in [
            (
                "model_catalog_additional_speed_tiers",
                "additional_speed_tiers",
            ),
            (
                "model_catalog_experimental_supported_tools",
                "experimental_supported_tools",
            ),
            ("model_catalog_input_modalities", "input_modalities"),
            ("model_catalog_available_in_plans", "available_in_plans"),
        ] {
            if self.has_table(legacy_table)? {
                let sql = format!(
                    "INSERT OR REPLACE INTO model_catalog_string_items
                        (scope, slug, item_kind, value, sort_index, updated_at)
                     SELECT scope, slug, '{item_kind}', value, sort_index, updated_at
                     FROM {legacy_table};"
                );
                self.conn.execute_batch(&sql)?;
            }
        }

        self.conn.execute_batch(
            "DROP TABLE IF EXISTS model_catalog_additional_speed_tiers;
             DROP TABLE IF EXISTS model_catalog_experimental_supported_tools;
             DROP TABLE IF EXISTS model_catalog_input_modalities;
             DROP TABLE IF EXISTS model_catalog_available_in_plans;",
        )?;
        self.mark_migration(VERSION)
    }

    /// 函数 `insert_login_session`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - session: 参数 session
    ///
    /// # 返回
    /// 返回函数执行结果
    pub fn insert_login_session(&self, session: &LoginSession) -> Result<()> {
        self.conn.execute(
            insert_login_session_sql(),
            (
                &session.login_id,
                &session.code_verifier,
                &session.state,
                &session.status,
                &session.error,
                &session.workspace_id,
                &session.note,
                &session.tags,
                &session.group_name,
                session.created_at,
                session.updated_at,
                &session.proxy_profile_id,
            ),
        )?;
        Ok(())
    }

    /// 函数 `get_login_session`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - login_id: 参数 login_id
    ///
    /// # 返回
    /// 返回函数执行结果
    pub fn get_login_session(&self, login_id: &str) -> Result<Option<LoginSession>> {
        let mut stmt = self.conn.prepare(&login_session_by_id_sql())?;
        let mut rows = stmt.query([login_id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(LoginSession {
                login_id: row.get(0)?,
                code_verifier: row.get(1)?,
                state: row.get(2)?,
                status: row.get(3)?,
                error: row.get(4)?,
                workspace_id: row.get(5)?,
                note: row.get(6)?,
                tags: row.get(7)?,
                group_name: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
                proxy_profile_id: row.get(11)?,
            }))
        } else {
            Ok(None)
        }
    }

    /// 函数 `update_login_session_status`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - login_id: 参数 login_id
    /// - status: 参数 status
    /// - error: 参数 error
    ///
    /// # 返回
    /// 返回函数执行结果
    pub fn update_login_session_status(
        &self,
        login_id: &str,
        status: &str,
        error: Option<&str>,
    ) -> Result<()> {
        self.conn.execute(
            update_login_session_status_sql(),
            (status, error, now_ts(), login_id),
        )?;
        Ok(())
    }

    /// 函数 `update_login_session_code_verifier`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - login_id: 参数 login_id
    /// - code_verifier: 参数 code_verifier
    ///
    /// # 返回
    /// 返回函数执行结果
    pub fn update_login_session_code_verifier(
        &self,
        login_id: &str,
        code_verifier: &str,
    ) -> Result<()> {
        self.conn.execute(
            update_login_session_code_verifier_sql(),
            (code_verifier, now_ts(), login_id),
        )?;
        Ok(())
    }

    /// Atomically claims a pending login session for token/account persistence.
    pub fn claim_login_session_for_completion(&self, login_id: &str) -> Result<bool> {
        let changed = self.conn.execute(
            claim_login_session_for_completion_sql(),
            (now_ts(), login_id),
        )?;
        Ok(changed == 1)
    }

    /// Moves an active login session to a terminal state and clears its PKCE verifier.
    ///
    /// The guarded update prevents a late completion/error from overwriting a session
    /// that has already been cancelled or otherwise completed.
    pub fn finish_login_session(
        &self,
        login_id: &str,
        status: &str,
        error: Option<&str>,
    ) -> Result<bool> {
        let changed = self.conn.execute(
            finish_login_session_sql(),
            (status, error, now_ts(), login_id),
        )?;
        Ok(changed == 1)
    }

    /// Finish only the completion that still owns this exact PKCE session.
    /// A dropped async request must not clear a replaced verifier or terminal state.
    pub fn finish_claimed_login_session(
        &self,
        expected: &LoginSession,
        status: &str,
        error: Option<&str>,
    ) -> Result<bool> {
        let changed = self.conn.execute(
            "UPDATE login_sessions SET status = ?1, error = ?2, code_verifier = '', updated_at = ?3
             WHERE login_id = ?4 AND status = 'completing' AND state = ?5
               AND code_verifier = ?6 AND created_at = ?7",
            (
                status,
                error,
                now_ts(),
                expected.login_id.as_str(),
                expected.state.as_str(),
                expected.code_verifier.as_str(),
                expected.created_at,
            ),
        )?;
        Ok(changed == 1)
    }

    /// Fails a session only before a completion worker has claimed ownership.
    ///
    /// OAuth error callbacks use this narrower transition so a second browser
    /// callback cannot overwrite an in-flight successful completion.
    pub fn fail_pending_login_session(&self, login_id: &str, error: Option<&str>) -> Result<bool> {
        let changed = self.conn.execute(
            fail_pending_login_session_sql(),
            (error, now_ts(), login_id),
        )?;
        Ok(changed == 1)
    }

    /// Cancels a pending login session without racing a completion owner.
    pub fn cancel_login_session(&self, login_id: &str) -> Result<bool> {
        let changed = self
            .conn
            .execute(cancel_login_session_sql(), (now_ts(), login_id))?;
        Ok(changed == 1)
    }

    /// Stores a verifier returned by the Device Code endpoint only while the
    /// session is still pending.
    pub fn update_login_session_code_verifier_if_pending(
        &self,
        login_id: &str,
        code_verifier: &str,
    ) -> Result<bool> {
        let changed = self.conn.execute(
            update_login_session_code_verifier_if_pending_sql(),
            (code_verifier, now_ts(), login_id),
        )?;
        Ok(changed == 1)
    }

    /// 函数 `ensure_column`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - table: 参数 table
    /// - column: 参数 column
    /// - column_type: 参数 column_type
    ///
    /// # 返回
    /// 返回函数执行结果
    fn ensure_column(&self, table: &str, column: &str, column_type: &str) -> Result<()> {
        if self.has_column(table, column)? {
            return Ok(());
        }
        let sql = format!("ALTER TABLE {table} ADD COLUMN {column} {column_type}");
        match self.conn.execute(&sql, []) {
            Ok(_) => {}
            Err(err) if Self::is_schema_conflict_error(&err) => {}
            Err(err) => return Err(err),
        }
        Ok(())
    }

    /// 函数 `has_column`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - table: 参数 table
    /// - column: 参数 column
    ///
    /// # 返回
    /// 返回函数执行结果
    fn has_column(&self, table: &str, column: &str) -> Result<bool> {
        let sql = format!("PRAGMA table_info({table})");
        let mut stmt = self.conn.prepare(&sql)?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let name: String = row.get(1)?;
            if name == column {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn has_table(&self, table: &str) -> Result<bool> {
        self.conn
            .query_row(
                "SELECT COUNT(1) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [table],
                |row| row.get::<_, i64>(0),
            )
            .map(|count| count > 0)
    }

    /// 函数 `ensure_migrations_table`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    ///
    /// # 返回
    /// 返回函数执行结果
    fn ensure_migrations_table(&self) -> Result<()> {
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version TEXT PRIMARY KEY,
                applied_at INTEGER NOT NULL
            )",
            [],
        )?;
        Ok(())
    }

    /// 函数 `has_migration`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - version: 参数 version
    ///
    /// # 返回
    /// 返回函数执行结果
    fn has_migration(&self, version: &str) -> Result<bool> {
        let mut cache = self.migration_cache();
        if cache.is_none() {
            let migrations = self.load_applied_migrations()?;
            *cache = Some(migrations);
        }
        Ok(cache
            .as_ref()
            .is_some_and(|migrations| migrations.contains(version)))
    }

    fn migration_cache(&self) -> MutexGuard<'_, Option<HashSet<String>>> {
        self.applied_migrations
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn load_applied_migrations(&self) -> Result<HashSet<String>> {
        let mut stmt = self.conn.prepare("SELECT version FROM schema_migrations")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut migrations = HashSet::new();
        for row in rows {
            migrations.insert(row?);
        }
        Ok(migrations)
    }

    /// 函数 `mark_migration`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - version: 参数 version
    ///
    /// # 返回
    /// 返回函数执行结果
    fn mark_migration(&self, version: &str) -> Result<()> {
        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
            (version, now_ts()),
        )?;
        if let Some(migrations) = self.migration_cache().as_mut() {
            migrations.insert(version.to_string());
        }
        Ok(())
    }

    /// 函数 `apply_sql_migration`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - version: 参数 version
    /// - sql: 参数 sql
    ///
    /// # 返回
    /// 返回函数执行结果
    fn apply_sql_migration(&self, version: &str, sql: &str) -> Result<()> {
        if self.has_migration(version)? {
            return Ok(());
        }
        self.conn.execute_batch(sql)?;
        self.mark_migration(version)
    }

    /// 函数 `apply_sql_or_compat_migration`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - version: 参数 version
    /// - sql: 参数 sql
    /// - compat: 参数 compat
    ///
    /// # 返回
    /// 返回函数执行结果
    fn apply_sql_or_compat_migration<F>(&self, version: &str, sql: &str, compat: F) -> Result<()>
    where
        F: FnOnce(&Self) -> Result<()>,
    {
        if self.has_migration(version)? {
            return Ok(());
        }

        match self.conn.execute_batch(sql) {
            Ok(_) => {}
            Err(err) if Self::is_schema_conflict_error(&err) => {
                // 中文注释：历史库可能已通过旧版 ensure_* 加过列/表，不走 fallback 会让迁移在“重复列/表”上失败。
                compat(self)?;
            }
            Err(err) => return Err(err),
        }

        self.mark_migration(version)
    }

    /// 函数 `apply_compat_migration`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - self: 参数 self
    /// - version: 参数 version
    /// - compat: 参数 compat
    ///
    /// # 返回
    /// 返回函数执行结果
    fn apply_compat_migration<F>(&self, version: &str, compat: F) -> Result<()>
    where
        F: FnOnce(&Self) -> Result<()>,
    {
        if self.has_migration(version)? {
            return Ok(());
        }
        compat(self)?;
        self.mark_migration(version)
    }

    /// 函数 `is_schema_conflict_error`
    ///
    /// 作者: gaohongshun
    ///
    /// 时间: 2026-04-02
    ///
    /// # 参数
    /// - err: 参数 err
    ///
    /// # 返回
    /// 返回函数执行结果
    fn is_schema_conflict_error(err: &rusqlite::Error) -> bool {
        let message = err.to_string();
        if message.contains("duplicate column name") || message.contains("already exists") {
            return true;
        }
        match err {
            rusqlite::Error::SqliteFailure(_, maybe_message) => maybe_message
                .as_deref()
                .map(|message| {
                    message.contains("duplicate column name") || message.contains("already exists")
                })
                .unwrap_or(false),
            _ => false,
        }
    }
}

#[cfg(test)]
mod login_session_query_plan_tests {
    use rusqlite::{Params, Result};

    use super::{
        login_session_by_id_sql, update_login_session_code_verifier_sql,
        update_login_session_status_sql, Storage,
    };

    fn collect_query_plan<P>(storage: &Storage, sql: &str, params: P) -> String
    where
        P: Params,
    {
        let mut stmt = storage.conn.prepare(sql).expect("prepare query plan");
        let rows = stmt
            .query_map(params, |row| row.get::<_, String>(3))
            .expect("collect query plan rows");
        rows.collect::<Result<Vec<_>>>()
            .expect("query plan rows")
            .join("\n")
    }

    #[test]
    fn login_session_primary_key_helpers_use_primary_key_index() {
        let storage = Storage::open_in_memory().expect("open in memory");
        storage.init().expect("init schema");

        let lookup_plan = collect_query_plan(
            &storage,
            &format!("EXPLAIN QUERY PLAN {}", login_session_by_id_sql()),
            ["login-1"],
        );
        assert!(
            lookup_plan.contains("sqlite_autoindex_login_sessions_1"),
            "login session lookup should use primary key index:\n{lookup_plan}"
        );

        let status_update_plan = collect_query_plan(
            &storage,
            &format!("EXPLAIN QUERY PLAN {}", update_login_session_status_sql()),
            ("done", Option::<&str>::None, 1_i64, "login-1"),
        );
        assert!(
            status_update_plan.contains("sqlite_autoindex_login_sessions_1"),
            "login session status update should use primary key index:\n{status_update_plan}"
        );

        let verifier_update_plan = collect_query_plan(
            &storage,
            &format!(
                "EXPLAIN QUERY PLAN {}",
                update_login_session_code_verifier_sql()
            ),
            ("verifier-2", 1_i64, "login-1"),
        );
        assert!(
            verifier_update_plan.contains("sqlite_autoindex_login_sessions_1"),
            "login session verifier update should use primary key index:\n{verifier_update_plan}"
        );
    }
}

#[cfg(test)]
#[path = "../../tests/storage/migration_tests.rs"]
mod migration_tests;

#[cfg(test)]
mod async_storage_contract_tests {
    use super::Storage;

    #[test]
    fn shared_handle_keeps_the_same_in_memory_database_alive() {
        let storage = Storage::open_in_memory().unwrap();
        storage.conn.execute_batch("CREATE TABLE shared_completion (value TEXT); INSERT INTO shared_completion VALUES ('kept');").unwrap();
        let completion = storage.shared_handle();
        drop(storage);
        let value: String = completion
            .conn
            .query_row("SELECT value FROM shared_completion", [], |row| row.get(0))
            .unwrap();
        assert_eq!(value, "kept");
    }

    #[test]
    fn shared_storage_keeps_migration_cache_consistent() {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<Storage>();
        let storage = Storage::open_in_memory().unwrap();
        storage.init().unwrap();
        storage.migration_cache().take();
        std::thread::scope(|scope| {
            for _ in 0..8 {
                let storage = &storage;
                scope.spawn(move || {
                    assert!(storage.has_migration("001_init").unwrap());
                    assert!(!storage.has_migration("missing_migration").unwrap());
                });
            }
        });
    }
}

/// 函数 `now_ts`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// 无
///
/// # 返回
/// 返回函数执行结果
pub fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
