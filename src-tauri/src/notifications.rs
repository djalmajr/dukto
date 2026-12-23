//! System notifications for incoming and received transfers.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::plugin::PermissionState;
use tauri::{AppHandle, Manager, RunEvent, Runtime, WindowEvent};
use tauri_plugin_notification::Notification;

use crate::native_text::native_text;
use crate::state::app_state::AppState;
use crate::state::device::DeviceIdentity;

const MAIN_WINDOW: &str = "main";
const MAX_NAME_CHARS: usize = 64;

/// Focus reported by the event loop. Android has no way to ask for it.
static FOCUSED: AtomicBool = AtomicBool::new(true);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotificationKind {
    Incoming,
    Received,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub title: String,
    pub body: String,
}

pub fn should_notify(enabled: bool, focused: bool) -> bool {
    enabled && !focused
}

/// Invisible characters that can reorder the text around them.
fn is_direction_mark(character: char) -> bool {
    matches!(
        character,
        '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
    )
}

/// Make a name from the network safe to show on one short line.
fn clean_name(name: &str) -> String {
    let single_line: String = name
        .chars()
        .filter(|character| !is_direction_mark(*character))
        .map(|character| match character {
            // Unicode line and paragraph separators are not control characters.
            '\u{2028}' | '\u{2029}' => ' ',
            character if character.is_control() => ' ',
            character => character,
        })
        .collect();
    single_line.trim().to_owned()
}

fn shorten(name: &str) -> String {
    name.chars().take(MAX_NAME_CHARS).collect()
}

fn without_local_suffix(hostname: &str) -> &str {
    let name = hostname.strip_suffix('.').unwrap_or(hostname);
    match name.char_indices().rev().nth(5) {
        Some((start, _)) if name[start..].eq_ignore_ascii_case(".local") => &name[..start],
        _ => hostname,
    }
}

/// The name the sender chose for itself. It is a label, not a verified identity.
fn sender_label(sender: Option<&DeviceIdentity>) -> Option<String> {
    let sender = sender?;
    let display_name = shorten(&clean_name(&sender.display_name));
    let hostname = shorten(without_local_suffix(&clean_name(&sender.hostname)));
    match (display_name.is_empty(), hostname.is_empty()) {
        (false, false) => Some(format!("{display_name}@{hostname}")),
        (false, true) => Some(display_name),
        (true, false) => Some(hostname),
        (true, true) => None,
    }
}

pub fn message(
    kind: NotificationKind,
    language: Option<&str>,
    item_count: u32,
    sender: Option<&DeviceIdentity>,
) -> Message {
    let texts = native_text(language);
    let title = match kind {
        NotificationKind::Incoming => texts.incoming,
        NotificationKind::Received => texts.received,
    };
    let body = if item_count == 1 {
        texts.items_one
    } else {
        texts.items_other
    };
    let sender = sender_label(sender).unwrap_or_else(|| texts.another_device.to_owned());
    Message {
        title: title.to_owned(),
        // The sender goes last, so that its name is never read as a template.
        body: body
            .replace("{n}", &item_count.to_string())
            .replace("{sender}", &sender),
    }
}

/// Linux desktops may read the body as markup.
fn escape_markup(body: &str) -> String {
    body.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Notify on a separate thread, so that a slow or failing notification never
/// affects the transfer.
pub fn notify<R: Runtime>(
    app: &AppHandle<R>,
    kind: NotificationKind,
    item_count: u32,
    sender: Option<DeviceIdentity>,
) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let settings = app.state::<AppState>().get_settings();
        if !should_notify(settings.notifications, is_focused(&app)) {
            return;
        }
        let message = message(
            kind,
            settings.language.as_deref(),
            item_count,
            sender.as_ref(),
        );
        if let Err(error) = show(&app, message) {
            tracing::warn!(%error, ?kind, "Could not show the notification");
        }
    });
}

fn show<R: Runtime>(app: &AppHandle<R>, mut message: Message) -> Result<(), String> {
    if cfg!(target_os = "linux") {
        message.body = escape_markup(&message.body);
    }
    #[cfg(test)]
    if let Some(sink) = app.try_state::<test_support::Sink>() {
        return (sink.0)(message);
    }
    notification(app)?
        .builder()
        .title(message.title)
        .body(message.body)
        .show()
        .map_err(|error| error.to_string())
}

