#[path = "gateway_logs/anthropic.rs"]
mod anthropic;
#[path = "gateway_logs/anthropic_stream.rs"]
mod anthropic_stream;
#[path = "gateway_logs/basic.rs"]
mod basic;
#[path = "gateway_logs/chat_non_stream_tools.rs"]
mod chat_non_stream_tools;
#[path = "gateway_logs/compaction.rs"]
mod compaction;
#[path = "gateway_logs/fast_policy.rs"]
mod fast_policy;
#[path = "gateway_logs/hybrid_routing.rs"]
mod hybrid_routing;
#[path = "gateway_logs/images.rs"]
mod images;
#[path = "gateway_logs/prompt_cache.rs"]
mod prompt_cache;
#[path = "gateway_logs/protocol_error_passthrough.rs"]
mod protocol_error_passthrough;
#[path = "gateway_logs/protocol_response_edges.rs"]
mod protocol_response_edges;
#[path = "gateway_logs/protocol_roundtrip.rs"]
mod protocol_roundtrip;
#[path = "gateway_logs/request_gate.rs"]
mod request_gate;
#[path = "gateway_logs/retry_logging.rs"]
mod retry_logging;
#[path = "gateway_logs/stream_timeout_failover.rs"]
mod stream_timeout_failover;
#[path = "gateway_logs/support.rs"]
mod support;
#[path = "gateway_logs/usage_limit_failover.rs"]
mod usage_limit_failover;

pub(crate) use support::*;
