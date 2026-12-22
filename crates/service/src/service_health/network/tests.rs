use super::*;
use dns::Source::*;
use hickory_proto::{
    op::{Message, MessageType, OpCode, Query, ResponseCode},
    rr::{Name, RData, Record, RecordType},
};
use serde_json::json;
use verdict::Verdict::*;

fn answer(source: dns::Source, ip: &str) -> Answer {
    Answer {
        source,
        route: Route::Direct,
        state: State::Ok,
        addresses: vec![ip.parse().unwrap()],
        elapsed_ms: 1,
    }
}

fn link(ip: &str, tls: State) -> Link {
    Link {
        address: ip.parse().unwrap(),
        stages: link::Stages {
            tcp: link::Step {
                state: State::Ok,
                elapsed_ms: 1,
            },
            tls: link::Step {
                state: tls,
                elapsed_ms: 1,
            },
        },
    }
}

#[test]
fn pollution_requires_three_consistent_rounds_and_validated_reference_tls() {
    let round = || {
        vec![
            answer(System, "8.8.4.4"),
            answer(Resolver, "8.8.4.4"),
            answer(Dnspod, "1.1.1.1"),
            answer(Alidns, "1.1.1.1"),
        ]
    };
    let bad = link("8.8.4.4", State::Failed);
    let good = link("1.1.1.1", State::Ok);
    let mut samples = vec![round(), round(), round()];
    assert_eq!(
        verdict::classify(
            &samples[..1],
            std::slice::from_ref(&bad),
            Some(&good),
            State::Timeout
        ),
        Mismatch
    );
    assert_eq!(
        verdict::classify(&samples, std::slice::from_ref(&bad), None, State::Timeout),
        Mismatch
    );
    assert_eq!(
        verdict::classify(
            &samples,
            &[link("8.8.4.4", State::Ok)],
            Some(&good),
            State::Timeout
        ),
        Mismatch
    );
    assert_eq!(
        verdict::classify(
            &samples,
            std::slice::from_ref(&bad),
            Some(&good),
            State::Timeout
        ),
        SuspectedPollution
    );
    samples[2][3].source = Custom;
    assert_eq!(
        verdict::classify(&samples, &[bad], Some(&good), State::Timeout),
        Mismatch
    );
}

#[test]
fn missing_references_fake_ip_and_cdn_are_not_pollution() {
    let fake = "198.18.5.32".parse().unwrap();
    assert!(probe_address(fake, true));
    assert!(!probe_address(fake, false));
    assert!(!probe_address("10.0.0.1".parse().unwrap(), true));
    let verdict = |answers| verdict::classify(&[answers], &[], None, State::Timeout);
    assert_eq!(verdict(vec![answer(System, "198.19.1.5")]), FakeIp);
    assert_eq!(verdict(vec![answer(System, "10.10.10.10")]), NonPublic);
    assert_eq!(
        verdict(vec![answer(System, "1.1.1.1"), answer(Resolver, "1.1.1.1")]),
        Insufficient
    );
    assert_eq!(
        verdict(vec![
            answer(System, "1.1.1.1"),
            answer(Dnspod, "2606:4700::1")
        ]),
        Insufficient
    );
    assert_eq!(
        verdict(vec![answer(System, "1.1.1.1"), answer(Alidns, "1.1.1.1")]),
        Consistent
    );
    assert_eq!(
        verdict(vec![answer(System, "1.1.1.1"), answer(Alidns, "1.0.0.1")]),
        Mismatch
    );
    let mut failure = answer(System, "1.1.1.1");
    failure.addresses.clear();
    assert_eq!(
        verdict(vec![failure, answer(Dnspod, "1.1.1.1")]),
        SystemFailed
    );
}

#[test]
fn fake_ip_does_not_hide_doh_differences_or_turn_them_into_pollution() {
    let mut answers = vec![
        answer(System, "198.18.0.8"),
        answer(Dnspod, "8.8.4.4"),
        answer(Google, "2606:4700::1"),
    ];
    assert!(!verdict::doh_disagreement(&answers));
    answers.push(answer(Cloudflare, "1.1.1.1"));
    answers[3].route = Route::System;
    assert!(verdict::doh_disagreement(&answers));
    assert_eq!(verdict::reference(&answers), None);
    assert_eq!(verdict::classify(&[answers], &[], None, State::Ok), FakeIp);
}

#[test]
fn two_routes_to_one_resolver_do_not_establish_independent_consensus() {
    let mut round = vec![
        answer(System, "8.8.4.4"),
        answer(Cloudflare, "1.1.1.1"),
        answer(Cloudflare, "1.1.1.1"),
    ];
    round[2].route = Route::System;
    assert_eq!(verdict::reference(&round), None);
    round.push(answer(Custom, "1.1.1.1"));
    assert_eq!(verdict::reference(&round), None);
    round.push(answer(Google, "2606:4700::1"));
    assert_eq!(verdict::reference(&round), None);
    round.push(answer(Google, "1.1.1.1"));
    round[5].state = State::Partial;
    assert_eq!(verdict::reference(&round), None);
    round[5].state = State::Ok;
    assert_eq!(verdict::reference(&round), Some("1.1.1.1".parse().unwrap()));
}