fn notification<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<tauri::State<'_, Notification<R>>, String> {
    app.try_state::<Notification<R>>()
        .ok_or_else(|| "notifications are not available".to_owned())
}

fn is_focused<R: Runtime>(app: &AppHandle<R>) -> bool {
    if cfg!(target_os = "android") {
        return FOCUSED.load(Ordering::SeqCst);
    }
    app.get_webview_window(MAIN_WINDOW)
        .is_some_and(|window| window.is_focused().unwrap_or(false))
}

fn focus_change(event: &RunEvent) -> Option<bool> {
    match event {
        RunEvent::WindowEvent { label, event, .. } if label == MAIN_WINDOW => match event {
            WindowEvent::Focused(focused) => Some(*focused),
            #[cfg(target_os = "android")]
            WindowEvent::Suspended => Some(false),
            _ => None,
        },
        _ => None,
    }
}

pub fn handle_run_event(event: &RunEvent) {
    if let Some(focused) = focus_change(event) {
        FOCUSED.store(focused, Ordering::SeqCst);
    }
}

fn permission_name(state: PermissionState) -> &'static str {
    match state {
        PermissionState::Granted => "granted",
        PermissionState::Denied => "denied",
        PermissionState::Prompt | PermissionState::PromptWithRationale => "prompt",
    }
}

/// Blocks on mobile until the system answers. Never call it on the main thread.
pub fn permission<R: Runtime>(app: &AppHandle<R>) -> Result<String, String> {
    notification(app)?
        .permission_state()
        .map(|state| permission_name(state).to_owned())
        .map_err(|error| error.to_string())
}

