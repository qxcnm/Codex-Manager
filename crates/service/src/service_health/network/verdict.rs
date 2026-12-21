use super::{
    dns::{Answer, Source},
    link::Link,
    public_ip, State,
};
use serde::Serialize;
use std::net::IpAddr;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Verdict {
    Consistent,
    Insufficient,
    SystemFailed,
    FakeIp,
    NonPublic,
    Mismatch,
    PersistentMismatch,
    SuspectedPollution,
}

fn overlaps(a: &[IpAddr], b: &[IpAddr]) -> bool {
    a.iter().any(|ip| b.contains(ip))
}

pub(super) fn fake_ip(ip: IpAddr) -> bool {
    matches!(ip.to_canonical(), IpAddr::V4(ip) if matches!(ip.octets(), [198,18..=19,_,_]))
}

fn same_family(a: IpAddr, b: IpAddr) -> bool {
    a.is_ipv4() == b.is_ipv4()
}

fn disagreement(local: &[IpAddr], remote: &[IpAddr]) -> bool {
    local.iter().any(|ip| {
        let mut comparable = remote.iter().filter(|r| same_family(**r, *ip)).peekable();
        comparable.peek().is_some() && !comparable.any(|r| local.contains(r))
    })
}

fn builtin_answer(a: &Answer) -> bool {
    matches!(
        a.source,
        Source::Dnspod | Source::Alidns | Source::Google | Source::Cloudflare
    ) && a.state == State::Ok
}

// With Fake-IP the local answer is synthetic. Independent of that verdict,
// indicate when two successful DoH lookups have disjoint comparable answers.
pub(super) fn doh_disagreement(answers: &[Answer]) -> bool {
    answers.iter().enumerate().any(|(i, a)| {
        builtin_answer(a)
            && answers[i + 1..]
                .iter()
                .any(|b| builtin_answer(b) && disagreement(&a.addresses, &b.addresses))
    })
}

// Two routes to one provider still count as one source. A custom endpoint
// could also alias a preset, so it never votes. Compare within one IP family.
fn supported(answers: &[Answer], ip: IpAddr) -> bool {
    let local = &answers[0].addresses;
    if !public_ip(ip) || !local.iter().any(|l| same_family(*l, ip)) {
        return false;
    }
    let mut providers = answers.iter().filter(|a| {
        builtin_answer(a)
            && a.addresses.contains(&ip)
            && !a
                .addresses
                .iter()
                .any(|v| same_family(*v, ip) && local.contains(v))
    });
    let Some(first) = providers.next() else {
        return false;
    };
    providers.any(|other| other.source != first.source)
}

pub(super) fn reference(answers: &[Answer]) -> Option<IpAddr> {
    let local = answers.first()?;
    if local.state != State::Ok
        || local.addresses.is_empty()
        || !local.addresses.iter().all(|ip| public_ip(*ip))
    {
        return None;
    }
    // Stabilize selection across DNS answer ordering and CDN rotations.
    answers
        .iter()
        .flat_map(|a| a.addresses.iter().copied())
        .filter(|ip| supported(answers, *ip))
        .min()
}

pub(super) fn classify(
    samples: &[Vec<Answer>],
    links: &[Link],
    reference_link: Option<&Link>,
    direct_https: State,
) -> Verdict {
    let answers = &samples[0];
    let ips = &answers[0].addresses;
    if ips.is_empty() {
        return Verdict::SystemFailed;
    }
    if ips.iter().any(|ip| fake_ip(*ip)) {
        return Verdict::FakeIp;
    }
    if ips.iter().any(|ip| !public_ip(*ip)) {
        return Verdict::NonPublic;
    }
    if let Some(link) = reference_link {
        if samples.len() == 3
            && matches!(direct_https, State::Failed | State::Timeout)
            && samples.iter().all(|round| {
                round[0].state == State::Ok
                    && round[0].addresses.len() == ips.len()
                    && ips.iter().all(|v| round[0].addresses.contains(v))
                    && supported(round, link.address)
            })
            && ips.iter().all(|ip| {
                links.iter().any(|l| {
                    l.address == *ip
                        && (matches!(l.stages.tcp.state, State::Failed | State::Timeout)
                            || matches!(l.stages.tls.state, State::Failed | State::Timeout))
                })
            })
        {
            return if link.stages.tls.state == State::Ok {
                Verdict::SuspectedPollution
            } else {
                Verdict::PersistentMismatch
            };
        }
    }
    if answers[1..].iter().any(|a| disagreement(ips, &a.addresses)) {
        return Verdict::Mismatch;
    }
    if answers[1..].iter().any(|a| {
        !matches!(a.source, Source::Resolver | Source::Custom)
            && a.state == State::Ok
            && overlaps(ips, &a.addresses)
    }) {
        return Verdict::Consistent;
    }
    Verdict::Insufficient
}
