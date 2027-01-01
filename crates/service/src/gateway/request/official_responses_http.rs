use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const INSTALLATION_ID_KEY: &str = "x-codex-installation-id";
// The Codex Responses backend requires non-empty instructions. Keep this
// transport fallback deliberately neutral: it must not assign a persona or
// replace any non-empty client-provided instructions.
const MINIMAL_CODEX_COMPAT_INSTRUCTIONS: &str = "Follow the user's instructions.";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub(crate) struct OfficialResponsesHttpRequest {
    pub(crate) model: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) instructions: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) input: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) tools: Vec<Value>,
    #[serde(default, skip_serializing_if = "is_null_or_empty_string")]
    pub(crate) tool_choice: Value,
    #[serde(default)]
    pub(crate) parallel_tool_calls: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) reasoning: Option<Value>,
    #[serde(default)]
    pub(crate) store: bool,
    #[serde(default)]
    pub(crate) stream: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) stream_options: Option<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) include: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) service_tier: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) prompt_cache_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) text: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) client_metadata: Option<Map<String, Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) access_programs: Option<Value>,
    #[serde(flatten)]
    pub(crate) extra: Map<String, Value>,
}

fn is_null_or_empty_string(value: &Value) -> bool {
    value.is_null() || value.as_str().is_some_and(str::is_empty)
}

#[derive(Debug, Default)]
pub(crate) struct CodexResponsesRewriteResult {
    pub(crate) changed: bool,
    pub(crate) dropped_keys: Vec<String>,
}

pub(crate) fn is_compact_path(path: &str) -> bool {
    let normalized = path.split('?').next().unwrap_or(path);
    normalized == "/v1/responses/compact"
}

fn is_standard_responses_path(path: &str) -> bool {
    let normalized = path.split('?').next().unwrap_or(path);
    normalized == "/v1/responses"
}

fn is_official_responses_normalize_path(path: &str) -> bool {
    path == "/v1/responses"
        || path.starts_with("/v1/responses?")
        || path == "/v1/responses/compact"
        || path.starts_with("/v1/responses/compact?")
}

pub(crate) fn is_responses_path(path: &str) -> bool {
    is_standard_responses_path(path) || is_compact_path(path)
}

fn ensure_non_empty_instructions(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_standard_responses_path(path) {
        return false;
    }
    if obj
        .get("instructions")
        .and_then(Value::as_str)
        .map(str::trim)
        .is_some_and(|value| !value.is_empty())
    {
        return false;
    }
    obj.insert(
        "instructions".to_string(),
        Value::String(MINIMAL_CODEX_COMPAT_INSTRUCTIONS.to_string()),
    );
    true
}

fn ensure_client_metadata_installation_id(
    path: &str,
    obj: &mut Map<String, Value>,
    installation_id: Option<&str>,
) -> bool {
    if !is_standard_responses_path(path) {
        return false;
    }
    let Some(installation_id) = installation_id
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return false;
    };
    let client_metadata = obj
        .entry("client_metadata".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    if !client_metadata.is_object() {
        *client_metadata = Value::Object(Map::new());
    }
    let Some(client_metadata_obj) = client_metadata.as_object_mut() else {
        return false;
    };
    // Native Codex sends its own ID here and repeats it inside
    // `x-codex-turn-metadata`. Replacing only this copy makes the two disagree.
    if client_metadata_obj
        .get(INSTALLATION_ID_KEY)
        .and_then(Value::as_str)
        .is_some_and(|value| !value.trim().is_empty())
    {
        return false;
    }
    client_metadata_obj.insert(
        INSTALLATION_ID_KEY.to_string(),
        Value::String(installation_id.to_string()),
    );
    true
}

fn ensure_input_list(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_responses_path(path) {
        return false;
    }
    let Some(input) = obj.get_mut("input") else {
        return false;
    };
    match input {
        Value::String(text) => {
            *input = serde_json::json!([{
                "type": "message",
                "role": "user",
                "content": [{ "type": "input_text", "text": text }]
            }]);
            true
        }
        Value::Object(_) => {
            *input = Value::Array(vec![input.clone()]);
            true
        }
        _ => false,
    }
}

fn extract_instruction_text_from_content(content: &Value) -> Option<String> {
    match content {
        Value::String(text) => (!text.trim().is_empty()).then(|| text.to_string()),
        Value::Array(parts) => {
            // The caller removes the whole message. Never discard a non-text
            // part, annotation or malformed item while extracting instructions.
            let texts = parts
                .iter()
                .map(|part| {
                    let obj = part.as_object()?;
                    let kind = obj.get("type").and_then(Value::as_str)?;
                    if obj.len() != 2 || !matches!(kind, "input_text" | "output_text" | "text") {
                        return None;
                    }
                    let text = obj.get("text").and_then(Value::as_str)?;
                    (!text.trim().is_empty()).then_some(text)
                })
                .collect::<Option<Vec<_>>>()?;
            (!texts.is_empty()).then(|| texts.join("\n\n"))
        }
        _ => None,
    }
}

