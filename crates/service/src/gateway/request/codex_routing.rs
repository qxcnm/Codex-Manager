//! Routing state belongs to a live upstream connection. Only a reviewer
//! referencing one of that connection's responses may borrow its edge pin.
use axum::http::{header, HeaderMap, HeaderValue};
use reqwest::cookie::{CookieStore, Jar};
use serde::Deserialize;
use std::sync::{Arc, Mutex, Weak};
use url::Url;

pub(crate) const HINT: &str = "x-codex-routing-hint";
pub(crate) const GUARDIAN: &str = "x-codex-guardian";

fn endpoint(target: &str) -> Option<Url> {
    let mut url = Url::parse(target).ok()?;
    if url.scheme() == "wss" {
        url.set_scheme("https").ok()?;
    }
    let host = url.host_str()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || !(matches!(
            host,
            "chatgpt.com" | "chat.openai.com" | "chatgpt-staging.com"
        ) || host.ends_with(".chatgpt.com")
            || host.ends_with(".chatgpt-staging.com"))
        || url.path() != "/backend-api/codex/responses"
    {
        return None;
    }
    Some(url)
}

#[derive(Deserialize)]
struct RouteFields {
    model: String,
    service_tier: Option<String>,
    client_metadata: Option<Metadata>,
}
#[derive(Deserialize)]
struct Metadata {
    parent_response_id: Option<String>,
}

// Read the final wire body after model overrides and tier policy. Never trust
// a downstream routing hint, or parse image and tool inputs into a second DOM.
pub(crate) fn routing_header(
    target: &str,
    body: &[u8],
    reviewer: bool,
) -> Option<(&'static str, String)> {
    endpoint(target)?;
    if reviewer {
        return Some((GUARDIAN, "reviewer".into()));
    }
    let fields: RouteFields = serde_json::from_slice(body).ok()?;
    let model = fields.model;
    if model.is_empty()
        || model.len() > 256
        || !model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._:/".contains(&b))
    {
        return None;
    }
    let mut hint = format!("model={model}");
    if let Some(tier @ ("priority" | "flex" | "ultrafast")) = fields.service_tier.as_deref() {
        hint.push_str(";tier=");
        hint.push_str(tier);
    }
    Some((HINT, hint))
}

pub(crate) fn reviewer_body(target: &str, body: &[u8]) -> Option<Vec<u8>> {
    endpoint(target)?;
    let mut value: serde_json::Value = serde_json::from_slice(body).ok()?;
    value.as_object_mut()?.remove("service_tier")?;
    serde_json::to_vec(&value).ok()
}

#[derive(PartialEq)]
pub(crate) struct Scope {
    endpoint: Url,
    key_id: String,
    account: String,
    tenant: String,
    auth_digest: String,
}

pub(crate) struct Pin {
    scope: Scope,
    jar: Jar,
}

// Weak references neither extend a socket's lifetime nor retain cookies
// after disconnect. Duplicate live response IDs deliberately miss.
static PARENTS: Mutex<Vec<(String, Weak<Pin>)>> = Mutex::new(Vec::new());

impl Scope {
    pub(crate) fn prepare(
        target: &str,
        key_id: &str,
        account: &str,
        headers: &mut HeaderMap,
        body: &[u8],
    ) -> Option<Self> {
        let endpoint = endpoint(target)?;
        if key_id.is_empty() || account.is_empty() {
            return None;
        }
        let tenant = headers.get("chatgpt-account-id")?.to_str().ok()?.trim();
        if tenant.is_empty() {
            return None;
        }
        let auth = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
        let scope = Self {
            endpoint,
            key_id: key_id.into(),
            account: account.into(),
            tenant: tenant.into(),
            auth_digest: crate::storage_helpers::hash_platform_key(auth),
        };
        if headers.get(GUARDIAN).is_some_and(|h| h == "reviewer") {
            let parent = serde_json::from_slice::<RouteFields>(body)
                .ok()?
                .client_metadata?
                .parent_response_id?;
            if let Some(cookie) = scope.parent_cookie(&parent) {
                headers.insert(header::COOKIE, cookie);
            }
            return None;
        }
        Some(scope)
    }

    fn parent_cookie(&self, parent: &str) -> Option<HeaderValue> {
        let pin = {
            let parents = PARENTS.lock().ok()?;
            let mut matches = parents
                .iter()
                .filter(|(id, _)| id == parent)
                .filter_map(|(_, pin)| pin.upgrade())
                .filter(|pin| pin.scope == *self);
            let pin = matches.next()?;
            if matches.next().is_some() {
                return None;
            }
            pin
        };
        let mut value = pin.jar.cookies(&self.endpoint)?;
        value.set_sensitive(true);
        Some(value)
    }

    pub(crate) fn capture(self, headers: &HeaderMap) -> Option<Arc<Pin>> {
        let jar = Jar::default();
        for name in ["__oailb", "__cflb"] {
            let mut values = headers.get_all(header::SET_COOKIE).iter().filter(|h| {
                h.to_str()
                    .ok()
                    .and_then(|s| s.split_once('='))
                    .is_some_and(|(key, _)| key.trim() == name)
            });
            if let Some(value) = values.next() {
                if values.next().is_some() || value.as_bytes().len() > 8192 {
                    return None;
                }
                jar.set_cookies(&mut std::iter::once(value), &self.endpoint);
            }
        }
        jar.cookies(&self.endpoint)?;
        Some(Arc::new(Pin { scope: self, jar }))
    }
}

