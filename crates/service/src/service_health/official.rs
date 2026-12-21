use reqwest::Client;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

const COMPONENTS: [&str; 5] = [
    "Codex API",
    "Responses",
    "Chat Completions",
    "Codex on Web",
    "Codex in ChatGPT Desktop",
];
const TTL: Duration = Duration::from_secs(60);

#[derive(Deserialize)]
struct Overall {
    status: Indicator,
    page: Option<Page>,
}

#[derive(Deserialize)]
struct Page {
    updated_at: Option<String>,
}

#[derive(Deserialize)]
struct Indicator {
    indicator: String,
    description: Option<String>,
}

#[derive(Deserialize)]
struct Directory {
    components: Vec<Component>,
}

#[derive(Deserialize)]
struct Component {
    id: Option<String>,
    updated_at: Option<String>,
    name: String,
    status: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    checked_at: i64,
    indicator: Option<String>,
    description: Option<String>,
    page_updated_at: Option<String>,
    components: Option<Vec<Entry>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: Option<String>,
    updated_at: Option<String>,
    name: &'static str,
    status: Option<String>,
}

fn select(directory: Directory) -> Vec<Entry> {
    COMPONENTS
        .into_iter()
        .map(|name| {
            let mut matches = directory.components.iter().filter(|item| item.name == name);
            let entry = matches.next().filter(|_| matches.next().is_none());
            Entry {
                name,
                status: entry.and_then(|item| item.status.clone()),
                id: entry.and_then(|item| item.id.clone()),
                updated_at: entry.and_then(|item| item.updated_at.clone()),
            }
        })
        .collect()
}

async fn read<T: DeserializeOwned>(client: &Client, url: &str) -> Option<T> {
    let mut response = client.get(url).send().await.ok()?;
    if response.status() != reqwest::StatusCode::OK {
        return None;
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if body.len() + chunk.len() > 512 * 1024 {
            return None;
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).ok()
}

async fn fetch() -> Snapshot {
    // Never inherit gateway headers, account credentials or authenticated proxies.
    let client = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build();
    let (overall, directory) = match client {
        Ok(client) => tokio::join!(
            read::<Overall>(&client, "https://status.openai.com/api/v2/status.json"),
            read::<Directory>(&client, "https://status.openai.com/api/v2/components.json")
        ),
        Err(_) => (None, None),
    };
    Snapshot {
        checked_at: codexmanager_core::storage::now_ts(),
        description: overall
            .as_ref()
            .and_then(|item| item.status.description.clone()),
        page_updated_at: overall
            .as_ref()
            .and_then(|item| item.page.as_ref()?.updated_at.clone()),
        indicator: overall.map(|item| item.status.indicator),
        components: directory.map(select),
    }
}

// Hold the lock across the bounded fetch to coalesce concurrent viewers, including failures.
static CACHE: Mutex<Option<(Instant, Snapshot)>> = Mutex::const_new(None);

pub(crate) async fn snapshot() -> Snapshot {
    let mut cache = CACHE.lock().await;
    if let Some((at, value)) = cache.as_ref() {
        if at.elapsed() < TTL {
            return value.clone();
        }
    }
    let value = fetch().await;
    *cache = Some((Instant::now(), value.clone()));
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_and_ambiguous_components_are_unknown() {
        let entries = select(
            serde_json::from_str(
                r#"{"components":[
            {"name":"Responses","status":"partial_outage","id":"r1","updated_at":"2026-01-01T00:00:00Z"},
            {"name":"Codex API","status":"operational"},
            {"name":"Codex API","status":"major_outage"},
            {"name":"Chat Completions"},
            {"name":"Other","status":"operational"}
        ]}"#,
            )
            .unwrap(),
        );
        assert_eq!(entries.len(), 5);
        let detail = serde_json::to_value(&entries[1]).unwrap();
        assert_eq!(detail["id"], "r1");
        assert_eq!(detail["updatedAt"], "2026-01-01T00:00:00Z");
        assert!(entries[0].id.is_none());
        assert_eq!(entries[1].status.as_deref(), Some("partial_outage"));
        assert_eq!(
            entries.iter().filter(|item| item.status.is_some()).count(),
            1
        );
    }
}