fn extract_instruction_text_from_message_item(item: &Value) -> Option<String> {
    let obj = item.as_object()?;
    if obj.get("type").is_some_and(|kind| kind != "message")
        || obj
            .keys()
            .any(|key| !matches!(key.as_str(), "type" | "role" | "content"))
    {
        return None;
    }
    let role = obj.get("role").and_then(Value::as_str)?;
    if !role.eq_ignore_ascii_case("developer") && !role.eq_ignore_ascii_case("system") {
        return None;
    }
    extract_instruction_text_from_content(obj.get("content")?)
}

fn promote_leading_instruction_messages_to_instructions(
    path: &str,
    obj: &mut Map<String, Value>,
) -> bool {
    if !is_standard_responses_path(path) {
        return false;
    }
    if obj
        .get("instructions")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .is_some()
    {
        return false;
    }
    let (instructions, consumed, single_object) = match obj.get("input") {
        Some(Value::Array(items)) => {
            let mut parts = Vec::new();
            let mut consumed = 0usize;
            for item in items {
                let Some(text) = extract_instruction_text_from_message_item(item) else {
                    break;
                };
                parts.push(text);
                consumed += 1;
            }
            if parts.is_empty() {
                return false;
            }
            (parts.join("\n\n"), consumed, false)
        }
        Some(Value::Object(_)) => {
            let Some(text) = obj
                .get("input")
                .and_then(extract_instruction_text_from_message_item)
            else {
                return false;
            };
            (text, 1usize, true)
        }
        _ => return false,
    };
    if single_object {
        obj.insert("input".to_string(), Value::Array(Vec::new()));
    } else if let Some(input_array) = obj.get_mut("input").and_then(Value::as_array_mut) {
        input_array.drain(0..consumed);
    } else {
        return false;
    }
    obj.insert("instructions".to_string(), Value::String(instructions));
    true
}

fn normalize_system_message_roles(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_responses_path(path) {
        return false;
    }
    let normalize_message = |item: &mut Value| {
        let Some(message) = item.as_object_mut() else {
            return false;
        };
        if message
            .get("type")
            .is_some_and(|kind| kind.as_str() != Some("message"))
        {
            return false;
        }
        let Some(Value::String(role)) = message.get_mut("role") else {
            return false;
        };
        if !role.eq_ignore_ascii_case("system") {
            return false;
        }
        *role = "developer".to_string();
        true
    };
    match obj.get_mut("input") {
        Some(Value::Array(items)) => {
            let mut changed = false;
            for item in items {
                changed |= normalize_message(item);
            }
            changed
        }
        Some(item @ Value::Object(_)) => normalize_message(item),
        _ => false,
    }
}

fn ensure_stream_true(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_standard_responses_path(path) {
        return false;
    }
    let stream = obj
        .entry("stream".to_string())
        .or_insert(Value::Bool(false));
    if stream.as_bool() == Some(true) {
        return false;
    }
    *stream = Value::Bool(true);
    true
}

fn take_stream_passthrough_flag(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_responses_path(path) {
        return false;
    }
    obj.remove("stream_passthrough")
        .and_then(|value| value.as_bool())
        .unwrap_or(false)
}

fn ensure_store_false(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_standard_responses_path(path) {
        return false;
    }
    let store = obj.entry("store".to_string()).or_insert(Value::Bool(false));
    if store.as_bool() == Some(false) {
        return false;
    }
    *store = Value::Bool(false);
    true
}

fn ensure_prompt_cache_key(
    path: &str,
    obj: &mut Map<String, Value>,
    prompt_cache_key: Option<&str>,
    force_override: bool,
) -> bool {
    if !is_responses_path(path) {
        return false;
    }
    let Some(prompt_cache_key) = prompt_cache_key.map(str::trim).filter(|v| !v.is_empty()) else {
        return false;
    };
    let existing = obj
        .get("prompt_cache_key")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty());
    if existing == Some(prompt_cache_key) {
        return false;
    }
    if existing.is_some() && !force_override {
        return false;
    }
    obj.insert(
        "prompt_cache_key".to_string(),
        Value::String(prompt_cache_key.to_string()),
    );
    true
}

