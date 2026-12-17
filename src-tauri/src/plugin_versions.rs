//! Read-only inspection. An entry in Claude's installation ledger is not proof
//! that the files survived a migration or that a running session loaded them.
use crate::sync;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::path::Path;

#[derive(Default)]
pub(crate) struct Install {
    pub version: Option<String>,
    pub issue: Option<String>,
}

pub(crate) fn inspect(config: &Path, installs: &Value) -> Option<Install> {
    let list = installs.as_array()?;
    let item = list
        .iter()
        .find(|i| i["scope"] == "user")
        .or_else(|| list.first())?;
    let version = item["version"].as_str().map(str::to_owned);
    let issue = match item["installPath"].as_str().map(Path::new) {
        None => Some("缺少安装路径"),
        Some(path)
            if !path.starts_with(config)
                || path
                    .components()
                    .any(|c| matches!(c, std::path::Component::ParentDir)) =>
        {
            Some("安装路径不属于当前环境")
        }
        Some(path) => match path.try_exists() {
            Ok(false) => Some("安装路径已失效"),
            Err(_) => Some("无法读取安装路径"),
            Ok(true) if !path.is_dir() => Some("安装路径异常"),
            _ => None,
        },
    };
    Some(Install {
        version,
        issue: issue.map(str::to_owned),
    })
}

// Only accept GitHub repositories, never arbitrary URLs or user-provided headers.
fn repository(source: &Value) -> Option<String> {
    let repo = match source["source"].as_str()? {
        "github" => source["repo"].as_str()?,
        "git" => source["url"]
            .as_str()?
            .strip_prefix("https://github.com/")?,
        _ => return None,
    }
    .trim_end_matches('/')
    .trim_end_matches(".git");
    let (owner, name) = repo.split_once('/')?;
    let valid = |s: &str| {
        !s.is_empty()
            && !matches!(s, "." | "..")
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    };
    let reference = source["ref"].as_str().unwrap_or("HEAD");
    if !valid(owner)
        || !valid(name)
        || !valid(reference)
        || source.get("path").is_some_and(|v| !v.is_null())
    {
        return None;
    }
    Some(format!("https://raw.githubusercontent.com/{owner}/{name}/{reference}/.claude-plugin/marketplace.json"))
}

fn read_market(client: &reqwest::blocking::Client, url: &str) -> Result<Value, String> {
    let response = client
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| "无法连接 GitHub 市场")?;
    let mut bytes = vec![];
    response
        .take(2_097_153)
        .read_to_end(&mut bytes)
        .map_err(|_| "读取市场失败")?;
    if bytes.len() > 2_097_152 {
        return Err("市场文件过大".into());
    }
    serde_json::from_slice(&bytes).map_err(|_| "市场格式无法识别".into())
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Check {
    env: String,
    plugin: String,
    current: Option<String>,
    latest: Option<String>,
    status: String,
}

fn compare(doc: &Value, plugin: &str, current: Option<&str>) -> Result<(String, String), String> {
    let version = doc["plugins"]
        .as_array()
        .and_then(|items| items.iter().find(|v| v["name"] == plugin))
        .and_then(|p| p["version"].as_str())
        .ok_or("市场未提供版本")?;
    let parse =
        |v: &str| semver::Version::parse(v.trim_start_matches('v')).map_err(|_| "版本不可比较");
    let next = parse(version)?;
    let installed = parse(current.ok_or("安装版本未知")?)?;
    let status = match installed.cmp_precedence(&next) {
        std::cmp::Ordering::Less => "可更新",
        std::cmp::Ordering::Equal => "已是最新",
        std::cmp::Ordering::Greater => "高于市场版本",
    };
    Ok((next.to_string(), status.into()))
}

#[tauri::command]
pub(crate) async fn check_plugin_versions(plugin: String) -> Result<Vec<Check>, String> {
    crate::background(move || {
        let (name, market) = plugin.rsplit_once('@').ok_or("插件缺少市场信息")?;
        let client = reqwest::blocking::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(8))
            .build()
            .map_err(|_| "无法初始化版本检测")?;
        let mut cache = HashMap::new();
        let mut result = vec![];
        for env in crate::configured_profile_names() {
            let dir = sync::instance_dir(&env);
            let installed = crate::shared_config::installed_plugins(&dir)?;
            let Some(record) = installed.get(&plugin) else {
                continue;
            };
            let check = (|| -> Result<_, String> {
                let path = dir.join("plugins/known_marketplaces.json");
                let sources: BTreeMap<String, Value> = std::fs::read(&path)
                    .ok()
                    .and_then(|b| serde_json::from_slice(&b).ok())
                    .ok_or("无法读取本地市场来源")?;
                let url = sources
                    .get(market)
                    .and_then(|v| repository(&v["source"]))
                    .ok_or("暂不支持此来源")?;
                let doc = cache
                    .entry(url.clone())
                    .or_insert_with(|| read_market(&client, &url))
                    .as_ref()
                    .map_err(Clone::clone)?;
                if doc["name"] != market {
                    return Err("市场名称不一致".into());
                }
                compare(doc, name, record.version.as_deref())
            })();
            let (latest, status) = match check {
                Ok((v, s)) => (Some(v), s),
                Err(e) => (None, e),
            };
            result.push(Check {
                env,
                plugin: plugin.clone(),
                current: record.version.clone(),
                latest,
                status,
            });
        }
        Ok(result)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn github_sources_are_fixed_and_versions_never_downgrade() {
        let git = json!({"source":"git","url":"https://github.com/org/repo.git"});
        assert_eq!(
            repository(&git),
            repository(&json!({"source":"github","repo":"org/repo"}))
        );
        assert!(repository(&git).unwrap().contains("/org/repo/HEAD/"));
        for repo in ["../bad", "user:pass@host/repo", "a/b/c", "a/b?token=x"] {
            assert!(repository(&json!({"source":"github","repo":repo})).is_none());
        }
        let doc = json!({"plugins":[{"name":"ecc","version":"2.2.3"}]});
        for (v, status) in [
            ("2.2.2", "可更新"),
            ("2.2.3", "已是最新"),
            ("2.3.0", "高于市场版本"),
        ] {
            assert_eq!(compare(&doc, "ecc", Some(v)).unwrap().1, status);
        }
        assert!(compare(&doc, "other", Some("1.0.0")).is_err());
    }
    #[test]
    fn user_record_precedes_project_and_stale_roots_are_flagged() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let list = json!([{"scope":"project","version":"1"},{"scope":"user","version":"2","installPath":dir.join("gone")}]);
        let state = inspect(dir, &list).unwrap();
        assert_eq!(state.version.as_deref(), Some("2"));
        assert_eq!(state.issue.as_deref(), Some("安装路径已失效"));
        assert!(inspect(dir, &json!([])).is_none());
        assert!(inspect(dir, &json!([{"installPath":dir}]))
            .unwrap()
            .issue
            .is_none());
        for foreign in [
            r"C:\Users\other\.claude\plugins",
            "/Users/other/.claude/plugins",
        ] {
            assert!(inspect(dir, &json!([{"installPath":foreign}]))
                .unwrap()
                .issue
                .is_some());
        }
    }
}
