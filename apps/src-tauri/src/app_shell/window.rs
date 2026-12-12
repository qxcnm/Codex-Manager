use std::sync::atomic::{AtomicBool, Ordering};

use tauri::webview::{Color, PageLoadEvent};
#[cfg(not(target_os = "windows"))]
use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::Manager;
use tauri::{
    PhysicalPosition, PhysicalRect, PhysicalSize, Rect, WebviewUrl, WebviewWindowBuilder,
};

use super::state::{APP_EXIT_REQUESTED, KEEP_ALIVE_FOR_LIGHTWEIGHT_CLOSE, KEEP_WINDOW_UI_MOUNTED};

pub(crate) const MAIN_WINDOW_LABEL: &str = "main";
pub(crate) const TRAY_PREVIEW_WINDOW_LABEL: &str = "tray-preview";
const TRAY_PREVIEW_WIDTH: f64 = 360.0;
const TRAY_PREVIEW_HEIGHT: f64 = 430.0;
const TRAY_PREVIEW_MARGIN: f64 = 8.0;
static SHOW_MAIN_WINDOW_PENDING: AtomicBool = AtomicBool::new(false);

struct MainWindowHandle {
    window: tauri::WebviewWindow,
}

/// 函数 `show_main_window`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - crate: 参数 crate
///
/// # 返回
/// 无
fn show_main_window(app: &tauri::AppHandle) -> bool {
    if APP_EXIT_REQUESTED.load(Ordering::Relaxed) {
        log::info!("show main window skipped because app exit is already requested");
        return false;
    }
    log::info!("show main window requested");
    dismiss_tray_preview_window(app);
    KEEP_ALIVE_FOR_LIGHTWEIGHT_CLOSE.store(false, Ordering::Relaxed);
    let Some(main_window) = ensure_main_window(app) else {
        return false;
    };
    reveal_main_window(&main_window.window)
}

pub(crate) fn initialize_main_window(app: &tauri::AppHandle) -> bool {
    if APP_EXIT_REQUESTED.load(Ordering::Relaxed) {
        log::info!("initialize main window skipped because app exit is already requested");
        return false;
    }

    let initialized = ensure_main_window(app).is_some();
    if initialized {
        log::info!("main window initialized in the background");
    }
    initialized
}

pub(crate) fn request_initialize_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    let app = app.clone();
    let app_for_callback = app.clone();
    app.run_on_main_thread(move || {
        if !initialize_main_window(&app_for_callback) {
            log::warn!("initialize main window request completed without creating a window");
        }
    })
    .map_err(|err| format!("schedule main window initialization failed: {err}"))
}

fn reveal_main_window(window: &tauri::WebviewWindow) -> bool {
    if let Err(err) = window.unminimize() {
        log::debug!("unminimize main window before show skipped: {}", err);
    }
    if let Err(err) = window.show() {
        log::warn!("show main window failed: {}", err);
        return false;
    }
    if let Err(err) = window.unminimize() {
        log::warn!("unminimize main window after show failed: {}", err);
    }
    if let Err(err) = window.set_focus() {
        log::warn!("focus main window failed: {}", err);
    }
    log::info!("show main window completed");
    true
}

pub(crate) fn request_show_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    if APP_EXIT_REQUESTED.load(Ordering::Relaxed) {
        return Err("app is exiting; show main window request skipped".to_string());
    }
    if SHOW_MAIN_WINDOW_PENDING.swap(true, Ordering::AcqRel) {
        log::debug!("show main window request coalesced because one is already pending");
        return Ok(());
    }

    let app = app.clone();
    std::thread::spawn(move || {
        if APP_EXIT_REQUESTED.load(Ordering::Relaxed) {
            SHOW_MAIN_WINDOW_PENDING.store(false, Ordering::Release);
            return;
        }
        let app_for_show = app.clone();
        if let Err(err) = app.run_on_main_thread(move || {
            if APP_EXIT_REQUESTED.load(Ordering::Relaxed) {
                log::info!("show main window skipped on main thread because app is exiting");
                SHOW_MAIN_WINDOW_PENDING.store(false, Ordering::Release);
                return;
            }
            let shown = show_main_window(&app_for_show);
            if !shown {
                log::warn!("show main window request completed without showing a window");
            }
            SHOW_MAIN_WINDOW_PENDING.store(false, Ordering::Release);
        }) {
            log::warn!("schedule show main window on main thread failed: {}", err);
            KEEP_ALIVE_FOR_LIGHTWEIGHT_CLOSE.store(false, Ordering::Relaxed);
            SHOW_MAIN_WINDOW_PENDING.store(false, Ordering::Release);
        }
    });
    Ok(())
}

pub(crate) fn dismiss_tray_preview_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(TRAY_PREVIEW_WINDOW_LABEL) {
        let result = if KEEP_WINDOW_UI_MOUNTED.load(Ordering::Relaxed) {
            window.hide()
        } else {
            window.close()
        };
        if let Err(err) = result {
            log::warn!("dismiss tray preview window failed: {}", err);
        }
    }
}