/// Blocks on mobile until the user answers. Never call it on the main thread.
pub fn request_permission<R: Runtime>(app: &AppHandle<R>) -> Result<String, String> {
    notification(app)?
        .request_permission()
        .map(|state| permission_name(state).to_owned())
        .map_err(|error| error.to_string())
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::Message;

    type Deliver = dyn Fn(Message) -> Result<(), String> + Send + Sync;

    /// Managed by a test app to receive messages instead of the system.
    pub(crate) struct Sink(pub(crate) Box<Deliver>);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(display_name: &str, hostname: &str) -> DeviceIdentity {
        DeviceIdentity {
            device_id: "id".into(),
            display_name: display_name.into(),
            hostname: hostname.into(),
            platform: "linux".into(),
        }
    }

    fn body(item_count: u32, sender: Option<&DeviceIdentity>) -> String {
        message(NotificationKind::Incoming, Some("en"), item_count, sender).body
    }

    #[test]
    fn notifies_only_when_enabled_and_not_focused() {
        assert!(should_notify(true, false));
        assert!(!should_notify(true, true));
        assert!(!should_notify(false, false));
        assert!(!should_notify(false, true));
    }

    #[test]
    fn title_follows_the_kind_and_the_language() {
        let title = |kind, language| message(kind, language, 1, None).title;
        use NotificationKind::{Incoming, Received};
        assert_eq!(title(Incoming, None), "Incoming transfer");
        assert_eq!(title(Received, None), "Transfer received");
        assert_eq!(title(Incoming, Some("pt")), "Nova transferência");
        assert_eq!(title(Received, Some("pt")), "Transferência recebida");
        assert_eq!(title(Incoming, Some("es")), "Transferencia entrante");
        assert_eq!(title(Received, Some("es")), "Transferencia recibida");
    }

    #[test]
    fn body_uses_the_singular_only_for_one_item() {
        let sender = device("Ana", "lab");
        assert_eq!(body(0, Some(&sender)), "0 items from Ana@lab");
        assert_eq!(body(1, Some(&sender)), "1 item from Ana@lab");
        assert_eq!(body(2, Some(&sender)), "2 items from Ana@lab");
        assert_eq!(
            message(NotificationKind::Received, Some("pt"), 3, Some(&sender)).body,
            "3 itens de Ana@lab"
        );
    }

    #[test]
    fn missing_sender_names_are_left_out() {
        assert_eq!(body(1, None), "1 item from another device");
        assert_eq!(
            message(NotificationKind::Incoming, Some("pt"), 1, None).body,
            "1 item de outro dispositivo"
        );
        assert_eq!(body(1, Some(&device("Ana", ""))), "1 item from Ana");
        assert_eq!(body(1, Some(&device("Ana", " \n"))), "1 item from Ana");
        assert_eq!(body(1, Some(&device("", "lab"))), "1 item from lab");
        assert_eq!(
            body(1, Some(&device("\t", ""))),
            "1 item from another device"
        );
    }

    #[test]
    fn local_suffix_is_removed_from_the_hostname() {
        for hostname in ["lab.local", "lab.local.", "lab.LOCAL", "lab.local\n"] {
            assert_eq!(
                body(1, Some(&device("Ana", hostname))),
                "1 item from Ana@lab"
            );
        }
        for hostname in ["lab.localhost", "local", "é.locál"] {
            assert_eq!(
                body(1, Some(&device("Ana", hostname))),
                format!("1 item from Ana@{hostname}")
            );
        }
    }

    #[test]
    fn control_characters_in_names_become_spaces() {
        let sender = device("An\r\na\0B\u{7f}\u{85}C\u{2028}D\u{2029}E\u{1b}", "la\nb");
        assert_eq!(body(1, Some(&sender)), "1 item from An  a B  C D E@la b");
    }

    #[test]
    fn direction_marks_are_removed_from_names() {
        let marks = [
            '\u{061c}', '\u{200e}', '\u{200f}', '\u{202a}', '\u{202b}', '\u{202c}', '\u{202d}',
            '\u{202e}', '\u{2066}', '\u{2067}', '\u{2068}', '\u{2069}',
        ];
        for mark in marks {
            let sender = device(
                &format!("{mark}A{mark}na"),
                &format!("lab.lo{mark}cal{mark}"),
            );
            assert_eq!(
                body(1, Some(&sender)),
                "1 item from Ana@lab",
                "U+{:04X}",
                u32::from(mark)
            );
        }
        let only_marks: String = marks.iter().collect();
        assert_eq!(
            body(1, Some(&device(&only_marks, &only_marks))),
            "1 item from another device"
        );
        // Neighbors of the removed ranges stay.
        let sender = device("a\u{200d}\u{2010}\u{202f}\u{2065}\u{206a}b", "");
        assert_eq!(
            body(1, Some(&sender)),
            "1 item from a\u{200d}\u{2010}\u{202f}\u{2065}\u{206a}b"
        );
    }

    #[test]
    fn names_are_cut_after_direction_marks_are_removed() {
        let sender = device(&"\u{202e}a".repeat(100), "");
        assert_eq!(
            body(1, Some(&sender)),
            format!("1 item from {}", "a".repeat(64))
        );
    }

    #[test]
    fn markup_is_escaped_once() {
        assert_eq!(
            escape_markup("1 item from <b>A & B</b>@lab"),
            "1 item from &lt;b&gt;A &amp; B&lt;/b&gt;@lab"
        );
        assert_eq!(escape_markup("&lt;b&gt;"), "&amp;lt;b&amp;gt;");
        assert_eq!(escape_markup("Ana@lab"), "Ana@lab");
    }

    #[test]
    fn long_names_are_cut_to_64_characters_each() {
        let sender = device(&"é".repeat(5000), &format!("{}.local", "h".repeat(5000)));
        assert_eq!(
            body(1, Some(&sender)),
            format!("1 item from {}@{}", "é".repeat(64), "h".repeat(64))
        );
        let exact = device(&"a".repeat(64), &format!("{}.local", "h".repeat(64)));
        assert_eq!(
            body(1, Some(&exact)),
            format!("1 item from {}@{}", "a".repeat(64), "h".repeat(64))
        );
    }

    #[test]
    fn names_are_never_read_as_templates() {
        let sender = device("{n} {sender}", "{sender}");
        assert_eq!(body(7, Some(&sender)), "7 items from {n} {sender}@{sender}");
    }

    #[test]
    fn permission_states_have_three_names() {
        assert_eq!(permission_name(PermissionState::Granted), "granted");
        assert_eq!(permission_name(PermissionState::Denied), "denied");
        assert_eq!(permission_name(PermissionState::Prompt), "prompt");
        assert_eq!(
            permission_name(PermissionState::PromptWithRationale),
            "prompt"
        );
    }
}
