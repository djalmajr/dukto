//! Texts shown by the operating system instead of the web interface.

#[derive(Debug, PartialEq, Eq)]
pub struct NativeText {
    pub open: &'static str,
    pub quit: &'static str,
}

const EN: NativeText = NativeText {
    open: "Open Dukto",
    quit: "Quit Dukto",
};

const PT: NativeText = NativeText {
    open: "Abrir o Dukto",
    quit: "Encerrar o Dukto",
};

const ES: NativeText = NativeText {
    open: "Abrir Dukto",
    quit: "Salir de Dukto",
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

    #[test]
    fn missing_or_unknown_language_falls_back_to_english() {
        for language in [None, Some(""), Some("fr"), Some("PT"), Some("pt-BR")] {
            assert_eq!(texts(language), ("Open Dukto", "Quit Dukto"));
        }
    }
}
