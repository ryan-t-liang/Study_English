use std::time::Duration;
use tauri::{Manager, menu::{Menu, MenuItem, PredefinedMenuItem}, tray::TrayIconBuilder};

pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_autostart::Builder::new().build())
    .setup(|app| {
      let open = MenuItem::with_id(app, "open", "打开时光", true, None::<&str>)?;
      let stop = MenuItem::with_id(app, "stop", "停止当前计时", true, None::<&str>)?;
      let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
      let separator = PredefinedMenuItem::separator(app)?;
      let menu = Menu::with_items(app, &[&open, &stop, &separator, &quit])?;
      let icon = app.default_window_icon().cloned().expect("application icon");
      let tray = TrayIconBuilder::new().icon(icon).tooltip("时光 · 未在计时").menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
          "open" => { if let Some(window) = app.get_webview_window("main") { let _ = window.show(); let _ = window.set_focus(); } },
          "stop" => { tauri::async_runtime::spawn(async { let _ = reqwest::Client::new().post("http://127.0.0.1:4318/api/timer/stop").header("x-time-tracker-user","00000000-0000-4000-8000-000000000001").send().await; }); },
          "quit" => app.exit(0), _ => {}
        }).build(app)?;
      let handle = app.handle().clone();
      tauri::async_runtime::spawn(async move {
        loop {
          let label = match reqwest::Client::new().get("http://127.0.0.1:4318/api/dashboard").header("x-time-tracker-user","00000000-0000-4000-8000-000000000001").send().await {
            Ok(response) => response.json::<serde_json::Value>().await.ok().and_then(|v| v["running"]["taskName"].as_str().map(|s| format!("时光 · {s}"))).unwrap_or_else(||"时光 · 未在计时".into()),
            Err(_) => "时光 · 服务离线".into()
          };
          let _ = tray.set_tooltip(Some(&label));
          let _ = tray.set_title(Some(&label));
          tokio::time::sleep(Duration::from_secs(5)).await;
          if handle.webview_windows().is_empty() { break; }
        }
      });
      Ok(())
    })
    .on_window_event(|window,event| if let tauri::WindowEvent::CloseRequested { api, .. } = event { let _=window.hide(); api.prevent_close(); })
    .run(tauri::generate_context!()).expect("error while running desktop time tracker");
}
