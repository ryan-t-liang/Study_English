use chrono::{DateTime, Utc};
use serde::Deserialize;
use std::time::Duration;
use tauri::{menu::{Menu, MenuItem, PredefinedMenuItem}, tray::TrayIconBuilder, Manager};

const API: &str = "http://127.0.0.1:4318";
const USER: &str = "00000000-0000-4000-8000-000000000001";

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Running { task_name: String, task_id: String, started_at: String }
#[derive(Clone, Deserialize)]
struct Task { id: String, name: String, status: String }
#[derive(Clone, Deserialize)]
struct Project { name: String, tasks: Vec<Task> }
#[derive(Clone, Deserialize)]
struct Dashboard { running: Option<Running>, projects: Vec<Project> }

fn post(path: String) {
  tauri::async_runtime::spawn(async move {
    let _ = reqwest::Client::new().post(format!("{API}{path}"))
      .header("x-time-tracker-user", USER).send().await;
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
    .setup(|app| {
      let initial = Menu::new(app)?;
      initial.append(&MenuItem::with_id(app, "open", "打开时光", true, None::<&str>)?)?;
      initial.append(&MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?)?;
      let tray = TrayIconBuilder::new()
        .icon(app.default_window_icon().cloned().expect("application icon"))
        .tooltip("时光 · 未在计时").menu(&initial)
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
          let dashboard = match reqwest::Client::new().get(format!("{API}/api/dashboard"))
            .header("x-time-tracker-user", USER).send().await {
              Ok(response) => response.json::<Dashboard>().await.ok(), Err(_) => None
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
            menu.append(&MenuItem::with_id(&handle, "offline", "工时服务离线", false, None::<&str>)?)?;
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
