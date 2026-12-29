//! The private data guard. Before text goes to an AI outside this computer or office, phone numbers, account numbers,
//! emails and the user's own list of words become labels such as [phone 1]. The answer gets the real ones back.
use std::collections::HashMap;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

static FIND: LazyLock<Vec<(&str, Regex)>> = LazyLock::new(|| {
    [
        ("email", r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"),
        ("phone", r"(?:\+?88)?01[3-9]\d{2}[- ]?\d{6}|(?:\+?৮৮)?০১[৩-৯][০-৯]{2}[- ]?[০-৯]{6}|\+[1-9]\d{0,2}[ -]?(?:\d[ -]?){8,11}\d"),
        ("number", r"\b(?:\d{4}[ -]){3}\d{1,7}\b|\b\d{10,19}\b|[০-৯]{10,19}"),
    ].map(|(k, r)| (k, Regex::new(r).unwrap())).into()
});

#[derive(Default)]
pub struct Guard {
    words: Vec<Regex>,
    labels: HashMap<String, String>, // real -> label
    real: Vec<(String, String)>,     // label -> real
    count: HashMap<String, usize>,
}

impl Guard {
    pub fn new(words: &Value) -> Self {
        let words = words.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::trim).filter(|w| w.chars().count() > 1);
        Guard { words: words.filter_map(|w| Regex::new(&format!("(?i){}", regex::escape(w))).ok()).collect(), ..Default::default() }
    }

    fn label(&mut self, kind: &str, found: &str) -> String {
        let key = found.to_lowercase();
        if let Some(l) = self.labels.get(&key) {
            return l.clone();
        }
        let n = self.count.entry(kind.into()).or_default();
        *n += 1;
        let label = format!("[{kind} {n}]");
        self.labels.insert(key, label.clone());
        self.real.push((label.clone(), found.into()));
        label
    }

    pub fn hide(&mut self, text: &str) -> String {
        let mut out = text.to_string();
        let finders: Vec<(&str, Regex)> = self.words.iter().map(|r| ("name", r.clone())).chain(FIND.iter().map(|(k, r)| (*k, r.clone()))).collect();
        for (kind, find) in finders {
            if find.is_match(&out) {
                out = find.replace_all(&out.clone(), |c: &regex::Captures| self.label(kind, &c[0])).into_owned();
            }
        }
        out
    }

    pub fn show(&self, text: &str) -> String {
        if !text.contains('[') {
            return text.into();
        }
        self.real.iter().fold(text.to_string(), |t, (label, real)| t.replace(label, real))
    }

    /// The real words in every text of a tool call.
    pub fn show_all(&self, v: &mut Value) {
        match v {
            Value::String(s) => *s = self.show(s),
            Value::Array(a) => a.iter_mut().for_each(|x| self.show_all(x)),
            Value::Object(o) => o.values_mut().for_each(|x| self.show_all(x)),
            _ => {}
        }
    }

    pub fn found(&self) -> usize {
        self.real.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn hides_and_brings_back() {
        let mut g = Guard::new(&json!(["Karim Traders"]));
        let text = "Call karim traders on 01700-000000 or ০১৭০০০০০০০০ about account 1234567890123, a.b@mail.com. Due 28-12-2026, ৳86,250. Again 01700-000000.";
        let sent = g.hide(text);
        assert_eq!(sent, "Call [name 1] on [phone 1] or [phone 2] about account [number 1], [email 1]. Due 28-12-2026, ৳86,250. Again [phone 1].");
        assert_eq!(g.show(&sent), text);
        let mut v = json!({"a": ["to [email 1]"]});
        g.show_all(&mut v);
        assert_eq!(v, json!({"a": ["to a.b@mail.com"]}));
    }
}