pub(crate) fn release_tray_preview_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(TRAY_PREVIEW_WINDOW_LABEL) {
        if let Err(err) = window.close() {
            log::warn!("release tray preview window failed: {}", err);
        }
    }
}

pub(crate) fn sync_window_ui_mount_state(app: &tauri::AppHandle) {
    let app = app.clone();
    let app_for_callback = app.clone();
    if let Err(err) = app.run_on_main_thread(move || {
        if KEEP_WINDOW_UI_MOUNTED.load(Ordering::Relaxed) {
            let _ = ensure_tray_preview_window(&app_for_callback);
        } else {
            release_tray_preview_window(&app_for_callback);
        }
    }) {
        log::warn!("schedule window UI mount state sync failed: {}", err);
    }
}

pub(crate) fn toggle_tray_preview_window(
    app: &tauri::AppHandle,
    click_position: PhysicalPosition<f64>,
    tray_rect: Rect,
) {
    let Some(window) = ensure_tray_preview_window(app) else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        dismiss_tray_preview_window(app);
        return;
    }

    position_tray_preview_window(app, &window, click_position, tray_rect);
    if let Err(err) = window.show() {
        log::warn!("show tray preview window failed: {}", err);
        return;
    }
    let _ = window.set_focus();
}

/// 函数 `ensure_main_window`
///
/// 作者: gaohongshun
///
/// 时间: 2026-04-02
///
/// # 参数
/// - app: 参数 app
///
/// # 返回
/// 返回函数执行结果
fn ensure_main_window(app: &tauri::AppHandle) -> Option<MainWindowHandle> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        return Some(MainWindowHandle { window });
    }

    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW_LABEL)
        .cloned()
        .or_else(|| app.config().app.windows.first().cloned())?;
    config.label = MAIN_WINDOW_LABEL.to_string();

    let builder = match WebviewWindowBuilder::from_config(app, &config) {
        Ok(builder) => builder,
        Err(err) => {
            log::warn!("create main window builder failed: {}", err);
            return None;
        }
    };
    match builder
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished && window.label() == MAIN_WINDOW_LABEL {
                log::info!("main window page loaded: {}", payload.url());
            }
        })
        .build()
    {
        Ok(window) => {
            Some(MainWindowHandle { window })
        }
        Err(err) => {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                return Some(MainWindowHandle { window });
            }
            log::warn!("create main window failed: {}", err);
            None
        }
    }
}

fn ensure_tray_preview_window(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    if let Some(window) = app.get_webview_window(TRAY_PREVIEW_WINDOW_LABEL) {
        return Some(window);
    }

    let builder = WebviewWindowBuilder::new(
        app,
        TRAY_PREVIEW_WINDOW_LABEL,
        WebviewUrl::App("tray-preview/".into()),
    )
    .title("CodexManager")
    .inner_size(TRAY_PREVIEW_WIDTH, TRAY_PREVIEW_HEIGHT)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .transparent(true)
    .background_color(Color(0, 0, 0, 0))
    .shadow(false)
    .always_on_top(true)
    .visible_on_all_workspaces(true)
    .skip_taskbar(true)
    .visible(false)
    .focused(false);

    #[cfg(not(target_os = "windows"))]
    let builder = builder.effects(
        EffectsBuilder::new()
            .effect(Effect::Popover)
            .state(EffectState::Active)
            .radius(18.0)
            .build(),
    );

    match builder.build() {
        Ok(window) => Some(window),
        Err(err) => {
            if let Some(window) = app.get_webview_window(TRAY_PREVIEW_WINDOW_LABEL) {
                return Some(window);
            }
            log::warn!("create tray preview window failed: {}", err);
            None
        }
    }
}

fn position_tray_preview_window(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    click_position: PhysicalPosition<f64>,
    tray_rect: Rect,
) {
    let monitor = app
        .monitor_from_point(click_position.x, click_position.y)
        .ok()
        .flatten()
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let bounds =
        resolve_tray_preview_bounds(tray_rect, *monitor.work_area(), monitor.scale_factor());
    if let Err(err) = window.set_position(bounds.position) {
        log::warn!("position tray preview window failed: {}", err);
    }
    // Moving between monitors can itself change the window's physical size.
    if window.inner_size().ok() != Some(bounds.size) {
        if let Err(err) = window.set_size(bounds.size) {
            log::warn!("resize tray preview window failed: {}", err);
        }
    }
}

