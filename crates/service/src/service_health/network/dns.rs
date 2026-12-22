//! Compare the OS resolver with the configured DNS server and RFC 8484 resolvers.
//! Only the three public service names are sent to third-party resolvers.
use super::{
    link::{Route, Routes},
    probe_address, verdict, State,
};
use futures_util::future::join_all;
use hickory_proto::{
    op::{Message, MessageType, OpCode, Query, ResponseCode},
    rr::{Name, RData, RecordType},
};
use reqwest::{Client, Url};
use serde::Serialize;
use std::{
    net::{IpAddr, SocketAddr},
    time::{Duration, Instant},
};
use tokio::{
    net::{lookup_host, UdpSocket},
    time::timeout,
};

const LIMIT: Duration = Duration::from_millis(2300);
const WIRE: &str = "application/dns-message";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Source {
    System,
    Resolver,
    Dnspod,
    Alidns,
    Cloudflare,
    Google,
    Custom,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Answer {
    pub source: Source,
    pub route: Route,
    pub state: State,
    pub addresses: Vec<IpAddr>,
    pub elapsed_ms: u64,
}

pub(super) struct Resolver {
    source: Source,
    route: Route,
    transport: Result<Transport, State>,
}

enum Transport {
    Udp(IpAddr),
    Https(Client, Url),
}

#[cfg(windows)]
pub(super) fn configured_dns() -> Option<IpAddr> {
    let mut adapters = ipconfig::get_adapters().ok()?;
    adapters.sort_by_key(|a| a.gateways().is_empty());
    adapters
        .iter()
        .filter(|a| a.oper_status() == ipconfig::OperStatus::IfOperStatusUp)
        .flat_map(|a| a.dns_servers())
        .copied()
        .find(|ip| !ip.is_unspecified() && !ip.is_multicast())
}

#[cfg(not(windows))]
pub(super) fn configured_dns() -> Option<IpAddr> {
    std::fs::read_to_string("/etc/resolv.conf")
        .ok()?
        .lines()
        .find_map(|line| {
            let mut fields = line.split_whitespace();
            if fields.next()? != "nameserver" {
                return None;
            }
            fields.next()?.parse().ok()
        })
}

pub(super) fn custom_endpoint(raw: &str) -> Result<Url, String> {
    let error = "health_invalid_doh";
    let url = Url::parse(raw.trim()).map_err(|_| error)?;
    if raw.len() > 512
        || url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !url
            .domain()
            .is_some_and(|host| host.contains('.') && !host.ends_with(".localhost"))
    {
        return Err(error.into());
    }
    Ok(url)
}

async fn doh_transport(source: Source, url: Url) -> Result<Transport, State> {
    let host = url.domain().ok_or(State::Blocked)?;
    let addresses = lookup_host((host, 443))
        .await
        .map_err(|_| State::Failed)?
        .take(16)
        .collect::<Vec<_>>();
    if addresses.is_empty() {
        return Err(State::Failed);
    }
    // Pin the exact addresses checked here. No redirects or env proxies can
    // cause a second DNS lookup or turn custom DoH into an intranet request.
    if addresses
        .iter()
        .any(|a| !probe_address(a.ip(), source != Source::Custom))
    {
        return Err(State::Blocked);
    }
    Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(host, &addresses)
        .timeout(LIMIT)
        .build()
        .map(|c| Transport::Https(c, url))
        .map_err(|_| State::Failed)
}

pub(super) async fn resolvers(
    server: Option<IpAddr>,
    international: bool,
    custom: Option<Url>,
    routes: &Routes,
) -> Vec<Resolver> {
    let mut endpoints = vec![
        (Source::Dnspod, "https://doh.pub/dns-query"),
        (Source::Alidns, "https://dns.alidns.com/dns-query"),
    ];
    if international {
        endpoints.extend([
            (Source::Cloudflare, "https://cloudflare-dns.com/dns-query"),
            (Source::Google, "https://dns.google/dns-query"),
        ]);
    }
    let mut urls: Vec<_> = endpoints
        .into_iter()
        .map(|(s, u)| (s, Url::parse(u).expect("built-in DoH URL")))
        .collect();
    if let Some(url) = custom {
        if !urls.iter().any(|(_, endpoint)| endpoint == &url) {
            urls.push((Source::Custom, url));
        }
    }
    let mut result = vec![Resolver {
        source: Source::Resolver,
        route: Route::Direct,
        transport: server.map(Transport::Udp).ok_or(State::Skipped),
    }];
    // Only built-ins may delegate endpoint resolution to a proxy. Sending
    // custom URLs there would defeat address pinning and the public IP check.
    for (source, url) in &urls {
        if *source == Source::Custom {
            continue;
        }
        if let Some(path) = routes.select(url) {
            result.push(Resolver {
                source: *source,
                route: path.route,
                transport: path.client(LIMIT).map(|c| Transport::Https(c, url.clone())),
            });
        }
    }
    result.extend(
        join_all(urls.into_iter().map(|(source, url)| async move {
            Resolver {
                source,
                route: Route::Direct,
                transport: timeout(LIMIT, doh_transport(source, url))
                    .await
                    .unwrap_or(Err(State::Timeout)),
            }
        }))
        .await,
    );
    result
}

async fn exchange(transport: &Transport, body: Vec<u8>) -> Result<Vec<u8>, State> {
    match transport {
        Transport::Udp(ip) => {
            let socket = UdpSocket::bind(if ip.is_ipv4() { "0.0.0.0:0" } else { "[::]:0" })
                .await
                .map_err(|_| State::Failed)?;
            socket
                .connect(SocketAddr::new(*ip, 53))
                .await
                .map_err(|_| State::Failed)?;
            socket.send(&body).await.map_err(|_| State::Failed)?;
            let mut data = vec![0; 4096];
            let len = socket.recv(&mut data).await.map_err(|_| State::Failed)?;
            data.truncate(len);
            Ok(data)
        }
        Transport::Https(client, url) => {
            let mut response = client
                .post(url.clone())
                .header("Accept", WIRE)
                .header("Content-Type", WIRE)
                .body(body)
                .send()
                .await
                .map_err(super::http_error)?;
            if response.status() != 200
                || !response
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .is_some_and(|v| {
                        v.split(';')
                            .next()
                            .unwrap_or("")
                            .trim()
                            .eq_ignore_ascii_case(WIRE)
                    })
            {
                return Err(State::Failed);
            }
            let mut data = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(super::http_error)? {
                if data.len() + chunk.len() > 65535 {
                    return Err(State::Failed);
                }
                data.extend_from_slice(&chunk);
            }
            Ok(data)
        }
    }
}

pub(super) fn decode(request: &Message, data: &[u8]) -> Result<Vec<IpAddr>, State> {
    let msg = Message::from_vec(data).map_err(|_| State::Failed)?;
    if msg.metadata.id != request.metadata.id
        || msg.metadata.message_type != MessageType::Response
        || msg.metadata.op_code != request.metadata.op_code
        || msg.metadata.truncation
        || msg.queries != request.queries
    {
        return Err(State::Failed);
    }
    match msg.metadata.response_code {
        ResponseCode::NoError => {}
        ResponseCode::NXDomain if msg.answers.is_empty() => return Err(State::Empty),
        _ => return Err(State::Failed),
    }
    let query = request.queries.first().ok_or(State::Failed)?;
    let mut name = &query.name;
    for _ in 0..8 {
        let Some(alias) = msg.answers.iter().find_map(|rr| match &rr.data {
            RData::CNAME(alias) if &rr.name == name => Some(&alias.0),
            _ => None,
        }) else {
            break;
        };
        name = alias;
    }
    Ok(msg
        .answers
        .iter()
        .filter(|rr| {
            &rr.name == name
                && rr.record_type() == query.query_type
                && rr.dns_class == query.query_class
        })
        .filter_map(|rr| rr.data.ip_addr())
        .take(16)
        .collect())
}

async fn query(transport: &Transport, host: &str, kind: RecordType) -> Result<Vec<IpAddr>, State> {
    let id = if matches!(transport, Transport::Udp(_)) {
        rand::random()
    } else {
        0
    };
    let mut msg = Message::new(id, MessageType::Query, OpCode::Query);
    msg.metadata.recursion_desired = true;
    msg.add_query(Query::query(
        Name::from_ascii(format!("{host}.")).map_err(|_| State::Failed)?,
        kind,
    ));
    let data = exchange(transport, msg.to_vec().map_err(|_| State::Failed)?).await?;
    decode(&msg, &data)
}

async fn answer(host: &str, resolver: Option<&Resolver>) -> Answer {
    let start = Instant::now();
    let source = resolver.map_or(Source::System, |r| r.source);
    let result = if let Some(r) = resolver {
        match &r.transport {
            Err(state) => Err(*state),
            Ok(transport) => {
                let (v4, v6) = tokio::join!(
                    timeout(LIMIT, query(transport, host, RecordType::A)),
                    timeout(LIMIT, query(transport, host, RecordType::AAAA)),
                );
                let mut ips = Vec::new();
                let mut error = None;
                for family in [v4, v6] {
                    match family.unwrap_or(Err(State::Timeout)) {
                        Ok(addrs) => ips.extend(addrs),
                        Err(state) => error = Some(state),
                    }
                }
                match error {
                    Some(state) if ips.is_empty() => Err(state),
                    Some(_) => Ok((State::Partial, ips)),
                    None => Ok((State::Ok, ips)),
                }
            }
        }
    } else {
        timeout(LIMIT, lookup_host((host, 443)))
            .await
            .map_err(|_| State::Timeout)
            .and_then(|r| r.map_err(|_| State::Failed))
            .map(|iter| (State::Ok, iter.map(|a| a.ip()).take(32).collect()))
    };
    let (mut state, mut addresses) = result.unwrap_or_else(|state| (state, vec![]));
    if addresses.is_empty() && state == State::Ok {
        state = State::Empty;
    }
    let mut seen = std::collections::HashSet::new();
    addresses.retain(|ip| seen.insert(*ip));
    Answer {
        source,
        route: resolver.map_or(Route::Direct, |r| r.route),
        state,
        addresses,
        elapsed_ms: start.elapsed().as_millis() as u64,
    }
}

pub(super) async fn sample(
    host: &str,
    resolvers: &[Resolver],
    confirm: Option<(&[Answer], IpAddr)>,
) -> Vec<Answer> {
    // Only repeat the OS lookup and providers that supplied the reference.
    let selected = resolvers.iter().filter(|r| {
        confirm.is_none_or(|(first, ip)| {
            !matches!(r.source, Source::Custom | Source::Resolver)
                && first.iter().any(|a| {
                    a.route == r.route
                        && a.source == r.source
                        && a.state == State::Ok
                        && a.addresses.contains(&ip)
                })
        })
    });
    join_all(
        std::iter::once(None)
            .chain(selected.map(Some))
            .map(|r| answer(host, r)),
    )
    .await
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum NegativeVerdict {
    Expected,
    SuspectedHijack,
    FakeIp,
    Inconclusive,
    Skipped,
}

#[derive(Serialize)]
pub(super) struct NegativeCheck {
    verdict: NegativeVerdict,
    addresses: Vec<IpAddr>,
}

pub(super) fn negative_result(replies: [Result<Vec<IpAddr>, State>; 2]) -> NegativeCheck {
    let addresses: Vec<_> = replies.iter().flatten().flatten().copied().collect();
    let verdict = if addresses.iter().copied().any(verdict::fake_ip) {
        NegativeVerdict::FakeIp
    } else if replies
        .iter()
        .all(|r| matches!(r, Ok(ips) if !ips.is_empty()))
    {
        NegativeVerdict::SuspectedHijack
    } else if replies.iter().all(|r| matches!(r, Err(State::Empty))) {
        NegativeVerdict::Expected
    } else {
        NegativeVerdict::Inconclusive
    };
    NegativeCheck { verdict, addresses }
}

// RFC 6761 reserves .invalid for negative answers. Only query the configured
// UDP resolver, never send these names to DoH or connect to the returned IPs.
pub(super) async fn negative_check(server: Option<IpAddr>) -> NegativeCheck {
    let Some(server) = server else {
        return NegativeCheck {
            verdict: NegativeVerdict::Skipped,
            addresses: vec![],
        };
    };
    let transport = Transport::Udp(server);
    let probe = || async {
        let name = format!("{:016x}.invalid", rand::random::<u64>());
        timeout(LIMIT, query(&transport, &name, RecordType::A))
            .await
            .unwrap_or(Err(State::Timeout))
    };
    let (a, b) = tokio::join!(probe(), probe());
    negative_result([a, b])
}
