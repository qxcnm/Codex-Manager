//! One-shot, administrator-only diagnostics. Results never enter the shared dashboard.
mod dns;
mod link;
#[cfg(test)]
mod tests;
mod trace;
mod verdict;

use crate::{
    account::{
        proxy::{resolve_account_proxy_mode_from_storage, AccountProxyMode},
        remote_storage::AccountStorage,
    },
    gateway,
};
use dns::{Answer, Resolver};
use futures_util::future::join_all;
use link::{Http, Link, Route, Routes};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{net::IpAddr, time::Duration};
use tokio::{
    sync::Semaphore,
    time::{sleep, timeout},
};

const OFFICIAL: [&str; 3] = [trace::HOST, "chatgpt.com", "auth.openai.com"];
static RUNNING: Semaphore = Semaphore::const_new(1);

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
struct Input {
    international: bool,
    custom_doh: Option<String>,
    include_configured: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum State {
    Ok,
    Partial,
    Empty,
    Failed,
    Timeout,
    Blocked,
    Skipped,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Target {
    host: String,
    port: u16,
    configured: bool,
    bypassed: bool,
    doh_disagreement: bool,
    samples: Vec<Vec<Answer>>,
    verdict: verdict::Verdict,
    links: Vec<Link>,
    reference_link: Option<Link>,
    direct_https: Http,
    same_exit_ip: Option<bool>,
    proxy: Option<link::ProxyCheck>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Report {
    checked_at: i64,
    targets: Vec<Target>,
    global_proxy: bool,
    negative_check: dns::NegativeCheck,
    proxy_checks: Vec<Http>,
    account_proxies: usize,
    invalid_proxies: usize,
    skipped_upstreams: usize,
}

// This type contains connection secrets and must not be logged or serialized.
struct Settings {
    dns_server: Option<IpAddr>,
    global_proxy: Option<String>,
    pool: Vec<String>,
    accounts: Vec<String>,
    enabled: usize,
    invalid: usize,
    targets: Vec<(Url, bool)>,
    skipped: usize,
}

fn origin(raw: &str) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https" || url.domain().is_none() {
        return None;
    }
    // Rebuild instead of editing: remove any userinfo, request path and query.
    Url::parse(&url.origin().ascii_serialization()).ok()
}

fn settings(configured: bool) -> Result<Settings, String> {
    let mut s = Settings {
        dns_server: dns::configured_dns(),
        global_proxy: gateway::current_upstream_proxy_url(),
        pool: vec![],
        accounts: vec![],
        enabled: 0,
        invalid: 0,
        skipped: 0,
        targets: OFFICIAL
            .map(|host| {
                (
                    Url::parse(&format!("https://{host}/")).expect("official URL"),
                    false,
                )
            })
            .to_vec(),
    };
    if !configured {
        return Ok(s);
    }
    let storage = crate::storage_helpers::open_storage().ok_or("health_storage_unavailable")?;
    let db = AccountStorage::new(&storage);
    s.pool = gateway::diagnostic_pool_proxies();
    let accounts = db
        .list_account_proxy_settings()
        .map_err(|_| "health_storage_unavailable")?;
    for row in accounts.into_iter().filter(|row| row.enabled) {
        s.enabled += 1;
        if s.enabled > 3 {
            continue;
        }
        match resolve_account_proxy_mode_from_storage(&storage, &row.account_id) {
            AccountProxyMode::Explicit { proxy_url, .. } => s.accounts.push(proxy_url),
            AccountProxyMode::Disabled | AccountProxyMode::Invalid { .. } => s.invalid += 1,
        }
    }
    let default_base = gateway::gateway_resolve_default_upstream_base_url();
    let apis = db
        .list_aggregate_api_summaries()
        .map_err(|_| "health_storage_unavailable")?;
    for (base, aggregate) in std::iter::once((default_base, false)).chain(
        apis.into_iter()
            .filter(|api| api.status == "active")
            .map(|api| (api.url, true)),
    ) {
        let Some(url) = origin(&base) else {
            s.skipped += 1;
            continue;
        };
        let bypass = aggregate && gateway::aggregate_api_should_bypass_upstream_proxy(url.as_str());
        if s.targets
            .iter()
            .any(|(other, direct)| *other == url && *direct == bypass)
        {
            continue;
        }
        if s.targets.len() >= OFFICIAL.len() + 4 {
            s.skipped += 1;
            continue;
        }
        s.targets.push((url, bypass));
    }
    Ok(s)
}

fn http_error(err: reqwest::Error) -> State {
    if err.is_timeout() {
        State::Timeout
    } else {
        State::Failed
    }
}

fn public_ip(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v) => {
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_multicast()
                || v.is_documentation()
                || matches!(
                    v.octets(),
                    [0 | 224..=255, ..]
                        | [100, 64..=127, ..]
                        | [192, 0, 0, _]
                        | [192, 88, 99, _]
                        | [198, 18..=19, ..]
                ))
        }
        IpAddr::V6(v) => {
            matches!(v.segments()[0], 0x2000..=0x3fff)
                && !matches!(
                    v.segments(),
                    [0x2001, 0..=0x1ff | 0xdb8, ..] | [0x2002 | 0x3fff, ..]
                )
        }
    }
}