#[test]
fn persistent_disagreement_is_distinct_from_pollution_if_reference_tls_fails() {
    let round = || {
        let mut answers = vec![
            answer(System, "8.8.4.4"),
            answer(Resolver, "8.8.8.8"),
            answer(Dnspod, "9.9.9.9"),
            answer(Cloudflare, "1.0.0.1"),
            answer(Google, "1.0.0.1"),
        ];
        answers[3].route = Route::System;
        answers[4].route = Route::System;
        answers
    };
    let mut samples = vec![round(), round(), round()];
    let local = [link("8.8.4.4", State::Timeout)];
    let reference = link("1.0.0.1", State::Failed);
    assert_eq!(verdict::reference(&samples[0]), Some(reference.address));
    assert_eq!(
        verdict::classify(&samples, &local, Some(&reference), State::Timeout),
        PersistentMismatch
    );
    let passed = link("1.0.0.1", State::Ok);
    assert_eq!(
        verdict::classify(&samples, &local, Some(&passed), State::Ok),
        Mismatch
    );
    assert_eq!(
        verdict::classify(&samples, &local, Some(&passed), State::Timeout),
        SuspectedPollution
    );
    samples[1][0] = answer(System, "9.9.9.9");
    assert_eq!(
        verdict::classify(&samples, &local, Some(&passed), State::Timeout),
        Mismatch
    );
}

#[test]
fn negative_controls_require_two_address_answers_and_exclude_fake_ip() {
    let check = |pair| json!(dns::negative_result(pair))["verdict"].clone();
    let positive = || Ok(vec!["8.8.4.4".parse().unwrap()]);
    assert_eq!(check([positive(), positive()]), "suspected_hijack");
    assert_eq!(check([positive(), Err(State::Timeout)]), "inconclusive");
    assert_eq!(check([positive(), Ok(vec![])]), "inconclusive");
    assert_eq!(
        check([positive(), Ok(vec!["198.18.2.1".parse().unwrap()])]),
        "fake_ip"
    );
    assert_eq!(check([Err(State::Empty), Err(State::Empty)]), "expected");
    let mut msg = Message::new(0, MessageType::Query, OpCode::Query);
    msg.add_query(Query::query(
        Name::from_ascii("check.invalid.").unwrap(),
        RecordType::A,
    ));
    let mut reply = msg.clone().into_response();
    reply.metadata.response_code = ResponseCode::NXDomain;
    assert_eq!(
        dns::decode(&msg, &reply.to_vec().unwrap()),
        Err(State::Empty)
    );
    reply.metadata.id = 1;
    assert_eq!(
        dns::decode(&msg, &reply.to_vec().unwrap()),
        Err(State::Failed)
    );
}

#[tokio::test]
async fn failed_authenticated_tunnel_keeps_the_selected_route_and_redacts_credentials() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let proxy = format!(
        "http://fixture:fake-pass@{}",
        listener.local_addr().unwrap()
    );
    let url = Url::parse("https://example.invalid/").unwrap();
    let routes = Routes::new(Some(&proxy));
    let server = async {
        for _ in 0..2 {
            let (mut conn, _) = listener.accept().await.unwrap();
            let mut request = vec![];
            while !request.ends_with(b"\r\n\r\n") {
                request.push(conn.read_u8().await.unwrap());
            }
            let text = String::from_utf8(request).unwrap().to_lowercase();
            assert!(text.starts_with("connect example.invalid:443 http/1.1"));
            assert!(text.contains("proxy-authorization: basic "));
            conn.write_all(
                b"HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n",
            )
            .await
            .unwrap();
        }
    };
    let (check, _) = timeout(Duration::from_secs(6), async {
        tokio::join!(link::proxy_check(&url, routes.select(&url)), server)
    })
    .await
    .unwrap();
    let report = json!(check);
    assert_eq!(report["tcp"]["state"], "failed");
    assert_eq!(report["tls"]["state"], "skipped");
    assert_eq!(report["https"]["state"], "failed");
    assert_eq!(report["https"]["route"], "global");
    assert!(!report.to_string().contains("fixture") && !report.to_string().contains("127.0.0.1"));
    assert!(link::proxy_check(&url, None).await.is_none());
    let bad = Routes::new(Some("invalid://bad")).select(&url).unwrap();
    assert!(bad.client(Duration::from_secs(1)).is_err());
}

#[test]
fn dns_follows_cname_and_only_returns_the_requested_address_family() {
    let name = Name::from_ascii("service.example.").unwrap();
    let alias = Name::from_ascii("edge.example.").unwrap();
    let mut request = Message::new(0, MessageType::Query, OpCode::Query);
    request.add_query(Query::query(name.clone(), RecordType::AAAA));
    let mut response = request.clone().into_response();
    response
        .add_answer(Record::from_rdata(
            name,
            60,
            RData::CNAME(hickory_proto::rr::rdata::CNAME(alias.clone())),
        ))
        .add_answer(Record::from_rdata(
            alias.clone(),
            60,
            RData::A("192.0.2.1".parse().unwrap()),
        ))
        .add_answer(Record::from_rdata(
            alias,
            60,
            RData::AAAA("2001:db8::1".parse().unwrap()),
        ));
    assert_eq!(
        dns::decode(&request, &response.to_vec().unwrap()).unwrap(),
        vec!["2001:db8::1".parse::<IpAddr>().unwrap()]
    );
}

