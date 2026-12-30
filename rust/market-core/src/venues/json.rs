//! Allocation-free JSON access for venue payloads.
//!
//! `parse` validates a whole document once. Accessors then rescan the validated
//! slice, so no tree is built for the many fields a venue sends and we ignore.
//! Results match `JSON.parse` followed by the coercions in the TypeScript
//! adapters. Input this reader does not reproduce exactly is reported as
//! [`Defer`] and handed to the TypeScript reference instead of being guessed.

use std::borrow::Cow;

/// Nesting beyond this is deferred. Venue payloads use fewer than ten levels.
const MAX_DEPTH: usize = 64;

/// The TypeScript reference has to interpret this input.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Defer;

enum Stop {
    Invalid,
    TooDeep,
}

/// One validated JSON value without surrounding whitespace.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Json<'a>(&'a str);

/// `Ok(None)` means the text is not JSON.
pub fn parse(text: &str) -> Result<Option<Json<'_>>, Defer> {
    let mut scan = Scanner { text, at: 0 };
    scan.space();
    let start = scan.at;
    match scan.value(0) {
        Ok(()) => {
            let end = scan.at;
            scan.space();
            Ok((scan.at == text.len()).then(|| Json(&text[start..end])))
        }
        Err(Stop::Invalid) => Ok(None),
        Err(Stop::TooDeep) => Err(Defer),
    }
}

impl<'a> Json<'a> {
    fn first(self) -> u8 {
        self.0.as_bytes()[0]
    }

    pub fn is_object(self) -> bool {
        self.first() == b'{'
    }

    pub fn is_array(self) -> bool {
        self.first() == b'['
    }

    pub fn is_null(self) -> bool {
        self.first() == b'n'
    }

    /// Array elements. Empty for every other kind.
    pub fn items(self) -> Items<'a> {
        Items::new(self.0, self.is_array())
    }

    /// Named members in one pass. The last duplicate wins, as in `JSON.parse`.
    /// A value that is not an object has no members.
    pub fn fields<const N: usize>(self, names: [&str; N]) -> [Option<Json<'a>>; N] {
        let mut found = [None; N];
        // A validated object is an alternating run of keys and values.
        let mut run = Items::new(self.0, self.is_object());
        while let (Some(key), Some(value)) = (run.next(), run.next()) {
            let Some(key) = key.text() else { break };
            if let Some(index) = names.iter().position(|name| *name == key) {
                found[index] = Some(value);
            }
        }
        found
    }

    /// Decoded string contents. `None` for every other kind.
    pub fn text(self) -> Option<Cow<'a, str>> {
        let inner = self.0.strip_prefix('"')?.strip_suffix('"')?;
        if !inner.contains('\\') {
            return Some(Cow::Borrowed(inner));
        }
        // UTF-16 units keep escaped surrogate pairs together.
        let mut units = Vec::with_capacity(inner.len());
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c != '\\' {
                units.extend_from_slice(c.encode_utf16(&mut [0; 2]));
                continue;
            }
            units.push(match chars.next()? {
                'b' => 8,
                'f' => 12,
                'n' => 10,
                'r' => 13,
                't' => 9,
                'u' => {
                    let hex = chars.as_str().get(..4)?;
                    chars = chars.as_str()[4..].chars();
                    u16::from_str_radix(hex, 16).ok()?
                }
                other => other as u16,
            });
        }
        Some(Cow::Owned(String::from_utf16_lossy(&units)))
    }

    /// `numberOrNull` in streamProtocols.ts: a finite number or non-empty
    /// numeric string. Other kinds are absent.
    pub fn number(self) -> Result<Option<f64>, Defer> {
        let value = match self.first() {
            b'"' => match self.text() {
                Some(text) if !text.is_empty() => js_number(&text)?,
                _ => None,
            },
            b'-' | b'0'..=b'9' => self.0.parse().ok(),
            _ => None,
        };
        Ok(value.filter(|value| value.is_finite()))
    }

    /// `number` in the REST adapters also coerces booleans and containers.
    /// No venue sends those, so leave their JavaScript rules to JavaScript.
    pub fn coerced_number(self) -> Result<Option<f64>, Defer> {
        match self.first() {
            b't' | b'f' | b'[' | b'{' => Err(Defer),
            _ => self.number(),
        }
    }

    /// A literal finite JSON number, for fields printed back with `String()`.
    pub fn literal_number(self) -> Result<f64, Defer> {
        match self.first() {
            b'"' => Err(Defer),
            _ => self.number()?.ok_or(Defer),
        }
    }
}

