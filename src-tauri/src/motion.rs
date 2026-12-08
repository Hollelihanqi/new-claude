//! 系统的「减弱动态效果」偏好，每次调用都实时读取。
//!
//! 界面动画是否减弱以这里的返回值为准，而不是 WebView 的
//! `prefers-reduced-motion`：Chromium 在 Windows 上把系统动画开关缓存在进程内，
//! 只有收到 WM_SETTINGCHANGE 才重读。应用若在远程桌面会话中启动（那时系统关闭
//! 了动画），回到本地桌面后 WebView 仍会报告「减弱动态」，运行线条等动画就一直
//! 静止。macOS 提供等价能力，读取
//! 「系统设置 → 辅助功能 → 显示 → 减弱动态效果」。

/// Windows 的 `SPI_GETCLIENTAREAANIMATION`：系统关闭动画效果即视为要求减弱动态。
/// 调用失败时不臆测，交给界面退回 WebView 的判断。
#[cfg_attr(not(windows), allow(dead_code))]
pub fn windows_reduced_motion(call_succeeded: bool, animations_enabled: bool) -> Option<bool> {
    call_succeeded.then(|| !animations_enabled)
}

/// macOS 的 `com.apple.universalaccess.reduceMotion`：键不存在表示用户没有开启。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn macos_reduced_motion(key_exists: bool, reduce_motion: bool) -> bool {
    key_exists && reduce_motion
}

/// 读不到（系统调用失败或平台不受支持）时返回错误，由界面退回 WebView 的判断。
pub fn resolve(preference: Option<bool>) -> Result<bool, String> {
    preference.ok_or_else(|| "无法读取系统的减弱动态效果设置，请稍后重试".to_string())
}

/// 当前系统是否要求减弱动态效果。
pub fn system() -> Result<bool, String> {
    resolve(platform::read())
}

/// 供界面定时轮询。这里不缓存，系统偏好变化后最迟一个轮询周期内生效。
#[tauri::command]
pub async fn system_reduced_motion() -> Result<bool, String> {
    crate::background(system).await?
}

#[cfg(windows)]
mod platform {
    pub fn read() -> Option<bool> {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SystemParametersInfoW, SPI_GETCLIENTAREAANIMATION,
        };
        let mut enabled: windows_sys::core::BOOL = 0;
        let call_succeeded = unsafe {
            SystemParametersInfoW(
                SPI_GETCLIENTAREAANIMATION,
                0,
                &mut enabled as *mut windows_sys::core::BOOL as *mut std::ffi::c_void,
                0,
            ) != 0
        };
        super::windows_reduced_motion(call_succeeded, enabled != 0)
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::{c_char, c_void, CString};

    type Ref = *const c_void;
    /// kCFStringEncodingUTF8
    const UTF8: u32 = 0x0800_0100;

    // 与 AppKit 的 NSWorkspace.accessibilityDisplayShouldReduceMotion（WebKit 的
    // prefers-reduced-motion 读的也是它）是同一份偏好。CFPreferences 可以在任意
    // 线程调用，不需要窗口，也不占用主线程。
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(allocator: Ref, c_str: *const c_char, encoding: u32) -> Ref;
        fn CFPreferencesGetAppBooleanValue(
            key: Ref,
            application_id: Ref,
            key_exists: *mut u8,
        ) -> u8;
        fn CFRelease(value: Ref);
    }

    struct CfString(Ref);

    impl CfString {
        fn new(value: &str) -> Option<Self> {
            let value = CString::new(value).ok()?;
            let reference =
                unsafe { CFStringCreateWithCString(std::ptr::null(), value.as_ptr(), UTF8) };
            (!reference.is_null()).then_some(Self(reference))
        }
    }

    impl Drop for CfString {
        fn drop(&mut self) {
            unsafe { CFRelease(self.0) };
        }
    }

    pub fn read() -> Option<bool> {
        let key = CfString::new("reduceMotion")?;
        let application = CfString::new("com.apple.universalaccess")?;
        let mut key_exists: u8 = 0;
        let reduce_motion =
            unsafe { CFPreferencesGetAppBooleanValue(key.0, application.0, &mut key_exists) };
        Some(super::macos_reduced_motion(
            key_exists != 0,
            reduce_motion != 0,
        ))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    pub fn read() -> Option<bool> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_reports_reduced_motion_only_while_system_animations_are_off() {
        assert_eq!(windows_reduced_motion(true, true), Some(false));
        assert_eq!(windows_reduced_motion(true, false), Some(true));
    }

    #[test]
    fn windows_leaves_the_decision_to_the_webview_when_the_system_call_fails() {
        assert_eq!(windows_reduced_motion(false, false), None);
        assert_eq!(windows_reduced_motion(false, true), None);
    }

    #[test]
    fn macos_follows_the_accessibility_reduce_motion_preference() {
        assert!(macos_reduced_motion(true, true));
        assert!(!macos_reduced_motion(true, false));
        // 键不存在表示用户没有开启，不能当成读取失败。
        assert!(!macos_reduced_motion(false, true));
        assert!(!macos_reduced_motion(false, false));
    }

    #[test]
    fn a_readable_preference_is_definite_and_an_unreadable_one_is_an_error() {
        assert_eq!(resolve(Some(true)), Ok(true));
        assert_eq!(resolve(Some(false)), Ok(false));
        assert_eq!(
            resolve(None),
            Err("无法读取系统的减弱动态效果设置，请稍后重试".to_string())
        );
    }

    // 真实系统调用的冒烟检查：两个平台各自在 CI 上执行，确认绑定没有写错。
    #[cfg(windows)]
    #[test]
    fn live_windows_setting_is_read_from_the_system() {
        let first = system().expect("SPI_GETCLIENTAREAANIMATION 必须可读");
        assert_eq!(system(), Ok(first));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn live_macos_preference_is_read_from_the_system() {
        let first = system().expect("com.apple.universalaccess reduceMotion 必须可读");
        assert_eq!(system(), Ok(first));
    }
}
