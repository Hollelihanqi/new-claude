use super::*;
use std::io;

pub fn root() -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("CC_MANAGER_TEST_CHATGPT_ROOT") {
        let path = PathBuf::from(path);
        if !path.is_absolute() {
            return Err("测试目录必须为绝对路径".into());
        }
        plain(&path)?;
        return Ok(path);
    }
    #[cfg(debug_assertions)]
    if std::env::var_os("CC_MANAGER_TEST_HOME").is_some() {
        return Ok(crate::home().join(".pathmux-test/chatgpt"));
    }
    let base = dirs::data_local_dir().ok_or("无法定位本地应用数据目录")?;
    Ok(base.join("PathMux").join("chatgpt"))
}

pub fn linked(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    false
}

pub fn plain(path: &Path) -> Result<(), String> {
    let mut cursor = Some(path);
    while let Some(p) = cursor {
        match fs::symlink_metadata(p) {
            Ok(m) if linked(&m) => {
                return Err(format!("数据路径包含链接，请使用独立目录：{}", p.display()))
            }
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
        cursor = p.parent();
    }
    Ok(())
}

pub fn private_dir(path: &Path) -> Result<(), String> {
    plain(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(path)
            .map_err(|e| e.to_string())?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    #[cfg(windows)]
    {
        fs::create_dir_all(path).map_err(|e| e.to_string())?;
        // Apply an explicit DACL to the managed root; children inherit it.
        let who = process::output(Command::new("whoami.exe").args(["/user", "/fo", "csv", "/nh"]))?;
        let sid = who
            .trim()
            .split(',')
            .next_back()
            .unwrap_or("")
            .trim_matches('"');
        if !sid.starts_with("S-1-")
            || !sid
                .chars()
                .all(|c| c.is_ascii_digit() || c == '-' || c == 'S')
        {
            return Err("无法确认当前 Windows 用户权限".into());
        }
        process::output(Command::new("icacls.exe").arg(path).args([
            "/inheritance:r",
            "/grant:r",
            &format!("*{sid}:(OI)(CI)F"),
            "*S-1-5-18:(OI)(CI)F",
        ]))?;
    }
    Ok(())
}

pub fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    plain(path)?;
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    crate::sync::write_bytes_atomic(path, &bytes).map_err(|e| e.to_string())
}

pub fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    plain(path)?;
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() > 8 * 1024 * 1024 {
        return Err("实例登记文件过大，拒绝读取".into());
    }
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("实例登记文件无效：{e}"))
}

pub fn registry(root: &Path) -> Result<Registry, String> {
    plain(root)?;
    let p = root.join("registry.json");
    if !p.exists() {
        return Ok(Registry::default());
    }
    let r: Registry = read_json(&p)?;
    if r.version != 1 {
        return Err("实例登记格式不受支持，请更新 PathMux".into());
    }
    let mut ids = std::collections::HashSet::new();
    for profile in &r.profiles {
        validate_id(&profile.id)?;
        if !ids.insert(&profile.id) {
            return Err("实例 ID 重复，已停止操作".into());
        }
    }
    Ok(r)
}

pub fn save(root: &Path, r: &Registry) -> Result<(), String> {
    private_dir(root)?;
    write_json(&root.join("registry.json"), r)
}

pub fn validate_id(id: &str) -> Result<(), String> {
    match uuid::Uuid::parse_str(id) {
        Ok(v) if v.to_string() == id => Ok(()),
        _ => Err("无效的实例 ID".into()),
    }
}

pub fn name(value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 40 || value.chars().any(char::is_control) {
        return Err("名称应为 1–40 个字符，不能包含控制字符".into());
    }
    Ok(value.into())
}

pub fn profile_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    validate_id(id)?;
    let p = root.join("profiles").join(id);
    plain(&p)?;
    let marker: serde_json::Value = read_json(&p.join("profile.json"))?;
    if marker["owner"] != "pathmux-chatgpt" || marker["id"] != id {
        return Err("实例目录归属不符，已停止操作".into());
    }
    for child in ["desktop", "codex", "codex/db", "codex/config.toml", "logs"] {
        plain(&p.join(child))?;
    }
    Ok(p)
}

pub fn config_text(dir: &Path) -> String {
    config_text_for_platform(dir, cfg!(windows))
}