fn normalize_compact_instructions(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_compact_path(path) {
        return false;
    }
    let Some(instructions) = obj.get("instructions") else {
        return false;
    };
    let should_remove = match instructions {
        Value::String(text) => text.is_empty(),
        Value::Null => true,
        _ => true,
    };
    if !should_remove {
        return false;
    }
    obj.remove("instructions");
    true
}

fn ensure_tool_choice_auto(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_standard_responses_path(path) {
        return false;
    }
    match obj.get("tool_choice") {
        Some(Value::Object(_)) => return false,
        Some(Value::String(existing)) if existing.eq_ignore_ascii_case("auto") => return false,
        Some(Value::String(existing)) if !existing.trim().is_empty() => return false,
        Some(_) => {}
        None => {}
    }
    obj.insert("tool_choice".to_string(), Value::String("auto".to_string()));
    true
}

fn ensure_tools_list(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_responses_path(path) {
        return false;
    }
    match obj.get("tools") {
        Some(Value::Array(_)) => false,
        _ => {
            obj.insert("tools".to_string(), Value::Array(Vec::new()));
            true
        }
    }
}

// Historical hosted search calls need a matching tool declaration even when
// Codex sends no tools during context compaction. If there were no tools,
// preserve that intent by disabling new tool calls.
fn ensure_historical_web_search_tool(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_standard_responses_path(path) {
        return false;
    }
    let has_search_history = obj
        .get("input")
        .and_then(Value::as_array)
        .is_some_and(|input| {
            input
                .iter()
                .any(|item| item.get("type").and_then(Value::as_str) == Some("web_search_call"))
        });
    if !has_search_history {
        return false;
    }
    let Some(tools) = obj.get_mut("tools").and_then(Value::as_array_mut) else {
        return false;
    };
    if tools.iter().any(|tool| {
        tool.get("type")
            .and_then(Value::as_str)
            .is_some_and(|kind| kind.starts_with("web_search"))
    }) {
        return false;
    }
    let had_no_tools = tools.is_empty();
    tools.push(serde_json::json!({
        "type": "web_search",
        "external_web_access": false
    }));
    if had_no_tools {
        obj.insert("tool_choice".to_string(), Value::String("none".to_string()));
    }
    true
}

fn ensure_parallel_tool_calls_bool(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_responses_path(path) {
        return false;
    }
    match obj.get("parallel_tool_calls") {
        Some(Value::Bool(_)) => false,
        _ => {
            obj.insert("parallel_tool_calls".to_string(), Value::Bool(false));
            true
        }
    }
}

fn ensure_include_list(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_standard_responses_path(path) {
        return false;
    }
    match obj.get("include") {
        Some(Value::Array(_)) => false,
        _ => {
            obj.insert("include".to_string(), Value::Array(Vec::new()));
            true
        }
    }
}

fn ensure_reasoning_include(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_standard_responses_path(path) || !obj.contains_key("reasoning") {
        return false;
    }
    let include = obj
        .entry("include".to_string())
        .or_insert_with(|| Value::Array(Vec::new()));
    if !include.is_array() {
        *include = Value::Array(Vec::new());
    }
    let Some(include_array) = include.as_array_mut() else {
        return false;
    };
    if include_array.iter().any(|value| {
        value
            .as_str()
            .is_some_and(|item| item == "reasoning.encrypted_content")
    }) {
        return false;
    }
    include_array.push(Value::String("reasoning.encrypted_content".to_string()));
    true
}

fn normalize_service_tier(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !(is_standard_responses_path(path) || is_compact_path(path)) {
        return false;
    }
    let Some(service_tier) = obj.get_mut("service_tier") else {
        return false;
    };
    let Some(raw_value) = service_tier.as_str() else {
        return false;
    };
    if raw_value.eq_ignore_ascii_case("fast") || raw_value.eq_ignore_ascii_case("priority") {
        *service_tier = Value::String("priority".to_string());
    } else if raw_value.eq_ignore_ascii_case("flex") {
        *service_tier = Value::String("flex".to_string());
    } else if raw_value.eq_ignore_ascii_case("ultrafast") {
        *service_tier = Value::String("ultrafast".to_string());
    } else {
        obj.remove("service_tier");
    }
    true
}

fn normalize_codex_backend_service_tier(path: &str, obj: &mut Map<String, Value>) -> bool {
    normalize_service_tier(path, obj)
}

