# Service health dashboard

Open **Service Health** in the sidebar. Desktop and Web users, including members, administrators and system administrators, see the same sanitized summary for their CodexManager service.

## Official OpenAI service status

The top panel shows the [OpenAI status page](https://status.openai.com/) indicator alongside Codex API, Responses, Chat Completions, Codex on Web and Codex in ChatGPT Desktop. The overall indicator spans all products and can differ from individual components. The check time is when the CM server completed the query, shown in the viewer’s local time zone.

Click **Overall** or a component to see the raw status value, source API link and check time. Overall details include the official description and page update time. Component details include the component ID and update time. These timestamps can predate the check. Opening a dialog uses the existing results and marks missing fields as “Not provided”.

The active page calls `serviceHealth/officialStatus` once per minute. The service reads `/api/v2/status.json` and `/api/v2/components.json` directly in parallel with separate six-second timeouts. It uses no account credentials, cookies, configured proxies or model calls. All viewers share a 60-second cache, including manual refreshes and failed checks. Each source can fail independently. Missing or unrecognized component states appear as unknown. Unavailable data establishes neither normal operation nor an outage.

## Request observations

- The dashboard samples up to the latest 2,000 inference requests from the last 60 minutes and indicates when the sampling limit is reached. It reads existing request logs and does not call models proactively.
- Codex, Claude and unknown sources have separate request counts, sample success rates, first-response latency, error categories and user reports. Classification uses the actual routed source, not the client's protocol path. Uncertain errors remain unclassified.
- Sample success rate is successful requests divided by all sampled requests. Rate limits, local/client errors and network errors are counted separately and do not establish an official outage. First-response statistics use successful requests with recorded latency; P95 is calculated from sorted samples.
- Insufficient observations show an unknown status. Storage failures show an error rather than a healthy result. The visible page refreshes every 15 seconds and supports manual refresh.

## Network diagnostics

Administrators and system administrators can select **Run checks**. The service host runs the probes, so Docker tests the container network and remote deployments test the server network. Refreshing the dashboard never triggers probes. Results go only to the caller, stay out of shared statistics and do not change DNS, hosts or proxy settings.

1. For `chatgpt.com`, `chat.openai.com` and `auth.openai.com`, compare system resolution, the first configured DNS server over UDP port 53 and DoH from DNSPod and AliDNS. The configured server may be a gateway, container resolver or local forwarder. Select **Also query Cloudflare and Google** for additional comparisons. **Test options** accepts one custom DoH endpoint supporting DNS wire-format POST. Custom DoH runs directly over HTTPS on port 443 with pinned public addresses. Credentials, query strings, fragments and redirects are disallowed.
2. Expand a domain for side-by-side direct and proxy results for built-in DoH, TCP, TLS and HTTPS. Direct connections skip explicit proxies but can still go through TUN. The proxy column uses the CM global proxy first, otherwise the service process matches system or environment rules separately for each site and DoH endpoint. Unmatched or bypassed targets skip the proxy test. Proxy failures never fall back to direct connections. Proxied DoH queries the named resolver through the proxy and cannot reveal which DNS server the proxy itself uses.
3. Direct checks test up to the first four system addresses and skip non-public IPs. Built-in sites and built-in DoH also allow TUN virtual addresses in `198.18.0.0/15`. TCP tunnel time includes connecting to the proxy and negotiating CONNECT or SOCKS. The proxy-to-site TCP time cannot be measured separately. Both paths verify TLS against the original hostname. HTTPS uses a separate connection, so the results can differ. For `chat.openai.com` both paths fetch [Cloudflare Trace](https://chat.openai.com/cdn-cgi/trace) and check HTTP 200, plain text, hostname, HTTPS and trace fields. The UI shows the exit region, Cloudflare edge, HTTP and TLS versions. When both traces are valid, the server compares exit IPs without returning full exit IPs or raw trace data. Routing or TUN may lead to a shared exit. A successful trace only tests the path to ChatGPT via Cloudflare. It cannot verify OpenAI API or model availability. All other sites use `HEAD /`. Requests send no model keys, account tokens or cookies and follow no redirects. Configured proxy authentication applies. HTTP 403, 405 or 421 only indicates that a response arrived.
4. Additional checks are enabled by default. They include up to four extra distinct HTTPS domain targets from the default upstream and active aggregate APIs, preserving ports and aggregate proxy bypass rules. Custom upstream domains only undergo system lookup and connection tests. They are never sent to additional DNS providers. The first three enabled account proxies and each active pool route are sampled against `chat.openai.com/cdn-cgi/trace` and identified only by number. These samples cannot represent every account.

**Interpretation**

- System answers in the Fake-IP range are flagged separately. Successful DoH only means a reply arrived. Disjoint answers within an IP family are flagged even when lookups succeed. CDN routing, caching and proxy rules can also cause differences. Missing comparable results mean insufficient evidence. Connection tests still run.
- When two built-in DoH providers agree on a reference IP and their same-family answers are disjoint from the system addresses, the service repeats the system lookup and those reference queries twice. Multiple routes to one provider count once. Custom DoH never votes. Suspected DNS poisoning requires three rounds of stable system addresses and persistent disagreement, failed TCP or TLS for all system addresses, failed direct HTTPS and successful TLS to the reference IP for the original hostname. If the reference connection also fails, the result indicates a persistent discrepancy. Network blocking remains possible.
- The hijacking check sends A queries for two random `.invalid` names only to the configured network DNS server. It never connects to the returned addresses. Two positive address responses suggest possible hijacking, with Fake-IP taking precedence. Two NXDOMAIN responses only rule out a wildcard response for those names. They cannot exclude targeted interference. Check gateway filtering, hosts, proxy rules and request logs before attributing a specific 429 or capacity error to DNS.

## Incident reports

Select **Report an incident**, then choose a provider, symptom and broad region. Reports expire after 30 minutes; mark your own report resolved when service recovers. Repeated reports from the same user do not increase the count of independent reporters, and frequent changes are rate-limited.

Other users see aggregate counts and broad regions, not your report identity, and cannot resolve your reports. Existing request-log permissions remain in place. Shared responses contain no account details, keys, request content, upstream addresses or raw errors.

## Coverage

Request statistics and reports cover this service only. It does not send health data externally or share across independent deployments. Local observations and reports can indicate a problem affecting this service, but cannot establish an official regional or global outage.