impl Pin {
    pub(crate) fn observe(self: &Arc<Self>, text: &str) {
        #[derive(Deserialize)]
        struct Event {
            r#type: String,
            response: Id,
        }
        #[derive(Deserialize)]
        struct Id {
            id: String,
        }
        let Ok(event) = serde_json::from_str::<Event>(text) else {
            return;
        };
        if !matches!(
            event.r#type.as_str(),
            "response.created" | "response.completed"
        ) {
            return;
        }
        let id = event.response.id;
        if !id.starts_with("resp_") || id == "resp_proxy" || id.len() > 256 {
            return;
        }
        let Ok(mut parents) = PARENTS.lock() else {
            return;
        };
        parents.retain(|(_, p)| p.strong_count() > 0);
        let pin = Arc::downgrade(self);
        if parents.len() < 4096
            && !parents
                .iter()
                .any(|(other, p)| *other == id && p.ptr_eq(&pin))
        {
            parents.push((id, pin));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const TARGET: &str = "wss://chatgpt.com/backend-api/codex/responses";
    const TURN: &[u8] = br#"{"model":"gpt-6-luna","service_tier":"priority"}"#;
    const REVIEW: &[u8] =
        br#"{"model":"gpt-6-luna","client_metadata":{"parent_response_id":"resp_parent"}}"#;

    fn headers(tenant: &'static str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer fixture"),
        );
        h.insert("chatgpt-account-id", HeaderValue::from_static(tenant));
        h
    }

    #[test]
    fn routing_hint_uses_final_model_tier_and_reviewer_role() {
        assert_eq!(
            routing_header(TARGET, TURN, false),
            Some((HINT, "model=gpt-6-luna;tier=priority".into()))
        );
        let http = TARGET.replace("wss:", "https:");
        assert_eq!(
            routing_header(&http, TURN, true),
            Some((GUARDIAN, "reviewer".into()))
        );
        assert_eq!(
            routing_header(&http, &reviewer_body(&http, TURN).unwrap(), false),
            Some((HINT, "model=gpt-6-luna".into()))
        );
        for (tier, suffix) in [
            ("default", ""),
            ("fast", ""),
            ("flex", ";tier=flex"),
            ("ultrafast", ";tier=ultrafast"),
            ("other", ""),
        ] {
            let wire = serde_json::json!({"model":"final","service_tier":tier}).to_string();
            assert_eq!(
                routing_header(&http, wire.as_bytes(), false),
                Some((HINT, format!("model=final{suffix}")))
            );
        }
        assert!(routing_header(TARGET, br#"{"model":"unsafe;tier=priority"}"#, false).is_none());
        assert!(routing_header(TARGET, b"{}", false).is_none());
        for bad in [
            TARGET.replace("wss:", "ws:"),
            TARGET.replace("chatgpt.com", "chatgpt.com.invalid"),
            format!("{TARGET}/compact"),
        ] {
            assert!(routing_header(&bad, TURN, false).is_none());
            assert!(Scope::prepare(&bad, "key", "a", &mut headers("t"), TURN).is_none());
        }
    }

    #[test]
    fn routing_pin_dies_with_its_connection_and_is_scoped_to_its_reviewer() {
        let mut cookies = HeaderMap::new();
        cookies.append(
            header::SET_COOKIE,
            HeaderValue::from_static("__oailb=pin-a; Path=/; Secure"),
        );
        cookies.append(
            header::SET_COOKIE,
            HeaderValue::from_static("__cflb=pin-b; Path=/; Secure"),
        );
        cookies.append(
            header::SET_COOKIE,
            HeaderValue::from_static("session=ignored; Path=/"),
        );
        let parent = || Scope::prepare(TARGET, "key", "a", &mut headers("t"), TURN).unwrap();
        let pin = parent().capture(&cookies).unwrap();
        pin.observe(r#"{"type":"response.created","response":{"id":"resp_parent"}}"#);
        let review = |url: &str, key: &str, account: &str, tenant: &'static str, body: &[u8]| {
            let mut h = headers(tenant);
            h.insert(GUARDIAN, HeaderValue::from_static("reviewer"));
            Scope::prepare(url, key, account, &mut h, body);
            h.remove(header::COOKIE)
        };
        let matched = || review(TARGET, "key", "a", "t", REVIEW);
        let cookie = matched().unwrap();
        assert!(cookie.is_sensitive());
        let value = cookie.to_str().unwrap();
        assert!(
            value.contains("__oailb=pin-a")
                && value.contains("__cflb=pin-b")
                && !value.contains("session")
        );
        assert!(review(TARGET, "other", "a", "t", REVIEW).is_none());
        assert!(review(TARGET, "key", "b", "t", REVIEW).is_none());
        assert!(review(TARGET, "key", "a", "wrong", REVIEW).is_none());
        assert!(review(TARGET, "key", "a", "t", TURN).is_none());
        assert!(review(
            &TARGET.replace(".com/", ".com:444/"),
            "key",
            "a",
            "t",
            REVIEW
        )
        .is_none());
        let mut ordinary = headers("t");
        Scope::prepare(TARGET, "key", "a", &mut ordinary, REVIEW);
        assert!(!ordinary.contains_key(header::COOKIE));
        let second = parent().capture(&cookies).unwrap();
        second.observe(r#"{"type":"response.created","response":{"id":"resp_parent"}}"#);
        assert!(matched().is_none());
        drop(second);
        drop(pin);
        assert!(matched().is_none());
        cookies.append(
            header::SET_COOKIE,
            HeaderValue::from_static("__oailb=ambiguous"),
        );
        assert!(parent().capture(&cookies).is_none());
        for invalid in [
            "__cflb=gone; Max-Age=0",
            "__cflb=other; Path=/wrong",
            "__cflb=other; Domain=example.net",
        ] {
            cookies.insert(header::SET_COOKIE, HeaderValue::from_static(invalid));
            assert!(parent().capture(&cookies).is_none());
        }
    }
}