pub(crate) fn normalize_dynamic_tools_to_tools(path: &str, obj: &mut Map<String, Value>) -> bool {
    if !is_responses_path(path) {
        return false;
    }
    let dynamic_tools = obj
        .remove("dynamic_tools")
        .or_else(|| obj.remove("dynamicTools"));
    let Some(dynamic_tools) = dynamic_tools else {
        return false;
    };
    let dynamic_tools = dynamic_tools.as_array().cloned().unwrap_or_default();
    let tools = obj
        .entry("tools".to_string())
        .or_insert_with(|| Value::Array(Vec::new()));
    if !tools.is_array() {
        *tools = Value::Array(Vec::new());
    }
    let Some(tools_array) = tools.as_array_mut() else {
        return true;
    };
    for dynamic_tool in dynamic_tools {
        let Some(tool_obj) = dynamic_tool.as_object() else {
            continue;
        };
        let Some(name) = tool_obj
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let mut mapped = Map::new();
        mapped.insert("type".to_string(), Value::String("function".to_string()));
        mapped.insert("name".to_string(), Value::String(name.to_string()));
        mapped.insert(
            "description".to_string(),
            tool_obj
                .get("description")
                .cloned()
                .unwrap_or_else(|| Value::String(String::new())),
        );
        mapped.insert(
            "parameters".to_string(),
            tool_obj
                .get("input_schema")
                .or_else(|| tool_obj.get("inputSchema"))
                .or_else(|| tool_obj.get("parameters"))
                .cloned()
                .unwrap_or_else(|| serde_json::json!({ "type": "object", "properties": {} })),
        );
        if let Some(strict) = tool_obj.get("strict") {
            mapped.insert("strict".to_string(), strict.clone());
        }
        tools_array.push(Value::Object(mapped));
    }
    true
}

