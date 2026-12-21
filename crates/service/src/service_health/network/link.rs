use super::{probe_address, trace, State};
use axum::http::Uri;
use hyper_tls::HttpsConnector;
use hyper_util::{
    client::{
        legacy::connect::{
            proxy::{SocksV4, SocksV5, Tunnel},
            HttpConnector,
        },
        proxy::matcher::{Intercept, Matcher},
    },
    rt::TokioIo,
};
use reqwest::{Client, Proxy, Url};
use serde::Serialize;
use std::{
    future::Future,
    net::IpAddr,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpStream,
    time::timeout,
};
use tokio_native_tls::{native_tls, TlsConnector};
use tower::ServiceExt;

const STEP: Duration = Duration::from_millis(2500);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Step {
    pub state: State,
    pub elapsed_ms: u64,
}

impl Step {
    fn finish(state: State, start: Instant) -> Self {
        Self {
            state,
            elapsed_ms: start.elapsed().as_millis() as u64,
        }
    }
    fn skipped() -> Self {
        Self {
            state: State::Skipped,
            elapsed_ms: 0,
        }
    }
}

#[derive(Serialize)]
pub(super) struct Stages {
    pub tcp: Step,
    pub tls: Step,
}

#[derive(Serialize)]
pub(super) struct Link {
    pub address: IpAddr,
    #[serde(flatten)]
    pub stages: Stages,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Route {
    Direct,
    System,
    Global,
    Account,
    Pool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Http {
    route: Route,
    probe: HttpProbe,
    #[serde(flatten)]
    step: Step,
    status_code: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    trace: Option<trace::Trace>,
}

impl Http {
    pub fn same_exit_ip(&self, other: &Self) -> Option<bool> {
        Some(self.trace.as_ref()?.ip == other.trace.as_ref()?.ip)
    }

    // An unexpected trace payload does not make a completed HTTPS exchange
    // evidence of DNS poisoning.
    pub fn transport_state(&self) -> State {
        if self.status_code.is_some() {
            State::Ok
        } else {
            self.step.state
        }
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum HttpProbe {
    SiteRoot,
    CloudflareTrace,
}

impl HttpProbe {
    pub(super) fn for_origin(url: &Url) -> Self {
        if url.scheme() == "https" && url.domain() == Some(trace::HOST) && url.port().is_none() {
            Self::CloudflareTrace
        } else {
            Self::SiteRoot
        }
    }

    pub(super) fn request(self, client: &Client, url: &Url) -> reqwest::RequestBuilder {
        match self {
            Self::SiteRoot => client.head(url.clone()),
            Self::CloudflareTrace => {
                let mut endpoint = url.clone();
                endpoint.set_path("/cdn-cgi/trace");
                client.get(endpoint)
            }
        }
    }
}

#[derive(Serialize)]
pub(super) struct ProxyCheck {
    #[serde(flatten)]
    stages: Stages,
    pub https: Http,
}

// Match the target and each DoH endpoint independently. Freeze the result for
// both clients so a failed or malformed proxy can never fall back to direct.
pub(super) struct Routes {
    route: Route,
    matcher: Matcher,
}

// Intercepts include authentication. Keep them out of reports and errors.
pub(super) struct Path {
    pub route: Route,
    proxy: Option<Intercept>,
}

impl Routes {
    pub fn new(global: Option<&str>) -> Self {
        match global {
            Some(url) => Self::explicit(Route::Global, url),
            None => Self {
                route: Route::System,
                matcher: Matcher::from_system(),
            },
        }
    }

    pub fn explicit(route: Route, url: &str) -> Self {
        Self {
            route,
            matcher: Matcher::builder().all(url).build(),
        }
    }

    pub fn select(&self, url: &Url) -> Option<Path> {
        let proxy = url
            .as_str()
            .parse::<Uri>()
            .ok()
            .and_then(|uri| self.matcher.intercept(&uri));
        if self.route == Route::System && proxy.is_none() {
            return None;
        }
        Some(Path {
            route: self.route,
            proxy,
        })
    }
}

impl Path {
    pub fn direct() -> Self {
        Self {
            route: Route::Direct,
            proxy: None,
        }
    }

    pub fn client(&self, limit: Duration) -> Result<Client, State> {
        let mut builder = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(limit);
        if self.route != Route::Direct {
            let intercept = self.proxy.as_ref().ok_or(State::Failed)?;
            let mut proxy = Proxy::all(intercept.uri().to_string()).map_err(super::http_error)?;
            if let Some(auth) = intercept.basic_auth() {
                proxy = proxy.custom_http_auth(auth.clone());
            } else if let Some((user, pass)) = intercept.raw_auth() {
                proxy = proxy.basic_auth(user, pass);
            }
            builder = builder.proxy(proxy);
        }
        builder.build().map_err(super::http_error)
    }
}

async fn measure<T: AsyncRead + AsyncWrite + Unpin, E>(
    host: &str,
    connect: impl Future<Output = Result<T, E>>,
) -> Stages {
    let start = Instant::now();
    let stream = match timeout(STEP, connect).await {
        Ok(Ok(stream)) => stream,
        other => {
            return Stages {
                tcp: Step::finish(
                    if other.is_err() {
                        State::Timeout
                    } else {
                        State::Failed
                    },
                    start,
                ),
                tls: Step::skipped(),
            }
        }
    };
    let tcp = Step::finish(State::Ok, start);
    let start = Instant::now();
    // Always verify the original hostname, even when dialing a reference IP.
    let result = timeout(STEP, async {
        let tls = TlsConnector::from(native_tls::TlsConnector::new()?);
        tls.connect(host, stream).await
    })
    .await;
    let tls = Step::finish(
        match result {
            Ok(Ok(_)) => State::Ok,
            Ok(Err(_)) => State::Failed,
            Err(_) => State::Timeout,
        },
        start,
    );
    Stages { tcp, tls }
}

pub(super) async fn check(host: &str, port: u16, address: IpAddr, built_in: bool) -> Link {
    let stages = if probe_address(address, built_in) {
        measure(host, TcpStream::connect((address, port))).await
    } else {
        Stages {
            tcp: Step {
                state: State::Blocked,
                elapsed_ms: 0,
            },
            tls: Step::skipped(),
        }
    };
    Link { address, stages }
}

// Measure the complete CONNECT/SOCKS negotiation. The TCP latency from the
// proxy to the destination, and the resolver used there, are not observable.
async fn tunnel(url: &Url, path: &Path) -> Result<impl AsyncRead + AsyncWrite + Unpin, ()> {
    let proxy = path.proxy.as_ref().ok_or(())?;
    let uri = proxy.uri();
    let mut http = HttpConnector::new();
    http.enforce_http(false);
    let tls = native_tls::TlsConnector::new().map_err(|_| ())?;
    let connector = HttpsConnector::from((http, tls.into()));
    let scheme = uri.scheme_str().ok_or(())?;
    // Match reqwest's local vs remote name resolution without blocking the runtime.
    let dst: Uri = if matches!(scheme, "socks4" | "socks5") {
        let addr = tokio::net::lookup_host((
            url.domain().ok_or(())?,
            url.port_or_known_default().ok_or(())?,
        ))
        .await
        .map_err(|_| ())?
        .next()
        .ok_or(())?;
        format!("https://{addr}").parse().map_err(|_| ())?
    } else {
        url.as_str().parse().map_err(|_| ())?
    };
    let stream = match scheme {
        "http" | "https" => {
            let mut svc = Tunnel::new(uri.clone(), connector);
            if let Some(auth) = proxy.basic_auth() {
                svc = svc.with_auth(auth.clone());
            }
            svc.oneshot(dst).await.map_err(|_| ())?
        }
        "socks4" | "socks4a" => SocksV4::new(uri.clone(), connector)
            .oneshot(dst)
            .await
            .map_err(|_| ())?,
        "socks5" | "socks5h" => {
            let mut svc = SocksV5::new(uri.clone(), connector);
            if let Some((user, pass)) = proxy.raw_auth() {
                svc = svc.with_auth(user.into(), pass.into());
            }
            svc.oneshot(dst).await.map_err(|_| ())?
        }
        _ => return Err(()),
    };
    Ok(TokioIo::new(stream))
}

pub(super) async fn proxy_check(url: &Url, path: Option<Path>) -> Option<ProxyCheck> {
    let path = path?;
    let (stages, https) = tokio::join!(
        measure(url.domain()?, tunnel(url, &path)),
        https(url, &path),
    );
    Some(ProxyCheck { stages, https })
}

pub(super) async fn https(url: &Url, path: &Path) -> Http {
    let start = Instant::now();
    let probe = HttpProbe::for_origin(url);
    let result = async {
        // Any HTTP status is evidence of a response, not authenticated API health.
        let client = path.client(Duration::from_secs(5))?;
        probe
            .request(&client, url)
            .send()
            .await
            .map_err(super::http_error)
    }
    .await;
    let (state, status_code, trace) = match result {
        Ok(response) => {
            let status = Some(response.status().as_u16());
            match probe {
                HttpProbe::SiteRoot => (State::Ok, status, None),
                HttpProbe::CloudflareTrace => match trace::read(response).await {
                    Ok(trace) => (State::Ok, status, Some(trace)),
                    Err(state) => (state, status, None),
                },
            }
        }
        Err(error) => (error, None, None),
    };
    Http {
        route: path.route,
        probe,
        step: Step::finish(state, start),
        status_code,
        trace,
    }
}