#[test]
fn dns_packet_requires_matching_question_id_and_owner() {
    let mut request = Message::new(124, MessageType::Query, OpCode::Query);
    let name = Name::from_ascii("example.com.").unwrap();
    request.add_query(Query::query(name.clone(), RecordType::A));
    let mut response = request.clone().into_response();
    response
        .add_answer(Record::from_rdata(
            Name::from_ascii("other.example.").unwrap(),
            10,
            RData::A("8.8.8.8".parse().unwrap()),
        ))
        .add_answer(Record::from_rdata(
            name,
            10,
            RData::A("1.2.3.4".parse().unwrap()),
        ));
    assert_eq!(
        dns::decode(&request, &response.to_vec().unwrap()).unwrap(),
        vec!["1.2.3.4".parse::<IpAddr>().unwrap()]
    );
    response.metadata.id = 123;
    assert!(dns::decode(&request, &response.to_vec().unwrap()).is_err());
    response.metadata.id = 124;
    response.metadata.truncation = true;
    assert!(dns::decode(&request, &response.to_vec().unwrap()).is_err());
    response.metadata.truncation = false;
    response.queries[0].query_type = RecordType::AAAA;
    assert!(dns::decode(&request, &response.to_vec().unwrap()).is_err());
    assert!(dns::decode(&request, &[0; 6]).is_err());
}

#[tokio::test]
async fn rejects_untrusted_targets_and_credential_bearing_endpoints_before_network_io() {
    for url in [
        "http://example.com",
        "https://localhost",
        "https://127.1",
        "https://[::1]",
        "https://user:password@example.com/",
        "https://example.com:444/dns-query",
        "https://example.com/?token=value",
    ] {
        assert_eq!(
            diagnose(Some(&json!({"customDoh":url})))
                .await
                .err()
                .as_deref(),
            Some("health_invalid_doh")
        );
    }
    assert!(diagnose(Some(&json!({"url":"https://example.com/"})))
        .await
        .is_err());
    for addr in [
        "127.0.0.1",
        "::ffff:10.1.1.1",
        "100.64.0.1",
        "169.254.169.254",
        "fc00::1",
        "2001:db8::1",
        "198.18.1.1",
        "::1",
    ] {
        assert!(!public_ip(addr.parse().unwrap()));
    }
    assert_eq!(
        origin("https://user:password@example.org:8443/api/private?key=value")
            .unwrap()
            .as_str(),
        "https://example.org:8443/"
    );
}

#[test]
fn only_the_official_trace_host_gets_an_unauthenticated_trace_request() {
    let client = link::Path::direct().client(Duration::from_secs(5)).unwrap();
    for (origin, trace) in [
        ("https://chat.openai.com/", true),
        ("https://chat.openai.com:8443/", false),
        ("https://chat.openai.com.example.org/", false),
        ("https://api.openai.com/", false),
        ("https://chatgpt.com/", false),
        ("https://auth.openai.com/", false),
    ] {
        let url = Url::parse(origin).unwrap();
        let probe = link::HttpProbe::for_origin(&url);
        let request = probe.request(&client, &url).build().unwrap();
        assert!(!request.headers().contains_key("authorization"));
        assert!(!request.headers().contains_key("cookie"));
        assert!(request.body().is_none());
        if trace {
            assert_eq!(json!(probe), "cloudflare_trace");
            assert_eq!(request.method(), reqwest::Method::GET);
            assert_eq!(
                request.url().as_str(),
                "https://chat.openai.com/cdn-cgi/trace"
            );
        } else {
            assert_eq!(json!(probe), "site_root");
            assert_eq!(request.method(), reqwest::Method::HEAD);
            assert_eq!(request.url(), &url);
        }
    }
}

#[tokio::test]
async fn root_probe_only_sends_head_and_never_follows_redirects() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    let server = async {
        let (mut conn, _) = listener.accept().await.unwrap();
        let mut request = vec![];
        while !request.ends_with(b"\r\n\r\n") {
            request.push(conn.read_u8().await.unwrap());
        }
        let text = String::from_utf8(request).unwrap().to_lowercase();
        assert!(text.starts_with("head / http/1.1"));
        assert!(!text.contains("authorization") && !text.contains("cookie"));
        conn.write_all(b"HTTP/1.1 302 Found\r\nLocation: /other\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
    };
    let direct = link::Path::direct();
    let (http, _) = tokio::join!(link::https(&url, &direct), server);
    assert_eq!(json!(http)["probe"], "site_root");
    assert_eq!(json!(http)["statusCode"], 302);
}
