use chrono::{DateTime, Utc};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{sync::{Mutex, OnceLock}, time::Duration};
use tauri::{menu::{Menu, MenuItem, PredefinedMenuItem}, tray::TrayIconBuilder, Manager};

const KEYCHAIN_SERVICE: &str = "com.ryantliang.time-entry";
const KEYCHAIN_ACCOUNT: &str = "device-connection";
static CONNECTION_CACHE: OnceLock<Mutex<Option<Connection>>> = OnceLock::new();

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Connection { api_base: String, token: String }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionInfo { configured: bool, api_base: Option<String> }

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Running { task_name: String, task_id: String, started_at: String }
#[derive(Clone, Deserialize)]
struct Task { id: String, name: String, status: String }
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
  let response = request.timeout(Duration::from_secs(15)).send().await.map_err(|error| format!("Cannot reach time service: {error}"))?;
  let status = response.status();
  let value = response.json::<Value>().await.map_err(|_| format!("Time service returned an invalid response ({status})"))?;
  if !status.is_success() {
    return Err(value.get("error").and_then(Value::as_str).unwrap_or("Time service request failed").to_string());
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
  if !api_base.starts_with("https://") && !cfg!(debug_assertions) { return Err("Release builds require an HTTPS API".into()); }
  if !token.starts_with("tt_") || token.len() < 40 { return Err("Invalid device credential".into()); }
  let connection = Connection { api_base: api_base.clone(), token };
  send(&connection, "GET", "/api/profile", None).await?;
  entry()?.set_password(&serde_json::to_string(&connection).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
  cache_connection(Some(connection))?;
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
  let connection = load_connection()?.ok_or("Connect this Mac to the time service in Settings")?;
  send(&connection, &method, &path, body).await
}

fn post(path: String) {
  tauri::async_runtime::spawn(async move {
    if let Ok(Some(connection)) = load_connection() { let _ = send(&connection, "POST", &path, None).await; }
  });
}

fn elapsed(value: &str) -> String {
  let seconds = DateTime::parse_from_rfc3339(value)
    .map(|start| (Utc::now() - start.with_timezone(&Utc)).num_seconds().max(0)).unwrap_or(0);
  format!("{:02}:{:02}:{:02}", seconds / 3600, (seconds % 3600) / 60, seconds % 60)
}

pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_autostart::Builder::new().build())
    .invoke_handler(tauri::generate_handler![api_request, connection_info, configure_connection, clear_connection])
    .setup(|app| {
      let initial = Menu::new(app)?;
      initial.append(&MenuItem::with_id(app, "open", "打开时光", true, None::<&str>)?)?;
      initial.append(&MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?)?;
      let tray = TrayIconBuilder::new()
        .icon(app.default_window_icon().cloned().expect("application icon"))
        .tooltip("时光 · 正在连接").menu(&initial)
        .on_menu_event(|app, event| {
          let value = event.id.as_ref();
          match value {
            "open" => if let Some(window) = app.get_webview_window("main") { let _ = window.show(); let _ = window.set_focus(); },
            "stop" => post("/api/timer/stop".into()),
            "quit" => app.exit(0),
            task if task.starts_with("task:") => post(format!("/api/tasks/{}/start", &task[5..])),
            _ => {}
          }
        }).build(app)?;
      let handle = app.handle().clone();
      tauri::async_runtime::spawn(async move {
        loop {
          let dashboard = match load_connection() {
            Ok(Some(connection)) => send(&connection, "GET", "/api/dashboard", None).await.ok().and_then(|value| serde_json::from_value::<Dashboard>(value).ok()),
            _ => None,
          };
          let menu = Menu::new(&handle)?;
          menu.append(&MenuItem::with_id(&handle, "open", "打开主窗口", true, None::<&str>)?)?;
          menu.append(&PredefinedMenuItem::separator(&handle)?)?;
          if let Some(data) = &dashboard {
            if let Some(running) = &data.running {
              let label = format!("{}  {}", running.task_name, elapsed(&running.started_at));
              menu.append(&MenuItem::with_id(&handle, "current", &label, false, None::<&str>)?)?;
              menu.append(&MenuItem::with_id(&handle, "stop", "停止计时", true, None::<&str>)?)?;
              let _ = tray.set_title(Some(&label)); let _ = tray.set_tooltip(Some(&format!("时光 · {label}")));
            } else {
              menu.append(&MenuItem::with_id(&handle, "idle", "当前未在计时", false, None::<&str>)?)?;
              let _ = tray.set_title(Some("时光")); let _ = tray.set_tooltip(Some("时光 · 未在计时"));
            }
            let recent: Vec<(&Project, &Task)> = data.projects.iter().flat_map(|project|
              project.tasks.iter().filter(|task| task.status == "open").map(move |task| (project, task)))
              .filter(|(_, task)| data.running.as_ref().map(|running| running.task_id.as_str()) != Some(task.id.as_str())).take(5).collect();
            if !recent.is_empty() {
              menu.append(&PredefinedMenuItem::separator(&handle)?)?;
              menu.append(&MenuItem::with_id(&handle, "recent", "最近任务", false, None::<&str>)?)?;
              for (project, task) in recent {
                menu.append(&MenuItem::with_id(&handle, format!("task:{}", task.id), format!("{} · {}", project.name, task.name), true, None::<&str>)?)?;
              }
            }
          } else {
            menu.append(&MenuItem::with_id(&handle, "offline", "工时服务离线或未配置", false, None::<&str>)?)?;
            let _ = tray.set_title(Some("时光 · 离线"));
          }
          menu.append(&PredefinedMenuItem::separator(&handle)?)?;
          menu.append(&MenuItem::with_id(&handle, "quit", "退出", true, None::<&str>)?)?;
          let _ = tray.set_menu(Some(menu));
          tokio::time::sleep(Duration::from_secs(1)).await;
          if handle.webview_windows().is_empty() { break; }
        }
        Ok::<(), tauri::Error>(())
      });
      Ok(())
    })
    .on_window_event(|window, event| if let tauri::WindowEvent::CloseRequested { api, .. } = event { let _ = window.hide(); api.prevent_close(); })
    .run(tauri::generate_context!()).expect("error while running desktop time tracker");
}