fn config_text_for_platform(dir: &Path, windows: bool) -> String {
    let db = dir.join("codex/db");
    let mut text = format!("# Managed by PathMux: credentials and state stay in this profile.\ncli_auth_credentials_store = \"file\"\nmcp_oauth_credentials_store = \"file\"\nsqlite_home = {}\n", serde_json::to_string(&db.to_string_lossy()).unwrap());
    if windows {
        // The official client checks MXC support and policy; elevated remains
        // the fallback on devices where MXC cannot be used.
        text.push_str("\n[features]\nprefer_mxc = true\n\n[windows]\nsandbox = \"elevated\"\n");
    }
    text
}

fn verified_config(dir: &Path) -> Result<toml_edit::DocumentMut, String> {
    let path = dir.join("codex/config.toml");
    plain(&path)?;
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let doc = text
        .parse::<toml_edit::DocumentMut>()
        .map_err(|_| "实例配置无法解析")?;
    let expected_db = dir.join("codex/db");
    if doc.get("sqlite_home").and_then(|x| x.as_str()) != expected_db.to_str()
        || doc
            .get("cli_auth_credentials_store")
            .and_then(|x| x.as_str())
            != Some("file")
        || doc
            .get("mcp_oauth_credentials_store")
            .and_then(|x| x.as_str())
            != Some("file")
    {
        return Err(
            "实例的数据或凭证目录配置已改变。请恢复实例内的 sqlite_home 和 file 凭证存储后重试。"
                .into(),
        );
    }
    Ok(doc)
}

pub fn verify_config(dir: &Path) -> Result<(), String> {
    verified_config(dir).map(|_| ())
}

/// Upgrade PathMux's legacy default only before a stopped profile starts.
pub fn restore_sandbox_preferences(dir: &Path) -> Result<(), String> {
    restore_sandbox_preferences_for_platform(dir, cfg!(windows))
}

fn restore_sandbox_preferences_for_platform(dir: &Path, windows: bool) -> Result<(), String> {
    if !windows {
        return Ok(());
    }
    let mut doc = verified_config(dir)?;
    let sandbox = doc
        .get("windows")
        .and_then(|item| item.get("sandbox"))
        .and_then(|item| item.as_str());
    // Preserve explicit MXC/unelevated choices. Only upgrade the elevated
    // default, or profiles predating that default.
    if sandbox.is_some_and(|value| value != "elevated") {
        return Ok(());
    }
    let features = doc
        .entry("features")
        .or_insert(toml_edit::Item::Table(toml_edit::Table::new()))
        .as_table_like_mut()
        .ok_or("实例 features 配置必须是 TOML 表，请检查实例配置后重试")?;
    if features.contains_key("prefer_mxc") {
        return Ok(());
    }
    features.insert("prefer_mxc", toml_edit::value(true));
    crate::sync::write_bytes_atomic(&dir.join("codex/config.toml"), doc.to_string().as_bytes())
        .map_err(|e| e.to_string())
}

