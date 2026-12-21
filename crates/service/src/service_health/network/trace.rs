//! Cloudflare trace is a small line-oriented response. Never forward the raw
//! body, user agent, or the service host's public IP to the client.
use super::State;
use serde::Serialize;
use std::net::IpAddr;

pub(super) const HOST: &str = "chat.openai.com";
const LIMIT: usize = 4096;

#[derive(Serialize)]
pub(super) struct Trace {
    #[serde(skip)]
    pub ip: IpAddr,
    location: String,
    colo: String,
    http: String,
    tls: String,
}

pub(super) fn parse(body: &[u8]) -> Option<Trace> {
    if body.len() > LIMIT {
        return None;
    }
    let text = std::str::from_utf8(body).ok()?;
    let field = |key: &str| {
        let mut values = text.lines().filter_map(|line| {
            let (name, value) = line.split_once('=')?;
            (name == key).then_some(value)
        });
        let value = values.next()?;
        values.next().is_none().then_some(value)
    };
    if field("h")? != HOST || field("visit_scheme")? != "https" {
        return None;
    }
    let location = field("loc")?;
    let colo = field("colo")?;
    let http = field("http")?;
    let tls = field("tls")?;
    if location.len() != 2
        || !location.bytes().all(|b| b.is_ascii_alphanumeric())
        || colo.len() != 3
        || !colo.bytes().all(|b| b.is_ascii_uppercase())
        || !matches!(http, "http/1.0" | "http/1.1" | "http/2" | "http/3")
        || !matches!(tls, "TLSv1" | "TLSv1.0" | "TLSv1.1" | "TLSv1.2" | "TLSv1.3")
    {
        return None;
    }
    Some(Trace {
        ip: field("ip")?.parse::<IpAddr>().ok()?.to_canonical(),
        location: location.into(),
        colo: colo.into(),
        http: http.to_ascii_uppercase(),
        tls: tls.into(),
    })
}

pub(super) async fn read(mut response: reqwest::Response) -> Result<Trace, State> {
    if response.status() != 200
        || !response
            .headers()
            .get("content-type")
            .and_then(|h| h.to_str().ok())
            .is_some_and(|s| {
                s.split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .eq_ignore_ascii_case("text/plain")
            })
    {
        return Err(State::Failed);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(super::http_error)? {
        if body.len() + chunk.len() > LIMIT {
            return Err(State::Failed);
        }
        body.extend_from_slice(&chunk);
    }
    parse(&body).ok_or(State::Failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BODY: &str = "h=chat.openai.com\nip=2001:db8::1234\nloc=JP\ncolo=NRT\nvisit_scheme=https\nuag=private-agent\nhttp=http/2\ntls=TLSv1.3\n";

    #[test]
    fn trace_exposes_only_validated_fields_and_keeps_the_ip_private() {
        let trace = parse(BODY.as_bytes()).unwrap();
        assert_eq!(trace.ip, "2001:db8::1234".parse::<IpAddr>().unwrap());
        assert_eq!(
            serde_json::json!(trace),
            serde_json::json!({
                "location":"JP", "colo":"NRT", "http":"HTTP/2", "tls":"TLSv1.3"
            })
        );
    }

    #[test]
    fn redirects_login_pages_and_invalid_trace_data_are_not_successes() {
        for invalid in [
            "<html>Sign in</html>".into(),
            BODY.replace(HOST, "example.org"),
            BODY.replace("https", "http"),
            BODY.replace("2001:db8::1234", "unknown"),
            BODY.replace("NRT", "<script>"),
            format!("{BODY}ip=192.0.2.1\n"),
            format!("{BODY}{}", "x".repeat(LIMIT)),
        ] {
            assert!(parse(invalid.as_bytes()).is_none());
        }
    }
}
