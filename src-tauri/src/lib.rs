use chrono::{DateTime, Utc};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{sync::{atomic::{AtomicBool, Ordering}, Mutex, OnceLock}, time::{Duration, Instant}};
use tauri::{menu::{Menu, MenuItem, PredefinedMenuItem}, tray::TrayIconBuilder, AppHandle, Emitter, Manager};

const KEYCHAIN_SERVICE: &str = "com.ryantliang.time-entry";
const KEYCHAIN_ACCOUNT: &str = "device-connection";
static CONNECTION_CACHE: OnceLock<Mutex<Option<Connection>>> = OnceLock::new();
static SYNC_REQUESTED: AtomicBool = AtomicBool::new(true);

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Connection { api_base: String, token: String }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionInfo { configured: bool, api_base: Option<String> }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResetDeviceAuthResult { local_cleared: bool, server_revoked: bool, message: String }

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Running { task_name: String, task_id: String, started_at: String }
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Task { id: String, name: String, status: String, last_started_at: Option<String> }
#[derive(Clone, Deserialize)]
struct Project { name: String, tasks: Vec<Task> }
#[derive(Clone, Deserialize)]
struct Dashboard { running: Option<Running>, projects: Vec<Project> }

fn entry() -> Result<Entry, String> {
  Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT).map_err(|error| error.to_string())
}

fn read_connection() -> Result<Option<Connection>, String> {
  match entry()?.get_password() {
    Ok(value) => serde_json::from_str(&value).map(Some).map_err(|error| error.to_string()),
    Err(keyring::Error::NoEntry) => {
      #[cfg(debug_assertions)]
      { return Ok(Some(Connection { api_base: "http://127.0.0.1:4318".into(), token: String::new() })); }
      #[cfg(not(debug_assertions))]
      Ok(None)
    },
    Err(error) => Err(error.to_string()),
  }
}

fn load_connection() -> Result<Option<Connection>, String> {
  let cache = CONNECTION_CACHE.get_or_init(|| Mutex::new(read_connection().unwrap_or(None)));
  cache.lock().map(|value| value.clone()).map_err(|_| "Connection cache is unavailable".into())
}

fn cache_connection(value: Option<Connection>) -> Result<(), String> {
  let cache = CONNECTION_CACHE.get_or_init(|| Mutex::new(None));
  *cache.lock().map_err(|_| "Connection cache is unavailable")? = value;
  Ok(())
}

async fn send(connection: &Connection, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
  if !path.starts_with("/api/") && path != "/health" { return Err("Invalid API path".into()); }
  let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| "Invalid method")?;
  let mut request = reqwest::Client::new().request(method, format!("{}{}", connection.api_base.trim_end_matches('/'), path));
  if connection.token.is_empty() {
    #[cfg(debug_assertions)]
    { request = request.header("x-time-tracker-user", "00000000-0000-4000-8000-000000000001"); }
    #[cfg(not(debug_assertions))]
    { return Err("Device credential is not configured".into()); }
  } else {
    request = request.bearer_auth(&connection.token);
  }
  if let Some(value) = body { request = request.json(&value); }
  let response = request.timeout(Duration::from_secs(15)).send().await.map_err(|_| "连接异常，请检查网络后重试".to_string())?;
  let status = response.status();
  let value = response.json::<Value>().await.map_err(|_| format!("服务返回格式不正确（{status}）"))?;
  if !status.is_success() {
    return Err(value.pointer("/error/message").and_then(Value::as_str)
      .or_else(|| value.get("error").and_then(Value::as_str))
      .unwrap_or("请求失败，请稍后重试").to_string());
  }
  Ok(value)
}

#[tauri::command]
fn connection_info() -> Result<ConnectionInfo, String> {
  let connection = load_connection()?;
  Ok(ConnectionInfo { configured: connection.is_some(), api_base: connection.map(|value| value.api_base) })
}

