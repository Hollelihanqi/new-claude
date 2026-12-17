//! Portable Claude environment definitions. No authorization, executable
//! extensions, shell scripts or histories are imported from a backup.
use super::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::io::{Read, Write};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Backup {
    #[serde(default)]
    pathmux_format: Option<u32>,
    profiles: Vec<Profile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Preview {
    revision: String,
    additions: Vec<Profile>,
    skipped: Vec<String>,
}

fn clean(mut p: Profile) -> Result<Profile, String> {
    if !valid_name(&p.name) {
        return Err("备份含无效或保留的环境名，已停止".into());
    }
    p.token_enc = None;
    p.has_token = false;
    match p.type_.as_str() {
        "router" => {
            p.base_url = normalize_base_url(&p.base_url);
            let parsed = url::Url::parse(&p.base_url).map_err(|_| "网关地址格式不正确")?;
            if !valid_base_url(&p.base_url)
                || parsed.host().is_none()
                || !parsed.username().is_empty()
                || parsed.password().is_some()
                || parsed.query().is_some()
                || parsed.fragment().is_some()
            {
                return Err(format!(
                    "环境 {} 的网关地址不支持备份恢复，请检查协议、用户信息或查询参数",
                    p.name
                ));
            }
            if [&p.opus_model, &p.sonnet_model, &p.haiku_model]
                .iter()
                .any(|v| v.len() > 512 || v.chars().any(char::is_control))
            {
                return Err("备份中含无效的模型 ID".into());
            }
        }
        "account" => {
            p.base_url.clear();
            p.opus_model.clear();
            p.sonnet_model.clear();
            p.haiku_model.clear();
        }
        _ => return Err("无法识别的环境类型".into()),
    }
    Ok(p)
}

fn encode(profiles: Vec<Profile>) -> Result<Vec<u8>, String> {
    let profiles = profiles.into_iter().map(clean).collect::<Result<_, _>>()?;
    serde_json::to_vec_pretty(&Backup {
        pathmux_format: Some(1),
        profiles,
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn backup_config() -> Result<String, String> {
    let _guard = sync::acquire_config_lock().ok_or("正在同步配置，请稍后重试")?;
    let profiles = parse_profiles(&cfg_path()).ok_or("当前没有可导出的有效环境配置")?;
    if profiles.is_empty() {
        return Err("没有可导出的环境".into());
    }
    let bytes = encode(profiles)?;
    let target = export_directory().join(format!(
        "claude-environment-config-{}.json",
        uuid::Uuid::new_v4()
    ));
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&target)
        .map_err(|e| format!("无法创建备份：{e}"))?;
    if let Err(e) = file.write_all(&bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&target);
        return Err(format!("导出失败：{e}"));
    }
    Ok(target.display().to_string())
}

fn plan(bytes: &[u8], list: &[Profile], split: &Path) -> Result<Preview, String> {
    let backup: Backup =
        serde_json::from_slice(bytes).map_err(|_| "不是有效的 Claude 环境配置备份")?;
    if !matches!(backup.pathmux_format, None | Some(1))
        || backup.profiles.is_empty()
        || backup.profiles.len() > 500
    {
        return Err("备份为空、版本不支持或环境数量超过限制".into());
    }
    let mut additions = vec![];
    let mut skipped = vec![];
    let mut names = BTreeSet::new();
    for item in backup.profiles {
        let profile = clean(item)?;
        if !names.insert(profile.name.to_ascii_lowercase()) {
            return Err("备份中有重名环境".into());
        }
        if list
            .iter()
            .any(|old| old.name.eq_ignore_ascii_case(&profile.name))
            || match fs::symlink_metadata(split.join(&profile.name)) {
                Ok(_) => true,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
                Err(e) => return Err(format!("无法检查目标目录：{e}")),
            }
        {
            skipped.push(profile.name);
        } else {
            additions.push(profile);
        }
    }
    let mut digest = Sha256::new();
    digest.update(bytes);
    digest.update(serde_json::to_vec(&skipped).map_err(|e| e.to_string())?);
    Ok(Preview {
        revision: hex::encode(digest.finalize()),
        additions,
        skipped,
    })
}

#[tauri::command]
pub(crate) async fn restore_config(
    path: String,
    revision: Option<String>,
) -> Result<Preview, String> {
    crate::background(move || {
        let path = PathBuf::from(path);
        if !path.is_absolute() || !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
            return Err("请选择本地 JSON 备份文件".into());
        }
        let mut bytes = vec![];
        fs::File::open(&path)
            .map_err(|e| e.to_string())?
            .take(4_194_305)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > 4_194_304 {
            return Err("备份文件超过 4 MiB".into());
        }
        let _guard = sync::acquire_config_lock().ok_or("正在同步配置，请稍后重试")?;
        let mut list = if cfg_path().try_exists().map_err(|e| e.to_string())? {
            parse_profiles(&cfg_path()).ok_or("现有配置无法读取，请先修复")?
        } else if cfg_backup_path().try_exists().map_err(|e| e.to_string())? {
            parse_profiles(&cfg_backup_path()).ok_or("本地备份损坏，请先修复")?
        } else {
            vec![]
        };
        let preview = plan(&bytes, &list, &home().join(".claude-split"))?;
        if let Some(revision) = revision {
            if preview.revision != revision || preview.additions.is_empty() {
                return Err("备份或目标已变化，请重新预览".into());
            }
            list.extend(preview.additions.iter().cloned());
            shared_config::with_file_rollback(
                &[cfg_path(), cfg_backup_path(), ps_path(), sh_path()],
                || {
                    save(&list).map_err(|e| e.to_string())?;
                    refresh_existing_integration_scripts(&list)
                },
            )?;
        }
        Ok(preview)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn router(name: &str) -> Profile {
        Profile {
            name: name.into(),
            type_: "router".into(),
            base_url: "https://example.test/v1".into(),
            opus_model: "custom".into(),
            has_token: true,
            token_enc: Some("private-ciphertext".into()),
            ..Default::default()
        }
    }
    #[test]
    fn portable_round_trip_never_imports_or_exports_credentials() {
        let tmp = tempfile::tempdir().unwrap();
        let profiles = vec![router("office"), router("test")];
        let portable = encode(profiles.clone()).unwrap();
        assert!(!String::from_utf8_lossy(&portable).contains("private-ciphertext"));
        let legacy = serde_json::to_vec(&serde_json::json!({"profiles":profiles})).unwrap();
        for bytes in [portable, legacy] {
            let preview = plan(&bytes, &[router("OFFICE")], tmp.path()).unwrap();
            assert_eq!(preview.skipped, ["office"]);
            let p = &preview.additions[0];
            assert_eq!(p.opus_model, "custom");
            assert!(!p.has_token && p.token_enc.is_none());
            assert!(decrypt_token(p).is_err());
            let script = generate_sh_for_executable(std::slice::from_ref(p), "/mock/pathmux");
            assert!(!script.contains("security find-generic-password"));
            assert_ne!(
                preview.revision,
                plan(&bytes, &[], tmp.path()).unwrap().revision
            );
        }
    }
    #[test]
    fn invalid_names_duplicate_names_and_residual_directories_are_protected() {
        let tmp = tempfile::tempdir().unwrap();
        for name in ["../x", r"..\x", "CON", "mcp"] {
            assert!(encode(vec![router(name)]).is_err());
        }
        let bytes = encode(vec![router("a"), router("A")]).unwrap();
        assert!(plan(&bytes, &[], tmp.path()).is_err());
        let bytes = encode(vec![router("a")]).unwrap();
        fs::create_dir(tmp.path().join("a")).unwrap();
        assert!(plan(&bytes, &[], tmp.path()).unwrap().additions.is_empty());
        let mut profile = router("a");
        profile.base_url = "https://example.test/?key=private".into();
        assert!(encode(vec![profile]).is_err());
    }
}