fn resolve_tray_preview_bounds(
    tray_rect: Rect,
    work_area: PhysicalRect<i32, u32>,
    scale_factor: f64,
) -> PhysicalRect<i32, u32> {
    let tray_position = tray_rect.position.to_physical::<f64>(scale_factor);
    let tray_size = tray_rect.size.to_physical::<f64>(scale_factor);
    let fit_axis = |desired: f64, available: u32| {
        let margin = (TRAY_PREVIEW_MARGIN * scale_factor)
            .round()
            .min(f64::from(available.saturating_sub(1) / 2));
        let size = (desired * scale_factor)
            .round()
            .min(f64::from(available) - margin * 2.0)
            .max(1.0);
        (margin, size)
    };
    let (margin_x, width) = fit_axis(TRAY_PREVIEW_WIDTH, work_area.size.width);
    let (margin_y, height) = fit_axis(TRAY_PREVIEW_HEIGHT, work_area.size.height);
    let work_x = f64::from(work_area.position.x);
    let work_y = f64::from(work_area.position.y);
    let min_x = work_x + margin_x;
    let max_x = (work_x + f64::from(work_area.size.width) - width - margin_x).max(min_x);
    let center_x = tray_position.x + tray_size.width / 2.0;
    let x = (center_x - width / 2.0).clamp(min_x, max_x);

    let min_y = work_y + margin_y;
    let max_y = (work_y + f64::from(work_area.size.height) - height - margin_y).max(min_y);
    let below_tray_y = tray_position.y + tray_size.height + margin_y;
    let y = if below_tray_y <= max_y {
        below_tray_y
    } else {
        tray_position.y - height - margin_y
    }
    .clamp(min_y, max_y);

    PhysicalRect {
        position: PhysicalPosition::new(x.round() as i32, y.round() as i32),
        size: PhysicalSize::new(width as u32, height as u32),
    }
}

#[cfg(test)]
mod tests {
    use super::resolve_tray_preview_bounds;
    use tauri::{LogicalPosition, LogicalSize, PhysicalPosition, PhysicalRect, PhysicalSize, Rect};

    #[test]
    fn tray_preview_position_stays_inside_work_area() {
        let rect = Rect {
            position: LogicalPosition::new(1410.0, 0.0).into(),
            size: LogicalSize::new(24.0, 24.0).into(),
        };
        let work_area = PhysicalRect {
            position: PhysicalPosition::new(0, 24),
            size: PhysicalSize::new(1440, 876),
        };

        let position = resolve_tray_preview_bounds(rect, work_area, 1.0).position;

        assert!(position.x <= 1440 - 360 - 8);
        assert_eq!(position.y, 32);
    }

    #[test]
    fn tray_preview_position_can_flip_above_bottom_tray() {
        let rect = Rect {
            position: LogicalPosition::new(720.0, 870.0).into(),
            size: LogicalSize::new(24.0, 24.0).into(),
        };
        let work_area = PhysicalRect {
            position: PhysicalPosition::new(0, 0),
            size: PhysicalSize::new(1440, 900),
        };

        let position = resolve_tray_preview_bounds(rect, work_area, 1.0).position;

        assert!(position.y < 870);
        assert!(position.y >= 8);
    }

    #[test]
    fn preview_fits_short_negative_origin_monitor_and_restores_normal_size() {
        let tray = Rect {
            position: PhysicalPosition::new(-30, 510).into(),
            size: PhysicalSize::new(24, 24).into(),
        };
        let short = PhysicalRect {
            position: PhysicalPosition::new(-640, -90),
            size: PhysicalSize::new(640, 600),
        };
        let bounds = resolve_tray_preview_bounds(tray, short, 2.0);
        assert_eq!(bounds.position, PhysicalPosition::new(-624, -74));
        assert_eq!(bounds.size, PhysicalSize::new(608, 568));

        let normal = PhysicalRect {
            position: PhysicalPosition::new(-1920, 0),
            size: PhysicalSize::new(1920, 1080),
        };
        let restored = resolve_tray_preview_bounds(tray, normal, 1.5);
        assert_eq!(restored.size, PhysicalSize::new(540, 645));
        assert_eq!(restored.position.x, -552);
        assert!(restored.position.y >= 12 && restored.position.y + 645 <= 1068);
    }

    #[test]
    fn preview_bounds_round_fractional_dpi_and_keep_nonzero_size() {
        let tray = Rect {
            position: LogicalPosition::new(0.0, 0.0).into(),
            size: LogicalSize::new(24.0, 24.0).into(),
        };
        let area = PhysicalRect {
            position: PhysicalPosition::new(0, 0),
            size: PhysicalSize::new(1000, 800),
        };
        let bounds = resolve_tray_preview_bounds(tray, area, 1.25);
        assert_eq!(bounds.size, PhysicalSize::new(450, 538));
        assert_eq!(bounds.position, PhysicalPosition::new(10, 40));
        let tiny = PhysicalRect {
            size: PhysicalSize::new(1, 1),
            ..area
        };
        let bounds = resolve_tray_preview_bounds(tray, tiny, 2.0);
        assert_eq!(bounds.position, tiny.position);
        assert_eq!(bounds.size, tiny.size);
    }
}