#[tauri::command]
async fn configure_connection(api_base: String, token: String) -> Result<ConnectionInfo, String> {
  let api_base = api_base.trim_end_matches('/').to_string();
  if !api_base.starts_with("https://") && !cfg!(debug_assertions) { return Err("正式版本只允许连接 HTTPS API".into()); }
  if !token.starts_with("tt_") || token.len() < 40 { return Err("设备配对令牌格式不正确".into()); }
  let connection = Connection { api_base: api_base.clone(), token };
  send(&connection, "GET", "/api/profile", None).await?;
  entry()?.set_password(&serde_json::to_string(&connection).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
  cache_connection(Some(connection))?;
  SYNC_REQUESTED.store(true, Ordering::Release);
  Ok(ConnectionInfo { configured: true, api_base: Some(api_base) })
}

#[tauri::command]
fn clear_connection() -> Result<(), String> {
  match entry()?.delete_credential() {
    Ok(()) | Err(keyring::Error::NoEntry) => cache_connection(None),
    Err(error) => Err(error.to_string()),
  }
}

#[tauri::command]
async fn api_request(method: String, path: String, body: Option<Value>) -> Result<Value, String> {
  let connection = load_connection()?.ok_or("请先在设置中连接当前设备")?;
  send(&connection, &method, &path, body).await
}

#[tauri::command]
async fn reset_device_auth() -> ResetDeviceAuthResult {
  let connection = load_connection().ok().flatten();
  let server_revoked = match connection {
    Some(value) => send(&value, "DELETE", "/api/device", None).await.is_ok(),
    None => false,
  };
  let local_cleared = clear_connection().is_ok();
  if local_cleared { SYNC_REQUESTED.store(true, Ordering::Release); }
  reset_device_auth_result(local_cleared, server_revoked)
}

fn reset_device_auth_result(local_cleared: bool, server_revoked: bool) -> ResetDeviceAuthResult {
  let message = match (local_cleared, server_revoked) {
    (true, true) => "本地令牌已清除，服务端令牌已撤销。".into(),
    (true, false) => "本地令牌已清除；服务端撤销失败或不可用，请在网络恢复后使用新令牌重新配对。".into(),
    (false, true) => "服务端令牌已撤销，但本地 Keychain 清除失败，请重试本地清除。".into(),
    (false, false) => "本地 Keychain 清除失败，服务端令牌也未撤销，请重试。".into(),
  };
  ResetDeviceAuthResult { local_cleared, server_revoked, message }
}

#[tauri::command]
fn request_menu_sync() { SYNC_REQUESTED.store(true, Ordering::Release); }

fn post(app: AppHandle, path: String) {
  tauri::async_runtime::spawn(async move {
    if let Ok(Some(connection)) = load_connection() {
      if send(&connection, "POST", &path, None).await.is_ok() {
        SYNC_REQUESTED.store(true, Ordering::Release);
        let _ = app.emit("timer-state-changed", ());
      }
    }
  });
}

fn elapsed(value: &str) -> String {
  let seconds = DateTime::parse_from_rfc3339(value)
    .map(|start| (Utc::now() - start.with_timezone(&Utc)).num_seconds().max(0)).unwrap_or(0);
  format!("{:02}:{:02}:{:02}", seconds / 3600, (seconds % 3600) / 60, seconds % 60)
}

fn recent_tasks(data: &Dashboard) -> Vec<(&Project, &Task)> {
  let mut tasks: Vec<_> = data.projects.iter().flat_map(|project|
    project.tasks.iter().filter(|task| task.status == "open").map(move |task| (project, task)))
    .filter(|(_, task)| data.running.as_ref().map(|running| running.task_id.as_str()) != Some(task.id.as_str()))
    .collect();
  tasks.sort_by(|(_, left), (_, right)| right.last_started_at.cmp(&left.last_started_at).then_with(|| left.id.cmp(&right.id)));
  tasks.truncate(5);
  tasks
}

fn menu_signature(dashboard: &Option<Dashboard>, offline: bool) -> String {
  match dashboard {
    Some(data) => {
      let running = data.running.as_ref().map(|item| format!("{}:{}", item.task_id, item.task_name)).unwrap_or_else(|| "idle".into());
      let recent = recent_tasks(data).into_iter().map(|(project, task)| format!("{}:{}:{}", project.name, task.id, task.name)).collect::<Vec<_>>().join("|");
      format!("{running};offline={offline};recent={recent}")
    },
    None => format!("unavailable;offline={offline}"),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn task(id: &str, last_started_at: Option<&str>) -> Task {
    Task { id: id.into(), name: format!("任务{id}"), status: "open".into(), last_started_at: last_started_at.map(str::to_string) }
  }

  #[test]
  fn recent_tasks_are_globally_sorted_stable_and_limited() {
    let dashboard = Dashboard {
      running: None,
      projects: vec![
        Project { name: "项目一".into(), tasks: vec![task("a", Some("2026-01-01T01:00:00Z")), task("z", None), task("c", Some("2026-01-03T01:00:00Z"))] },
        Project { name: "项目二".into(), tasks: vec![task("b", Some("2026-01-02T01:00:00Z")), task("d", Some("2026-01-03T01:00:00Z")), task("e", Some("2025-12-31T01:00:00Z")), task("f", None)] },
      ],
    };
    let ids: Vec<_> = recent_tasks(&dashboard).into_iter().map(|(_, item)| item.id.as_str()).collect();
    assert_eq!(ids, vec!["c", "d", "b", "a", "e"]);
  }

  #[test]
  fn menu_signature_changes_only_for_structural_state() {
    let dashboard = Some(Dashboard { running: None, projects: vec![Project { name: "项目".into(), tasks: vec![task("a", None)] }] });
    assert_eq!(menu_signature(&dashboard, false), menu_signature(&dashboard, false));
    assert_ne!(menu_signature(&dashboard, false), menu_signature(&dashboard, true));
  }

  #[test]
  fn device_reset_reports_local_and_server_outcomes_separately() {
    let offline = reset_device_auth_result(true, false);
    assert!(offline.local_cleared);
    assert!(!offline.server_revoked);
    assert!(offline.message.contains("本地令牌已清除"));
    let remote_only = reset_device_auth_result(false, true);
    assert!(!remote_only.local_cleared);
    assert!(remote_only.server_revoked);
  }

  #[test]
  fn explicit_menu_sync_sets_the_immediate_refresh_flag() {
    SYNC_REQUESTED.store(false, Ordering::Release);
    request_menu_sync();
    assert!(SYNC_REQUESTED.swap(false, Ordering::AcqRel));
  }
}

pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_autostart::Builder::new().build())
    .invoke_handler(tauri::generate_handler![api_request, connection_info, configure_connection, clear_connection, reset_device_auth, request_menu_sync])
    .setup(|app| {
      let initial = Menu::new(app)?;
      initial.append(&MenuItem::with_id(app, "open", "打开时光", true, None::<&str>)?)?;
      initial.append(&MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?)?;
      let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/menu-bar-template.png"))?;
      let tray = TrayIconBuilder::new()
        .icon_templated(tray_icon)
        .tooltip("时光 · 正在连接").menu(&initial)
        .on_menu_event(|app, event| {
          let value = event.id.as_ref();
          match value {
            "open" => if let Some(window) = app.get_webview_window("main") { let _ = window.show(); let _ = window.set_focus(); },
            "stop" => post(app.clone(), "/api/timer/stop".into()),
            "quit" => app.exit(0),
            task if task.starts_with("task:") => post(app.clone(), format!("/api/tasks/{}/start", &task[5..])),
            _ => {}
          }
        }).build(app)?;
      let handle = app.handle().clone();
      tauri::async_runtime::spawn(async move {
        let mut dashboard: Option<Dashboard> = None;
        let mut offline = false;
        let mut last_sync = Instant::now() - Duration::from_secs(15);
        let mut structural_signature = String::new();
        let mut current_item = None;
        loop {
          if SYNC_REQUESTED.swap(false, Ordering::AcqRel) || last_sync.elapsed() >= Duration::from_secs(15) {
            last_sync = Instant::now();
            match load_connection() {
              Ok(Some(connection)) => match send(&connection, "GET", "/api/dashboard", None).await.ok().and_then(|value| serde_json::from_value::<Dashboard>(value).ok()) {
                Some(value) => { dashboard = Some(value); offline = false; },
                None => offline = true,
              },
              _ => { dashboard = None; offline = true; },
            }
          }
          let next_signature = menu_signature(&dashboard, offline);
          if next_signature != structural_signature {
            let menu = Menu::new(&handle)?;
            menu.append(&MenuItem::with_id(&handle, "open", "打开主窗口", true, None::<&str>)?)?;
            menu.append(&PredefinedMenuItem::separator(&handle)?)?;
            current_item = None;
            if let Some(data) = &dashboard {
              if let Some(running) = &data.running {
                let label = format!("{}  {}", running.task_name, elapsed(&running.started_at));
                let item = MenuItem::with_id(&handle, "current", &label, false, None::<&str>)?;
                menu.append(&item)?;
                current_item = Some(item);
                menu.append(&MenuItem::with_id(&handle, "stop", "停止计时", true, None::<&str>)?)?;
              } else {
                menu.append(&MenuItem::with_id(&handle, "idle", "当前未在计时", false, None::<&str>)?)?;
              }
              let recent = recent_tasks(data);
              if !recent.is_empty() {
                menu.append(&PredefinedMenuItem::separator(&handle)?)?;
                menu.append(&MenuItem::with_id(&handle, "recent", "最近任务", false, None::<&str>)?)?;
                for (project, task) in recent {
                  menu.append(&MenuItem::with_id(&handle, format!("task:{}", task.id), format!("{} · {}", project.name, task.name), true, None::<&str>)?)?;
                }
              }
              if offline {
                menu.append(&PredefinedMenuItem::separator(&handle)?)?;
                menu.append(&MenuItem::with_id(&handle, "offline", "连接异常 · 保留上次计时状态", false, None::<&str>)?)?;
              }
            } else {
              menu.append(&MenuItem::with_id(&handle, "offline", "工时服务离线或未配置", false, None::<&str>)?)?;
            }
            menu.append(&PredefinedMenuItem::separator(&handle)?)?;
            menu.append(&MenuItem::with_id(&handle, "quit", "退出", true, None::<&str>)?)?;
            let _ = tray.set_menu(Some(menu));
            structural_signature = next_signature;
          }
          if let Some(data) = &dashboard {
            if let Some(running) = &data.running {
              let label = format!("{}  {}", running.task_name, elapsed(&running.started_at));
              if let Some(item) = &current_item { let _ = item.set_text(&label); }
              let _ = tray.set_title(Some(&label));
              let _ = tray.set_tooltip(Some(&format!("时光 · {label}")));
            } else {
              let _ = tray.set_title(Some("时光"));
              let _ = tray.set_tooltip(Some("时光 · 未在计时"));
            }
          } else {
            let _ = tray.set_title(Some("时光 · 离线"));
            let _ = tray.set_tooltip(Some("时光 · 服务离线或未配置"));
          }
          tokio::time::sleep(Duration::from_secs(1)).await;
          if handle.webview_windows().is_empty() { break; }
        }
        Ok::<(), tauri::Error>(())
      });
      Ok(())
    })
    .on_window_event(|window, event| match event {
      tauri::WindowEvent::CloseRequested { api, .. } => { let _ = window.hide(); api.prevent_close(); },
      tauri::WindowEvent::Focused(true) => SYNC_REQUESTED.store(true, Ordering::Release),
      _ => {}
    })
    .run(tauri::generate_context!()).expect("error while running desktop time tracker");
}
