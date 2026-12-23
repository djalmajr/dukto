//! Texts shown by the operating system instead of the web interface.

#[derive(Debug, PartialEq, Eq)]
pub struct NativeText {
    pub open: &'static str,
    pub quit: &'static str,
    /// Title for a transfer that waits for approval.
    pub incoming: &'static str,
    /// Title for a transfer that finished.
    pub received: &'static str,
    /// `{n}` is the item count and `{sender}` the sender's name.
    pub items_one: &'static str,
    pub items_other: &'static str,
    pub another_device: &'static str,
}

const EN: NativeText = NativeText {
    open: "Open Dukto",
    quit: "Quit Dukto",
    incoming: "Incoming transfer",
    received: "Transfer received",
    items_one: "{n} item from {sender}",
    items_other: "{n} items from {sender}",
    another_device: "another device",
};

const PT: NativeText = NativeText {
    open: "Abrir o Dukto",
    quit: "Encerrar o Dukto",
    incoming: "Nova transferência",
    received: "Transferência recebida",
    items_one: "{n} item de {sender}",
    items_other: "{n} itens de {sender}",
    another_device: "outro dispositivo",
};

const ES: NativeText = NativeText {
    open: "Abrir Dukto",
    quit: "Salir de Dukto",
    incoming: "Transferencia entrante",
    received: "Transferencia recibida",
    items_one: "{n} elemento de {sender}",
    items_other: "{n} elementos de {sender}",
    another_device: "otro dispositivo",
};

fn find(language: &str) -> Option<&'static NativeText> {
    match language {
        "en" => Some(&EN),
        "pt" => Some(&PT),
        "es" => Some(&ES),
        _ => None,
    }
}

pub fn is_supported(language: &str) -> bool {
    find(language).is_some()
}

/// Texts for `language`, or the English ones when it is missing or unknown.
pub fn native_text(language: Option<&str>) -> &'static NativeText {
    language.and_then(find).unwrap_or(&EN)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(language: Option<&str>) -> (&'static str, &'static str) {
        let text = native_text(language);
        (text.open, text.quit)
    }

    #[test]
    fn each_language_has_its_own_texts() {
        assert_eq!(texts(Some("en")), ("Open Dukto", "Quit Dukto"));
        assert_eq!(texts(Some("pt")), ("Abrir o Dukto", "Encerrar o Dukto"));
        assert_eq!(texts(Some("es")), ("Abrir Dukto", "Salir de Dukto"));
    }

    /// The notification texts must stay equal to the ones in the interface.
    #[test]
    fn notification_texts_match_the_interface() {
        let locales = [
            ("en", include_str!("../../src/routes/locales/en.json")),
            ("pt", include_str!("../../src/routes/locales/pt.json")),
            ("es", include_str!("../../src/routes/locales/es.json")),
        ];
        for (language, json) in locales {
            let locale: serde_json::Value = serde_json::from_str(json).unwrap();
            let interface = |key: &str| {
                locale[key]
                    .as_str()
                    .unwrap()
                    .replace("{{count}}", "{n}")
                    .replace("{{sender}}", "{sender}")
            };
            let text = native_text(Some(language));
            assert_eq!(text.incoming, interface("incoming"));
            assert_eq!(text.items_one, interface("incomingNotification_one"));
            assert_eq!(text.items_other, interface("incomingNotification_other"));
            assert_eq!(text.another_device, interface("anotherDevice"));
        }
    }

    #[test]
    fn missing_or_unknown_language_falls_back_to_english() {
        for language in [None, Some(""), Some("fr"), Some("PT"), Some("pt-BR")] {
            assert_eq!(texts(language), ("Open Dukto", "Quit Dukto"));
        }
    }
}