// TUN can map pinned, built-in HTTPS names into 198.18.0.0/15. Never
// extend this exception to arbitrary custom endpoints or reference IPs.
fn probe_address(ip: IpAddr, built_in: bool) -> bool {
    public_ip(ip) || (built_in && verdict::fake_ip(ip))
}

async fn probe((url, bypass): &(Url, bool), resolvers: &[Resolver], routes: &Routes) -> Target {
    let host = url.domain().expect("domain checked");
    let port = url.port_or_known_default().expect("HTTPS");
    let configured = !OFFICIAL.contains(&host) || port != 443 || *bypass;
    let resolvers = if configured { &[][..] } else { resolvers };
    let path = if *bypass { None } else { routes.select(url) };
    let lookup = async {
        let first = dns::sample(host, resolvers, None).await;
        let candidate = verdict::reference(&first);
        let mut samples = vec![first];
        let ips = samples[0][0].addresses.clone();
        let verify = async {
            if let Some(ip) = candidate {
                for _ in 1..3 {
                    sleep(Duration::from_millis(350)).await;
                    samples.push(dns::sample(host, resolvers, Some((&samples[0], ip))).await);
                }
            }
        };
        let links = join_all(
            ips.iter()
                .take(4)
                .map(|ip| link::check(host, port, *ip, !configured)),
        );
        let reference = async {
            match candidate {
                Some(ip) => Some(link::check(host, port, ip, false).await),
                None => None,
            }
        };
        let (links, reference_link, _) = tokio::join!(links, reference, verify);
        (samples, links, reference_link)
    };
    let direct = link::Path::direct();
    let ((samples, links, reference_link), direct_https, proxy) = tokio::join!(
        lookup,
        link::https(url, &direct),
        link::proxy_check(url, path)
    );
    Target {
        host: host.into(),
        port,
        configured,
        bypassed: *bypass,
        doh_disagreement: verdict::doh_disagreement(&samples[0]),
        verdict: verdict::classify(
            &samples,
            &links,
            reference_link.as_ref(),
            direct_https.transport_state(),
        ),
        samples,
        links,
        reference_link,
        same_exit_ip: proxy
            .as_ref()
            .and_then(|check| direct_https.same_exit_ip(&check.https)),
        direct_https,
        proxy,
    }
}

async fn run(input: Input, custom: Option<Url>) -> Result<Report, String> {
    let s = crate::runtime::blocking::run("health_network_settings", move || {
        settings(input.include_configured)
    })
    .await??;
    let routes = Routes::new(s.global_proxy.as_deref());
    let resolvers = dns::resolvers(s.dns_server, input.international, custom, &routes).await;
    let targets = join_all(
        s.targets
            .iter()
            .map(|target| probe(target, &resolvers, &routes)),
    );
    // The first built-in is the same trace origin used in the side-by-side check.
    let site = &s.targets[0].0;
    let proxy_checks = join_all(
        s.accounts
            .iter()
            .map(|url| (Route::Account, url))
            .chain(s.pool.iter().map(|url| (Route::Pool, url)))
            .map(|(route, proxy)| async move {
                let path = Routes::explicit(route, proxy)
                    .select(site)
                    .expect("explicit proxy");
                link::https(site, &path).await
            }),
    );
    let (targets, proxy_checks, negative_check) =
        tokio::join!(targets, proxy_checks, dns::negative_check(s.dns_server));
    Ok(Report {
        checked_at: codexmanager_core::storage::now_ts(),
        targets,
        global_proxy: s.global_proxy.is_some(),
        negative_check,
        proxy_checks,
        account_proxies: s.enabled,
        invalid_proxies: s.invalid,
        skipped_upstreams: s.skipped,
    })
}

pub(crate) async fn diagnose(params: Option<&Value>) -> Result<Report, String> {
    let input: Input = super::parse(params)?;
    let custom = input
        .custom_doh
        .as_deref()
        .map(dns::custom_endpoint)
        .transpose()?;
    let _permit = RUNNING.try_acquire().map_err(|_| "health_diagnosis_busy")?;
    timeout(Duration::from_secs(15), run(input, custom))
        .await
        .map_err(|_| "health_diagnosis_timeout")?
}