pub(crate) fn apply_reasoning_override(
    path: &str,
    obj: &mut Map<String, Value>,
    reasoning_effort: Option<&str>,
) -> bool {
    if !is_responses_path(path) {
        return false;
    }
    let Some(level) = reasoning_effort else {
        return false;
    };
    let reasoning = obj
        .entry("reasoning".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    if !reasoning.is_object() {
        *reasoning = Value::Object(Map::new());
    }
    let Some(reasoning_obj) = reasoning.as_object_mut() else {
        return false;
    };
    reasoning_obj.insert("effort".to_string(), Value::String(level.to_string()));
    true
}

fn retain_allowed_fields(path: &str, obj: &mut Map<String, Value>, allow: &[&str]) -> Vec<String> {
    if !is_responses_path(path) {
        return Vec::new();
    }
    let allow = allow
        .iter()
        .copied()
        .collect::<std::collections::BTreeSet<_>>();
    let keys = obj.keys().cloned().collect::<Vec<_>>();
    let mut dropped = Vec::new();
    for key in keys {
        if !allow.contains(key.as_str()) {
            obj.remove(&key);
            dropped.push(key);
        }
    }
    dropped
}

pub(crate) fn retain_official_fields(path: &str, obj: &mut Map<String, Value>) -> Vec<String> {
    if is_compact_path(path) {
        return retain_allowed_fields(
            path,
            obj,
            &[
                "input",
                "instructions",
                "metadata",
                "model",
                "parallel_tool_calls",
                "prompt_cache_key",
                "reasoning",
                "service_tier",
                "text",
                "tools",
            ],
        );
    }
    retain_allowed_fields(
        path,
        obj,
        &[
            "include",
            "input",
            "instructions",
            "max_output_tokens",
            "metadata",
            "model",
            "parallel_tool_calls",
            "previous_response_id",
            "reasoning",
            "service_tier",
            "store",
            "stream",
            "temperature",
            "text",
            "tool_choice",
            "tools",
            "top_p",
            "truncation",
            "user",
        ],
    )
}

pub(crate) fn retain_codex_fields(path: &str, obj: &mut Map<String, Value>) -> Vec<String> {
    if is_compact_path(path) {
        return retain_allowed_fields(
            path,
            obj,
            &[
                "model",
                "instructions",
                "input",
                "tools",
                "parallel_tool_calls",
                "prompt_cache_key",
                "reasoning",
                "service_tier",
                "text",
            ],
        );
    }
    // Codex accepts only an explicit cache lifetime on standard Responses.
    // Leave invalid options out just like other unsupported request fields.
    let mut dropped = retain_allowed_fields(
        path,
        obj,
        &[
            "model",
            "instructions",
            "input",
            "tools",
            "tool_choice",
            "parallel_tool_calls",
            "reasoning",
            "service_tier",
            "store",
            "stream",
            "stream_options",
            "include",
            "prompt_cache_key",
            "prompt_cache_options",
            "client_metadata",
            "access_programs",
            "text",
        ],
    );
    if is_standard_responses_path(path)
        && obj.get("prompt_cache_options").is_some_and(|options| {
            !options.as_object().is_some_and(|options| {
                options.len() == 1
                    && matches!(
                        options.get("ttl").and_then(Value::as_str),
                        Some("30m" | "12h")
                    )
            })
        })
    {
        obj.remove("prompt_cache_options");
        dropped.push("prompt_cache_options".to_string());
    }
    dropped
}

pub(crate) fn apply_codex_http_request_rules(
    path: &str,
    obj: &mut Map<String, Value>,
    use_codex_compat_rewrite: bool,
    prompt_cache_key: Option<&str>,
    force_prompt_cache_key: bool,
    installation_id: Option<&str>,
) -> CodexResponsesRewriteResult {
    let mut result = CodexResponsesRewriteResult::default();

    if normalize_codex_backend_service_tier(path, obj) {
        result.changed = true;
    }
    if promote_leading_instruction_messages_to_instructions(path, obj) {
        result.changed = true;
    }
    // Codex rejects system roles anywhere in the remaining history, including native requests.
    if normalize_system_message_roles(path, obj) {
        result.changed = true;
    }
    if ensure_non_empty_instructions(path, obj) {
        result.changed = true;
    }
    if normalize_compact_instructions(path, obj) {
        result.changed = true;
    }
    if ensure_client_metadata_installation_id(path, obj, installation_id) {
        result.changed = true;
    }
    if use_codex_compat_rewrite {
        if normalize_dynamic_tools_to_tools(path, obj) {
            result.changed = true;
        }
        if ensure_input_list(path, obj) {
            result.changed = true;
        }
        if ensure_tools_list(path, obj) {
            result.changed = true;
        }
        if ensure_parallel_tool_calls_bool(path, obj) {
            result.changed = true;
        }
    }
    // Native Codex skips compatibility defaults, but still needs a matching
    // hosted-tool declaration when replaying search history during compaction.
    if ensure_historical_web_search_tool(path, obj) {
        result.changed = true;
    }
    if !is_compact_path(path) {
        let had_stream_passthrough = obj.contains_key("stream_passthrough");
        if use_codex_compat_rewrite {
            let stream_passthrough = take_stream_passthrough_flag(path, obj);
            if had_stream_passthrough {
                result.changed = true;
            }
            if !stream_passthrough && ensure_stream_true(path, obj) {
                result.changed = true;
            }
            if ensure_store_false(path, obj) {
                result.changed = true;
            }
            if ensure_tool_choice_auto(path, obj) {
                result.changed = true;
            }
            if ensure_include_list(path, obj) {
                result.changed = true;
            }
            if ensure_reasoning_include(path, obj) {
                result.changed = true;
            }
        } else if had_stream_passthrough {
            obj.remove("stream_passthrough");
            result.changed = true;
        }
        if (force_prompt_cache_key || use_codex_compat_rewrite)
            && ensure_prompt_cache_key(path, obj, prompt_cache_key, force_prompt_cache_key)
        {
            result.changed = true;
        }
    } else if (force_prompt_cache_key || use_codex_compat_rewrite)
        && ensure_prompt_cache_key(path, obj, prompt_cache_key, force_prompt_cache_key)
    {
        result.changed = true;
    }
    let dropped = retain_codex_fields(path, obj);
    if !dropped.is_empty() {
        result.changed = true;
        result.dropped_keys = dropped;
    }

    result
}

#[cfg(test)]
pub(crate) fn normalize_official_responses_http_body(path: &str, body: Vec<u8>) -> Vec<u8> {
    if !is_official_responses_normalize_path(path) {
        return body;
    }

    let Ok(value) = serde_json::from_slice::<Value>(&body) else {
        return body;
    };
    normalize_official_responses_http_body_with_value(path, body, value).0
}

pub(crate) fn normalize_official_responses_http_body_with_value(
    path: &str,
    body: Vec<u8>,
    value: Value,
) -> (Vec<u8>, Option<Value>) {
    if !is_official_responses_normalize_path(path) {
        return (body, Some(value));
    }

    let Ok(request) = serde_json::from_value::<OfficialResponsesHttpRequest>(value.clone()) else {
        return (body, Some(value));
    };
    let Ok(normalized_value) = serde_json::to_value(&request) else {
        return (body, Some(value));
    };
    let Ok(normalized_body) = serde_json::to_vec(&normalized_value) else {
        return (body, Some(value));
    };
    (normalized_body, Some(normalized_value))
}

#[cfg(test)]
#[path = "official_responses_http_tests.rs"]
mod tests;
