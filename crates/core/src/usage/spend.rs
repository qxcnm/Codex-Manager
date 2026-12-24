use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum SpendUnit {
    Credit,
    Usd,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpendLimit {
    pub unit: SpendUnit,
    pub limit: String,
    pub used: String,
    pub remaining_percent: Option<i32>,
    pub resets_at: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpendControl {
    pub reached: Option<bool>,
    pub individual_limit: Option<SpendLimit>,
    // Distinguish explicit null from missing/unsupported data.
    pub no_individual_limit: bool,
}

impl SpendControl {
    pub(super) fn from_backend(value: &Value) -> Option<Self> {
        let obj = value.as_object()?;
        let limit = obj.get("individual_limit");
        Some(Self {
            reached: obj.get("reached").and_then(Value::as_bool),
            individual_limit: limit.and_then(SpendLimit::from_backend),
            no_individual_limit: limit.is_some_and(Value::is_null),
        })
    }

    pub fn from_credits(raw: Option<&str>) -> Option<Self> {
        let mut credits = serde_json::from_str::<Value>(raw?).ok()?;
        serde_json::from_value(credits.get_mut("spendControl")?.take()).ok()
    }
}

impl SpendLimit {
    fn from_backend(value: &Value) -> Option<Self> {
        let unit = match value.get("unit") {
            None | Some(Value::Null) => SpendUnit::Credit,
            Some(unit) => serde_json::from_value(unit.clone()).ok()?,
        };
        let decimal = |key: &str| {
            let raw = value.get(key)?.as_str()?;
            let mut parts = raw.split('.');
            let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
            (digits(parts.next()?) && parts.next().is_none_or(digits) && parts.next().is_none())
                .then(|| raw.to_owned())
        };
        Some(Self {
            unit,
            limit: decimal("limit")?,
            used: decimal("used")?,
            remaining_percent: value
                .get("remaining_percent")
                .and_then(Value::as_i64)
                .filter(|n| (0..=100).contains(n))
                .map(|n| n as i32),
            resets_at: value
                .get("reset_at")
                .and_then(Value::as_i64)
                .filter(|n| *n > 0),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn spend_control_does_not_infer_reached_or_currency() {
        assert!(SpendControl::from_credits(Some(r#"{"balance":2}"#)).is_none());
        for (unit, expected) in [
            ("credit", Some(SpendUnit::Credit)),
            ("usd", Some(SpendUnit::Usd)),
            ("eur", None),
        ] {
            let value = json!({"reached":false,"individual_limit":{"limit":"7.00","used":"0.001","unit":unit}});
            let control = SpendControl::from_backend(&value).unwrap();
            assert_eq!(control.reached, Some(false));
            assert!(!control.no_individual_limit);
            assert_eq!(control.individual_limit.map(|l| l.unit), expected);
        }
        let legacy =
            SpendControl::from_backend(&json!({"individual_limit":{"limit":"10","used":"2"}}))
                .unwrap();
        assert_eq!(legacy.reached, None);
        assert_eq!(legacy.individual_limit.unwrap().unit, SpendUnit::Credit);
        let uncapped =
            SpendControl::from_backend(&json!({"reached":true,"individual_limit":null})).unwrap();
        assert!(uncapped.no_individual_limit);
        assert_eq!(uncapped.reached, Some(true));
    }
}
