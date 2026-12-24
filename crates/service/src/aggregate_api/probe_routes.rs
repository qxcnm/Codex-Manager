use crate::account::remote_storage::AccountStorage;
use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub(super) struct ProbeRoutes {
    pub(super) model_slugs: Vec<String>,
    candidates: Vec<(Reverse<i64>, i64, String)>,
}

impl ProbeRoutes {
    pub(super) fn probe_models(&mut self) -> Vec<String> {
        // Keep the original automatic choice first, including tie breakers.
        self.candidates.sort_unstable();
        let mut seen = HashSet::new();
        self.candidates
            .iter()
            .filter_map(|(_, _, model)| seen.insert(model).then(|| model.clone()))
            .collect()
    }

    pub(super) fn select(self, requested: Option<String>) -> Result<String, String> {
        if let Some(model) = requested {
            if self.candidates.iter().any(|(_, _, name)| name == &model) {
                return Ok(model);
            }
            return Err("selected aggregate api model route is unavailable".to_owned());
        }
        self.candidates
            .into_iter()
            .min()
            .map(|(_, _, model)| model)
            .ok_or_else(|| "aggregate api has no enabled model catalog V2 route".to_owned())
    }
}

// A catalog slug can map to several upstream models, or share one with another
// slug. Use the same enabled routes for the picker and request-time validation.
pub(super) fn routes_by_api(
    storage: &AccountStorage<'_>,
    api_id: Option<&str>,
) -> Result<HashMap<String, ProbeRoutes>, String> {
    let mut result = HashMap::<String, ProbeRoutes>::new();
    for model in storage
        .list_managed_models_v2(true)
        .map_err(|err| format!("load model catalog V2 routes failed: {err}"))?
    {
        for route in model.routes.into_iter().filter(|route| {
            route.enabled
                && route.source_kind == "aggregate_api"
                && api_id.is_none_or(|id| route.source_id == id)
                && !route.upstream_model.trim().is_empty()
        }) {
            let routes = result.entry(route.source_id).or_default();
            if routes.model_slugs.last() != Some(&model.slug) {
                routes.model_slugs.push(model.slug.clone());
            }
            routes.candidates.push((
                Reverse(route.priority),
                model.sort_order,
                route.upstream_model,
            ));
        }
    }
    Ok(result)
}
