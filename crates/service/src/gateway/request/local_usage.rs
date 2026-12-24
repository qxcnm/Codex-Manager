//! Codex custom provider GET /v1/usage/me. The gateway has no monthly USD cap.
use super::local_validation::LocalValidationResult;
use crate::http::{
    gateway_request::GatewayRequest,
    gateway_response::{Header, Response},
};
use chrono::{Datelike, Months, TimeZone, Utc};
use serde_json::{json, Value};

fn utc_month(now: chrono::DateTime<Utc>) -> (i64, i64) {
    let start = Utc
        .with_ymd_and_hms(now.year(), now.month(), 1, 0, 0, 0)
        .unwrap();
    (start.timestamp(), (start + Months::new(1)).timestamp())
}

fn usage_period(start: i64, end: i64, micros: i64) -> Value {
    let amount = format!("{}.{:06}", micros / 1_000_000, micros % 1_000_000);
    json!({"reached": false, "usage_periods": [{
        "period":"month", "period_start":start, "period_end":end,
        "current_usage_amount":{"unit":"usd","amount":amount},
        "effective_usage_limit":null
    }]})
}

pub(super) fn respond(
    request: GatewayRequest,
    validated: &LocalValidationResult,
) -> Result<(), String> {
    let (start, end) = utc_month(Utc::now());
    let (status, body) = if validated.request_method != "GET" {
        (
            405,
            json!({"error":{"code":"method_not_allowed","message":"Use GET /v1/usage/me"}}),
        )
    } else {
        match crate::auth::app_manager::settled_spend_microusd(
            &validated.storage,
            &validated.key_id,
            &validated.platform_key_hash,
            start,
            end,
        ) {
            Ok(Some(micros)) if micros >= 0 => (200, usage_period(start, end, micros)),
            Ok(_) => (
                404,
                json!({"error":{"code":"usage_unavailable","message":"No verified monthly USD statement is available for this credential."}}),
            ),
            Err(_) => (
                503,
                json!({"error":{"code":"usage_unavailable","message":"Monthly usage is temporarily unavailable."}}),
            ),
        }
    };
    let response = Response::from_string(body.to_string())
        .with_status_code(status as u16)
        .with_header(
            Header::from_bytes("content-type", "application/json").map_err(|e| e.to_string())?,
        )
        .with_header(
            Header::from_bytes("cache-control", "private, no-store").map_err(|e| e.to_string())?,
        );
    request.respond(response).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usage_me_utc_boundaries_and_exact_usd() {
        let dec = Utc.with_ymd_and_hms(2026, 12, 31, 23, 59, 59).unwrap();
        let (start, end) = utc_month(dec);
        assert_eq!(end - start, 31 * 86400);
        assert_eq!(utc_month(dec + chrono::Duration::seconds(1)).0, end);
        let (feb, mar) = utc_month(Utc.with_ymd_and_hms(2024, 2, 29, 0, 0, 0).unwrap());
        assert_eq!(mar - feb, 29 * 86400);
        let body = usage_period(start, end, 9_007_199_254_740_993);
        assert_eq!(body["usage_periods"].as_array().unwrap().len(), 1);
        let period = &body["usage_periods"][0];
        assert_eq!(
            period["current_usage_amount"]["amount"],
            "9007199254.740993"
        );
        assert_eq!(period.get("effective_usage_limit"), Some(&Value::Null));
        assert_eq!(body["reached"], false);
    }
}
