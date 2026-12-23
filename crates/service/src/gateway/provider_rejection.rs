//! Explicit provider decisions must reach the caller without replay or an
//! account-health penalty. Ordinary throttling still uses the retry policy.
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ProviderRejection {
    SessionBudget,
    SpendLimit,
    InferencePolicy,
}

impl ProviderRejection {
    pub(crate) fn from_code(code: &str) -> Option<Self> {
        match code {
            "budget_reached" => Some(Self::SessionBudget),
            "api_key_spend_limit_exceeded"
            | "project_spend_limit_exceeded"
            | "organization_spend_limit_exceeded"
            | "spend_limit_reached" => Some(Self::SpendLimit),
            "inference_hook_denied" => Some(Self::InferencePolicy),
            _ => None,
        }
    }

    pub(crate) fn from_payload(value: &Value) -> Option<Self> {
        let kind = value.get("type").and_then(Value::as_str);
        // Item-level tool errors are not failures of the enclosing response.
        if kind.is_some_and(|kind| {
            kind.starts_with("response.")
                && !matches!(
                    kind,
                    "response.failed" | "response.error" | "response.incomplete"
                )
        }) {
            return None;
        }
        error_code(value).and_then(Self::from_code)
    }

    pub(crate) fn status(self) -> u16 {
        match self {
            Self::SessionBudget => 400,
            Self::InferencePolicy => 403,
            Self::SpendLimit => 429,
        }
    }
}

pub(crate) fn error_code(value: &Value) -> Option<&str> {
    [
        value.get("error"),
        Some(value),
        value.pointer("/response/error"),
        value.pointer("/response/status_details/error"),
        value.pointer("/status_details/error"),
    ]
    .into_iter()
    .flatten()
    .filter_map(|error| error.get("code")?.as_str())
    .map(str::trim)
    .find(|code| !code.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn codex_compat_rejection_requires_a_structured_response_error() {
        for (code, status) in [
            ("budget_reached", 400),
            ("api_key_spend_limit_exceeded", 429),
            ("project_spend_limit_exceeded", 429),
            ("organization_spend_limit_exceeded", 429),
            ("spend_limit_reached", 429),
            ("inference_hook_denied", 403),
        ] {
            for value in [
                json!({"error":{"code":code}}),
                json!({"type":"error","code":code}),
                json!({"type":"response.failed","response":{"status_details":{"error":{"code":code}}}}),
            ] {
                assert_eq!(
                    ProviderRejection::from_payload(&value).unwrap().status(),
                    status
                );
            }
        }
        for value in [
            json!({"type":"response.mcp_call.failed","error":{"code":"budget_reached"}}),
            json!({"error":{"code":"rate_limit_exceeded","message":"budget_reached"}}),
            json!({"error":{"code":"usage_limit_reached"}}),
        ] {
            assert_eq!(ProviderRejection::from_payload(&value), None);
        }
    }
}
