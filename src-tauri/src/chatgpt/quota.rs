use super::*;
use serde_json::{json, Value};

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    remaining: f64,
    minutes: Option<u64>,
    resets_at: Option<u64>,
}

fn windows(result: &Value, at: u64) -> Result<Vec<Window>, String> {
    let limits = result["rateLimitsByLimitId"]
        .get("codex")
        .or_else(|| {
            result
                .get("rateLimits")
                .filter(|v| v["limitId"].as_str().is_none_or(|s| s == "codex"))
        })
        .ok_or("此账号没有返回 Codex 额度")?;
    let rows: Vec<_> = ["primary", "secondary"]
        .iter()
        .filter_map(|key| {
            let item = &limits[*key];
            let used = item["usedPercent"].as_f64()?;
            let reset = item["resetsAt"].as_u64();
            if !(0.0..=100.0).contains(&used) || reset.is_some_and(|s| s <= at || s > 253402300799)
            {
                return None;
            }
            Some(Window {
                remaining: 100.0 - used,
                minutes: item["windowDurationMins"].as_u64().filter(|v| *v > 0),
                resets_at: reset,
            })
        })
        .collect();
    if rows.is_empty() {
        Err("客户端没有返回有效额度，请稍后重试".into())
    } else {
        Ok(rows)
    }
}

// Explicit user action only. No API-key fallback or conversation requests.
#[tauri::command]
pub async fn chatgpt_quota(id: String) -> Result<Vec<Window>, String> {
    blocking(move || {
        let root = storage::root()?;
        let r = storage::registry(&root)?;
        selected(&r, &id)?;
        let dir = storage::profile_dir(&root, &id)?;
        if api_config::summary(&dir)?.is_some_and(|api| api.active) {
            return Err("API 模式请在服务商处查看额度".into());
        }
        let account::Account::Chatgpt { email, .. } = account::read(&dir) else {
            return Err("请先登录 ChatGPT 账号".into());
        };
        let app = discovery::discover(r.installation.as_deref())?;
        if !app.compatible {
            return Err(app.detail);
        }
        let mut client = rpc::Client::start(app.cli.as_deref().ok_or("客户端缺少会话服务")?, &dir)?;
        let identity = client
            .call("account/read", json!({"refreshToken":false}))
            .map_err(|_| "无法确认实例账号，请刷新后重试")?;
        if identity["account"]["type"] != "chatgpt" || identity["account"]["email"] != email {
            return Err("实例登录状态已变化，请刷新账号后重试".into());
        }
        let result = client
            .call("account/rateLimits/read", json!({}))
            .map_err(|_| "官方客户端未能读取额度，请检查登录、网络与客户端版本")?;
        windows(&result, now())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_only_valid_codex_windows_without_guessing_quotas() {
        let sample = json!({"rateLimitsByLimitId":{"codex":{"primary":{"usedPercent":25,"resetsAt":200,"windowDurationMins":300},"secondary":{"usedPercent":98.5}}},"rateLimits":{"primary":{"usedPercent":0}}});
        let result = windows(&sample, 100).unwrap();
        assert_eq!(result[0].remaining, 75.);
        assert_eq!(result[0].minutes, Some(300));
        assert_eq!(result[1].remaining, 1.5);
        assert_eq!(windows(&sample, 201).unwrap().len(), 1);
        assert!(windows(&json!({"rateLimits":{"primary":{"usedPercent":-1}}}), 0).is_err());
        assert!(windows(
            &json!({"rateLimits":{"limitId":"other","primary":{"usedPercent":1}}}),
            0
        )
        .is_err());
        assert_eq!(
            windows(&json!({"rateLimits":{"primary":{"usedPercent":100}}}), 0).unwrap()[0]
                .remaining,
            0.
        );
    }
}