/// JavaScript `Number(string)` for a non-empty string. `None` is NaN.
fn js_number(text: &str) -> Result<Option<f64>, Defer> {
    // White_Space includes U+0085, JavaScript whitespace has U+FEFF instead.
    let text = text.trim_matches(|c: char| c == '\u{feff}' || c.is_whitespace() && c != '\u{85}');
    let bytes = text.as_bytes();
    if bytes.is_empty() {
        return Ok(Some(0.0));
    }
    if bytes[0] == b'0'
        && bytes.len() > 1
        && bytes[1].is_ascii_alphabetic()
        && bytes[1] | 32 != b'e'
    {
        return Err(Defer); // Radix literal, or not a number at all.
    }
    // Rust also accepts inf and nan spellings. Callers drop non-finite values.
    Ok(text.parse().ok())
}

pub struct Items<'a> {
    scan: Scanner<'a>,
    open: bool,
}

impl<'a> Items<'a> {
    fn new(text: &'a str, open: bool) -> Self {
        Items {
            scan: Scanner { text, at: 1 },
            open,
        }
    }
}

impl<'a> Iterator for Items<'a> {
    type Item = Json<'a>;

    fn next(&mut self) -> Option<Json<'a>> {
        if !self.open {
            return None;
        }
        // Validation already checked the separators.
        while let Some(b' ' | b'\t' | b'\n' | b'\r' | b',' | b':') = self.scan.peek() {
            self.scan.at += 1;
        }
        let start = self.scan.at;
        self.open =
            !matches!(self.scan.peek(), None | Some(b']' | b'}')) && self.scan.value(0).is_ok();
        self.open
            .then(|| Json(&self.scan.text[start..self.scan.at]))
    }
}

struct Scanner<'a> {
    text: &'a str,
    at: usize,
}