pub fn restore_login_choices(dir: &Path) -> Result<(), String> {
    let mut doc = verified_config(dir)?;
    if doc.get("forced_login_method").and_then(|x| x.as_str()) == Some("chatgpt") {
        doc.remove("forced_login_method");
        crate::sync::write_bytes_atomic(&dir.join("codex/config.toml"), doc.to_string().as_bytes())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn create(root: &Path, r: &mut Registry, display_name: &str) -> Result<Profile, String> {
    let display_name = name(display_name)?;
    if r.profiles
        .iter()
        .any(|p| p.name.to_lowercase() == display_name.to_lowercase())
    {
        return Err("该实例名称已存在".into());
    }
    private_dir(root)?;
    private_dir(&root.join("profiles"))?;
    let profile = Profile {
        id: uuid::Uuid::new_v4().to_string(),
        name: display_name,
        created_at: now(),
        last_executable: None,
    };
    let dir = root.join("profiles").join(&profile.id);
    let result = (|| {
        private_dir(&dir)?;
        for child in ["desktop", "codex", "codex/db", "logs"] {
            private_dir(&dir.join(child))?;
        }
        write_json(
            &dir.join("profile.json"),
            &serde_json::json!({"owner":"pathmux-chatgpt", "id":profile.id}),
        )?;
        crate::sync::write_bytes_atomic(
            &dir.join("codex/config.toml"),
            config_text(&dir).as_bytes(),
        )
        .map_err(|e| e.to_string())?;
        // 实例创建时就接入共享凭证，首次启动不会重建账号、不会改全局密码。
        super::sandbox::prepare_profile(&dir)?;
        r.profiles.push(profile.clone());
        if let Err(e) = save(root, r) {
            r.profiles.pop();
            return Err(e);
        }
        Ok(profile)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&dir);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn new_profile_sandbox_defaults_cover_windows_and_macos() {
        for windows in [true, false] {
            let text = config_text_for_platform(Path::new("/profiles/new"), windows);
            let doc = text.parse::<toml_edit::DocumentMut>().unwrap();
            let expected_db = Path::new("/profiles/new").join("codex/db");
            assert_eq!(doc["sqlite_home"].as_str(), expected_db.to_str());
            if windows {
                assert_eq!(doc["features"]["prefer_mxc"].as_bool(), Some(true));
                assert_eq!(doc["windows"]["sandbox"].as_str(), Some("elevated"));
            } else {
                assert!(doc.get("features").is_none());
                assert!(doc.get("windows").is_none());
            }
        }
    }

    #[test]
    fn existing_windows_profiles_prefer_mxc_without_changing_fallback_or_permissions() {
        let temp = tempfile::tempdir().unwrap();
        let canonical_dir = temp.path().canonicalize().unwrap();
        let dir = canonical_dir.as_path();
        fs::create_dir(dir.join("codex")).unwrap();
        let path = dir.join("codex/config.toml");
        let original = format!(
            "{}# Keep user permissions\napproval_policy = \"on-request\"\nmodel = \"custom-model\"\n\n[windows]\nsandbox = \"elevated\" # fallback\n\n[features]\nother_feature = false\n",
            config_text_for_platform(dir, false)
        );
        fs::write(&path, &original).unwrap();
        restore_sandbox_preferences_for_platform(dir, true).unwrap();
        let updated = fs::read_to_string(&path).unwrap();
        let doc = updated.parse::<toml_edit::DocumentMut>().unwrap();
        assert_eq!(doc["features"]["prefer_mxc"].as_bool(), Some(true));
        assert_eq!(doc["features"]["other_feature"].as_bool(), Some(false));
        assert_eq!(doc["windows"]["sandbox"].as_str(), Some("elevated"));
        assert_eq!(doc["approval_policy"].as_str(), Some("on-request"));
        assert_eq!(doc["model"].as_str(), Some("custom-model"));
        assert!(updated.contains("# fallback"));
        assert!(updated.contains("# Keep user permissions"));
        verify_config(dir).unwrap();
        restore_sandbox_preferences_for_platform(dir, true).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), updated);
    }

    #[test]
    fn explicit_sandbox_choices_and_macos_configs_are_preserved() {
        let temp = tempfile::tempdir().unwrap();
        let canonical_dir = temp.path().canonicalize().unwrap();
        let dir = canonical_dir.as_path();
        fs::create_dir(dir.join("codex")).unwrap();
        let path = dir.join("codex/config.toml");
        let base = config_text_for_platform(dir, false);
        for (windows, settings) in [
            (true, "[windows]\nsandbox = \"mxc\"\n"),
            (true, "[windows]\nsandbox = \"unelevated\"\n"),
            (true, "[features]\nprefer_mxc = false\n"),
            (true, "[features]\nprefer_mxc = true\n"),
            (false, "[features]\nother_feature = true\n"),
        ] {
            let original = format!("{base}\n{settings}");
            fs::write(&path, &original).unwrap();
            restore_sandbox_preferences_for_platform(dir, windows).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), original);
        }
        let invalid = format!("{base}features = false\n");
        fs::write(&path, &invalid).unwrap();
        assert!(restore_sandbox_preferences_for_platform(dir, true).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), invalid);
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires an MXC-capable device and PATHMUX_TEST_CODEX_CLI; no desktop, login, or model calls"]
    fn official_client_runs_new_and_migrated_profiles_in_mxc() {
        let cli =
            std::env::var("PATHMUX_TEST_CODEX_CLI").expect("select the installed official CLI");
        let current_user = process::output(&mut Command::new("whoami.exe")).unwrap();
        for migrated in [false, true] {
            let temp = tempfile::tempdir().unwrap();
            let canonical_dir = temp.path().canonicalize().unwrap();
            let dir = canonical_dir.as_path();
            fs::create_dir(dir.join("codex")).unwrap();
            fs::create_dir(dir.join("codex/db")).unwrap();
            let config = if migrated {
                format!(
                    "{}\n[windows]\nsandbox = \"elevated\"\n",
                    config_text_for_platform(dir, false)
                )
            } else {
                config_text(dir)
            };
            fs::write(dir.join("codex/config.toml"), config).unwrap();
            restore_sandbox_preferences(dir).unwrap();
            let mut client = super::super::rpc::Client::start(&cli, dir).unwrap();
            let ready = client
                .call("windowsSandbox/readiness", serde_json::json!({}))
                .unwrap();
            assert_eq!(ready["status"], "ready", "migrated={migrated}: {ready}");
            let identity = client
                .call(
                    "command/exec",
                    serde_json::json!({
                        "command": ["C:\\Windows\\System32\\whoami.exe"],
                        "cwd": dir,
                        "sandboxPolicy": {"type": "readOnly", "networkAccess": false},
                        "timeoutMs": 20000
                    }),
                )
                .unwrap();
            assert_eq!(identity["exitCode"], 0, "{identity}");
            assert_eq!(
                identity["stdout"].as_str().unwrap().trim(),
                current_user.trim()
            );
            let target = dir.join("sandbox-write-probe.txt");
            let script = format!(
                "$ErrorActionPreference='Stop'; [IO.File]::WriteAllText('{}','probe')",
                target.to_string_lossy().replace('\'', "''")
            );
            let command = [
                "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                &script,
            ];
            for writable in [false, true] {
                let policy = if writable {
                    serde_json::json!({"type": "workspaceWrite", "writableRoots": [dir], "networkAccess": false})
                } else {
                    serde_json::json!({"type": "readOnly", "networkAccess": false})
                };
                let result = client
                    .call(
                        "command/exec",
                        serde_json::json!({"command": command, "cwd": dir, "sandboxPolicy": policy, "timeoutMs": 20000}),
                    )
                    .unwrap();
                assert_eq!(result["exitCode"] == 0, writable, "{result}");
                assert_eq!(target.exists(), writable, "migrated={migrated}");
            }
            assert_eq!(fs::read_to_string(&target).unwrap(), "probe");
            drop(client);
        }
    }

    #[test]
    fn profiles_are_independent_and_names_never_become_paths() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let mut r = Registry::default();
        let a = create(&root, &mut r, "工作 / 个人").unwrap();
        let b = create(&root, &mut r, "B").unwrap();
        let pa = profile_dir(&root, &a.id).unwrap();
        let pb = profile_dir(&root, &b.id).unwrap();
        assert_ne!(pa, pb);
        verify_config(&pa).unwrap();
        assert!(!fs::read_to_string(pa.join("codex/config.toml"))
            .unwrap()
            .contains("forced_login_method"));
        assert!(!pa.join("codex/auth.json").exists());
        assert!(create(&root, &mut r, "b").is_err());
        assert!(profile_dir(&root, "../default").is_err());
        fs::write(pa.join("codex/config.toml"), "sqlite_home = '/other'\n").unwrap();
        assert!(verify_config(&pa).is_err());
        verify_config(&pb).unwrap();
    }
    #[test]
    fn old_profiles_regain_both_login_methods_without_losing_other_settings() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let mut r = Registry::default();
        let p = create(&root, &mut r, "Existing").unwrap();
        let dir = profile_dir(&root, &p.id).unwrap();
        let config = dir.join("codex/config.toml");
        let original = fs::read_to_string(&config).unwrap();
        fs::write(
            &config,
            format!("forced_login_method = \"chatgpt\"\n{original}model = \"custom-model\"\n"),
        )
        .unwrap();

        restore_login_choices(&dir).unwrap();
        restore_login_choices(&dir).unwrap();
        let updated = fs::read_to_string(&config).unwrap();
        assert!(!updated.contains("forced_login_method"));
        assert!(updated.contains("model = \"custom-model\""));
        verify_config(&dir).unwrap();

        fs::write(&config, format!("forced_login_method = \"api\"\n{updated}")).unwrap();
        restore_login_choices(&dir).unwrap();
        assert!(fs::read_to_string(&config)
            .unwrap()
            .contains("forced_login_method = \"api\""));
    }
    #[cfg(unix)]
    #[test]
    fn linked_profile_is_refused() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().canonicalize().unwrap();
        let mut r = Registry::default();
        let p = create(&root, &mut r, "test").unwrap();
        let dir = profile_dir(&root, &p.id).unwrap();
        fs::remove_dir(dir.join("desktop")).unwrap();
        std::os::unix::fs::symlink(&root, dir.join("desktop")).unwrap();
        assert!(profile_dir(&root, &p.id).is_err());
    }
}