impl Scanner<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.at).copied()
    }

    fn eat(&mut self, byte: u8) -> bool {
        let matched = self.peek() == Some(byte);
        self.at += usize::from(matched);
        matched
    }

    fn space(&mut self) {
        while let Some(b' ' | b'\t' | b'\n' | b'\r') = self.peek() {
            self.at += 1;
        }
    }

    fn value(&mut self, depth: usize) -> Result<(), Stop> {
        match self.peek() {
            Some(b'"') => self.string(),
            Some(b'{') => self.container(b'}', depth),
            Some(b'[') => self.container(b']', depth),
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(b't') => self.word("true"),
            Some(b'f') => self.word("false"),
            Some(b'n') => self.word("null"),
            _ => Err(Stop::Invalid),
        }
    }

    fn container(&mut self, close: u8, depth: usize) -> Result<(), Stop> {
        if depth == MAX_DEPTH {
            return Err(Stop::TooDeep);
        }
        self.at += 1;
        self.space();
        if self.eat(close) {
            return Ok(());
        }
        loop {
            if close == b'}' {
                if self.peek() != Some(b'"') {
                    return Err(Stop::Invalid);
                }
                self.string()?;
                self.space();
                if !self.eat(b':') {
                    return Err(Stop::Invalid);
                }
                self.space();
            }
            self.value(depth + 1)?;
            self.space();
            if self.eat(close) {
                return Ok(());
            }
            if !self.eat(b',') {
                return Err(Stop::Invalid);
            }
            self.space();
        }
    }

    fn string(&mut self) -> Result<(), Stop> {
        self.at += 1;
        loop {
            let byte = self.peek().ok_or(Stop::Invalid)?;
            self.at += 1;
            match byte {
                b'"' => return Ok(()),
                0..=0x1f => return Err(Stop::Invalid),
                b'\\' => {
                    let escape = self.peek().ok_or(Stop::Invalid)?;
                    self.at += 1;
                    match escape {
                        b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't' => {}
                        b'u' => {
                            for _ in 0..4 {
                                if !self.peek().is_some_and(|b| b.is_ascii_hexdigit()) {
                                    return Err(Stop::Invalid);
                                }
                                self.at += 1;
                            }
                        }
                        _ => return Err(Stop::Invalid),
                    }
                }
                _ => {}
            }
        }
    }

    fn digits(&mut self) -> Result<(), Stop> {
        let start = self.at;
        while self.peek().is_some_and(|b| b.is_ascii_digit()) {
            self.at += 1;
        }
        if self.at == start {
            Err(Stop::Invalid)
        } else {
            Ok(())
        }
    }

    fn number(&mut self) -> Result<(), Stop> {
        self.eat(b'-');
        if !self.eat(b'0') {
            self.digits()?;
        }
        if self.eat(b'.') {
            self.digits()?;
        }
        if self.eat(b'e') || self.eat(b'E') {
            if !self.eat(b'+') {
                self.eat(b'-');
            }
            self.digits()?;
        }
        Ok(())
    }

    fn word(&mut self, word: &str) -> Result<(), Stop> {
        if !self.text.as_bytes()[self.at..].starts_with(word.as_bytes()) {
            return Err(Stop::Invalid);
        }
        self.at += word.len();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root(text: &str) -> Json<'_> {
        parse(text).unwrap().unwrap()
    }

    #[test]
    fn rejects_what_json_parse_rejects() {
        for text in [
            "",
            " ",
            "pong",
            "{",
            "[1,]",
            "{\"a\":1,}",
            "{a:1}",
            "01",
            "1.",
            ".5",
            "+1",
            "-",
            "1e",
            "\"\\x\"",
            "\"\\u12g4\"",
            "\"\n\"",
            "\"open",
            "nul",
            "{\"a\" 1}",
            "[1 2]",
            "1 2",
            "\u{feff}1",
        ] {
            assert_eq!(parse(text), Ok(None), "{text:?}");
        }
        for text in [
            "{}",
            " [ ] ",
            "-0.5e-3",
            "\"\\ud83d\\ude00\"",
            "{\"a\":[{\"b\":null}]}",
        ] {
            assert!(parse(text).unwrap().is_some(), "{text:?}");
        }
        let nested = |n| "[".repeat(n) + &"]".repeat(n);
        assert!(parse(&nested(MAX_DEPTH)).unwrap().is_some());
        assert_eq!(parse(&nested(MAX_DEPTH + 1)), Err(Defer));
    }

    #[test]
    fn reads_members_like_javascript() {
        let value = root(r#" {"a":"x","\u0061":"y","b":[1,"2",{"c":"\ud83d\ude00\n"}],"d":null} "#);
        let [a, b, d, missing] = value.fields(["a", "b", "d", "missing"]);
        assert_eq!(a.unwrap().text().unwrap(), "y");
        assert!(d.unwrap().is_null() && missing.is_none());
        let items: Vec<_> = b.unwrap().items().collect();
        assert_eq!(items.len(), 3);
        assert_eq!(
            items[2].fields(["c"])[0].unwrap().text().unwrap(),
            "\u{1f600}\n"
        );
        assert_eq!(root("[1]").fields(["a"]), [None]);
        assert_eq!(root("{\"a\":1}").items().count(), 0);
    }

    #[test]
    fn coerces_numbers_like_javascript() {
        for (text, expected) in [
            ("60000.1", Some(60000.1)),
            ("\"60000.1\"", Some(60000.1)),
            ("\" 5\\u00a0\"", Some(5.0)),
            ("\"\"", None),
            ("\"  \"", Some(0.0)),
            ("\"1e400\"", None),
            ("1e400", None),
            ("\"Infinity\"", None),
            ("\"nan\"", None),
            ("\"1_0\"", None),
            ("\"0e1\"", Some(0.0)),
            ("\".5\"", Some(0.5)),
            ("\"5.\"", Some(5.0)),
            ("null", None),
            ("true", None),
            ("[1]", None),
            ("0", Some(0.0)),
        ] {
            assert_eq!(root(text).number(), Ok(expected), "{text}");
        }
        assert_eq!(root("\"0x10\"").number(), Err(Defer));
        assert_eq!(root("true").coerced_number(), Err(Defer));
        assert_eq!(root("null").coerced_number(), Ok(None));
        assert_eq!(root("\"7\"").literal_number(), Err(Defer));
        assert_eq!(root("7").literal_number(), Ok(7.0));
    }
}
