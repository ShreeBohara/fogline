//! A typed prediction must be one literal value, written the way a test writes
//! an expected result: a number, a string, a list and so on. Names, calls and
//! operators are refused, or `total(2)` would pass a test of `total(2)` without
//! predicting anything. The project's own test still decides whether the value
//! is right. This check only keeps the answer a value.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Syntax {
    Python,
    JavaScript,
}

/// A hidden value longer than this is not offered for typing.
pub const MAX_HIDDEN_CHARS: usize = 120;
const MAX_TYPED_BYTES: usize = 400;
const MAX_DEPTH: usize = 16;

impl Syntax {
    fn refusal(self) -> &'static str {
        match self {
            Self::Python => {
                "Type one Python value on one line, such as 3, 'text', [1, 2] or {'a': 1}. Names, calls and operators are not accepted."
            }
            Self::JavaScript => {
                "Type one JavaScript value on one line, such as 3, 'text', [1, 2] or { a: 1 }. Names, calls and operators are not accepted."
            }
        }
    }
}

/// Direction marks and other invisible controls can make code read
/// differently from how it runs, so a typed value may not contain them.
pub(crate) fn is_hidden_control(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}' | '\u{2029}'
                | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
        )
}

/// Values a person could type without reading the code, which a prediction
/// never hides: the ones tests expect most often, every whole number from -9
/// to 9, and a string that holds one of them, such as "0", "null" or "3".
///
/// Small numbers are mostly counts and lengths, which a test builds by hand
/// and a learner can count on screen. With 0, 1 and -1 never hidden, a hidden
/// count is at least 2, which makes 2 the first guess. Below 10 covers every
/// single digit; a larger count can still be found by counting.
pub fn guessable(text: &str) -> bool {
    let compact: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let common = |value: &str| {
        matches!(
            value,
            "True"
                | "False"
                | "true"
                | "false"
                | "None"
                | "null"
                | "undefined"
                | "NaN"
                | "[]"
                | "()"
                | "{}"
        ) || small_integer(value)
    };
    common(&compact)
        || string_content(&compact).is_some_and(|inner| {
            inner.is_empty()
                || common(inner)
                || ["true", "false", "none", "null", "undefined", "nan"]
                    .iter()
                    .any(|word| inner.eq_ignore_ascii_case(word))
        })
}

/// A whole number from -9 to 9, written any way a number can be: 3, -3,
/// 3.0, 0x3 or 3e0.
fn small_integer(text: &str) -> bool {
    let digits = text.strip_prefix(['-', '+']).unwrap_or(text);
    let chars: Vec<char> = digits.chars().collect();
    number_at(&chars, 0).is_some_and(|(value, width)| {
        width == chars.len() && value.fract() == 0.0 && value.abs() < 10.0
    })
}

/// The text between the quotes of a string literal written without spaces,
/// after any b, r or u prefix: `0` for '0', and `` for b"".
fn string_content(compact: &str) -> Option<&str> {
    let body = compact.trim_start_matches(['b', 'B', 'r', 'R', 'u', 'U']);
    let quote = body
        .chars()
        .next()
        .filter(|c| matches!(c, '\'' | '"' | '`'))?;
    let width = if body.starts_with(&quote.to_string().repeat(3)) && body.len() >= 6 {
        3
    } else {
        1
    };
    (body.len() >= 2 * width && body.ends_with(quote)).then(|| &body[width..body.len() - width])
}

/// Whether a hidden value can be copied from the screen instead of predicted:
/// the text of every string in it and every number in it appears in one of
/// the texts shown, as whole words. A value made only of keywords such as
/// None has nothing to copy and counts as shown, being guessable anyway.
/// Answers that take reasoning about what is shown are not detected, such
/// as the month at index 6 of a calendar that starts in "2026-01".
pub fn on_screen(hidden: &str, texts: &[&str]) -> bool {
    let texts: Vec<Vec<char>> = texts.iter().map(|t| t.chars().collect()).collect();
    let numbers: Vec<f64> = texts.iter().flat_map(|t| numbers(t)).collect();
    atoms(hidden).into_iter().all(|atom| match atom {
        Atom::Text(text) => {
            let needle: Vec<char> = text.trim().chars().collect();
            needle.is_empty() || texts.iter().any(|hay| mentions(hay, &needle))
        }
        Atom::Number(value) => numbers.contains(&value),
    })
}

/// The parts of a value a person would copy: the text of each string, each
/// object key written as a name, and each number without its sign.
enum Atom {
    Text(String),
    Number(f64),
}

fn atoms(literal: &str) -> Vec<Atom> {
    let chars: Vec<char> = literal.chars().collect();
    let mut atoms = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if matches!(c, '\'' | '"' | '`') {
            let width = if chars[i..].starts_with(&[c, c, c]) {
                3
            } else {
                1
            };
            let closes =
                |at: usize| chars[at..].iter().take(width).filter(|&&q| q == c).count() == width;
            let mut text = String::new();
            i += width;
            while i < chars.len() {
                if chars[i] == '\\' {
                    text.extend(chars[i..(i + 2).min(chars.len())].iter());
                    i += 2;
                } else if closes(i) {
                    i += width;
                    break;
                } else {
                    text.push(chars[i]);
                    i += 1;
                }
            }
            atoms.push(Atom::Text(text));
        } else if let Some((value, width)) = number_at(&chars, i) {
            atoms.push(Atom::Number(value));
            i += width;
        } else if c.is_alphanumeric() || c == '_' || c == '$' {
            let start = i;
            while chars
                .get(i)
                .is_some_and(|&c| c.is_alphanumeric() || c == '_' || c == '$')
            {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            let mut after = i;
            while chars.get(after) == Some(&' ') {
                after += 1;
            }
            // A JavaScript key such as `{ name: 1 }` is text to type. Other
            // words are keywords or string prefixes.
            let keyword = matches!(
                word.as_str(),
                "True"
                    | "False"
                    | "None"
                    | "true"
                    | "false"
                    | "null"
                    | "undefined"
                    | "NaN"
                    | "Infinity"
            );
            if chars.get(after) == Some(&':') && !keyword {
                atoms.push(Atom::Text(word));
            }
        } else {
            i += 1;
        }
    }
    atoms
}

/// Every number written in `text`, as whole tokens: the 100 in `"100"` or in
/// `test_100_items`, but not the 5 in `md5`.
fn numbers(text: &[char]) -> Vec<f64> {
    let mut found = Vec::new();
    let mut i = 0;
    while i < text.len() {
        if let Some((value, width)) = number_at(text, i) {
            found.push(value);
            i += width;
        } else {
            i += 1;
        }
    }
    found
}

/// A number starting at `at` and how many characters it takes: decimal with
/// an optional fraction and exponent, or a 0x, 0o or 0b integer. A sign is
/// not part of it, and underscores between digits are ignored.
fn number_at(chars: &[char], at: usize) -> Option<(f64, usize)> {
    let first = *chars.get(at)?;
    let starts = first.is_ascii_digit()
        || (first == '.' && chars.get(at + 1).is_some_and(char::is_ascii_digit));
    let joined = at > 0 && (chars[at - 1].is_alphanumeric() || chars[at - 1] == '.');
    if !starts || joined {
        return None;
    }
    let digits_from = |from: usize, radix: u32| {
        let mut end = from;
        while chars
            .get(end)
            .is_some_and(|c| c.is_digit(radix) || *c == '_')
        {
            end += 1;
        }
        end
    };
    let radix = match chars.get(at + 1).map(char::to_ascii_lowercase) {
        Some('x') if first == '0' => 16,
        Some('o') if first == '0' => 8,
        Some('b') if first == '0' => 2,
        _ => 10,
    };
    if radix != 10 {
        let end = digits_from(at + 2, radix);
        let digits: String = chars[at + 2..end].iter().filter(|&&c| c != '_').collect();
        if let Ok(value) = u128::from_str_radix(&digits, radix) {
            return Some((value as f64, end - at));
        }
        return Some((0.0, 1));
    }
    let mut end = digits_from(at, 10);
    if chars.get(end) == Some(&'.') && chars.get(end + 1).is_some_and(char::is_ascii_digit) {
        end = digits_from(end + 1, 10);
    }
    if matches!(chars.get(end), Some('e' | 'E')) {
        let sign = usize::from(matches!(chars.get(end + 1), Some('+' | '-')));
        if chars.get(end + 1 + sign).is_some_and(char::is_ascii_digit) {
            end = digits_from(end + 1 + sign, 10);
        }
    }
    let text: String = chars[at..end].iter().filter(|&&c| c != '_').collect();
    text.parse().ok().map(|value| (value, end - at))
}

/// Whether `needle` appears in `hay` as whole words, not inside a longer one.
/// Words also end at an underscore and where lower case turns upper, as in
/// `returnsHollowShell`. Case is ignored, and an underscore matches a space.
fn mentions(hay: &[char], needle: &[char]) -> bool {
    let fold = |c: char| {
        if c == '_' {
            ' '
        } else {
            c.to_lowercase().next().unwrap_or(c)
        }
    };
    let edge = |i: usize| {
        i == 0
            || i == hay.len()
            || !hay[i - 1].is_alphanumeric()
            || !hay[i].is_alphanumeric()
            || (hay[i - 1].is_lowercase() && hay[i].is_uppercase())
    };
    let (Some(first), Some(last)) = (needle.first(), needle.last()) else {
        return true;
    };
    if needle.len() > hay.len() {
        return false;
    }
    (0..=hay.len() - needle.len()).any(|at| {
        (!first.is_alphanumeric() || edge(at))
            && (!last.is_alphanumeric() || edge(at + needle.len()))
            && hay[at..at + needle.len()]
                .iter()
                .zip(needle)
                .all(|(&h, &n)| fold(h) == fold(n))
    })
}

pub fn check(text: &str, syntax: Syntax) -> Result<(), &'static str> {
    if text.trim().is_empty() || text.len() > MAX_TYPED_BYTES || text.chars().any(is_hidden_control)
    {
        return Err(syntax.refusal());
    }
    let mut parser = Parser {
        bytes: text.as_bytes(),
        at: 0,
        syntax,
    };
    let whole = parser.value(0).is_some() && {
        parser.space();
        parser.at == parser.bytes.len()
    };
    if whole { Ok(()) } else { Err(syntax.refusal()) }
}

/// A small recursive-descent reader over bytes. Outside string literals the
/// accepted grammar is ASCII, so multi-byte characters can only sit inside
/// strings, where any byte other than the closing quote is content.
struct Parser<'a> {
    bytes: &'a [u8],
    at: usize,
    syntax: Syntax,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.at).copied()
    }

    fn eat(&mut self, byte: u8) -> bool {
        let found = self.peek() == Some(byte);
        if found {
            self.at += 1;
        }
        found
    }

    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t')) {
            self.at += 1;
        }
    }

    fn word(&mut self) -> &str {
        let start = self.at;
        while self
            .peek()
            .is_some_and(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'$')
        {
            self.at += 1;
        }
        std::str::from_utf8(&self.bytes[start..self.at]).unwrap_or("")
    }

    fn value(&mut self, depth: usize) -> Option<()> {
        if depth > MAX_DEPTH {
            return None;
        }
        self.space();
        match self.peek()? {
            b'[' => {
                self.at += 1;
                self.items(b']', depth, |p, d| p.value(d))
            }
            b'(' if self.syntax == Syntax::Python => {
                self.at += 1;
                self.items(b')', depth, |p, d| p.value(d))
            }
            b'{' => {
                self.at += 1;
                self.braces(depth)
            }
            b'\'' | b'"' => self.strings(),
            b'-' | b'+' => {
                self.at += 1;
                self.space();
                if self.syntax == Syntax::JavaScript
                    && self.bytes[self.at..].starts_with(b"Infinity")
                {
                    self.at += "Infinity".len();
                    return self.boundary();
                }
                self.number()
            }
            b'0'..=b'9' | b'.' => self.number(),
            _ => {
                let start = self.at;
                let word = self.word().to_owned();
                if self.syntax == Syntax::Python
                    && matches!(self.peek(), Some(b'\'' | b'"'))
                    && matches!(
                        word.to_ascii_lowercase().as_str(),
                        "r" | "u" | "b" | "br" | "rb"
                    )
                {
                    // A prefixed string. `f` is refused: an f-string runs code.
                    self.at = start;
                    return self.strings();
                }
                let keyword = match self.syntax {
                    Syntax::Python => matches!(word.as_str(), "True" | "False" | "None"),
                    Syntax::JavaScript => matches!(
                        word.as_str(),
                        "true" | "false" | "null" | "undefined" | "NaN" | "Infinity"
                    ),
                };
                keyword.then_some(())
            }
        }
    }

    /// Comma-separated entries up to `close`, with an optional trailing comma.
    fn items(
        &mut self,
        close: u8,
        depth: usize,
        mut entry: impl FnMut(&mut Self, usize) -> Option<()>,
    ) -> Option<()> {
        loop {
            self.space();
            if self.eat(close) {
                return Some(());
            }
            entry(self, depth + 1)?;
            self.space();
            if self.eat(close) {
                return Some(());
            }
            if !self.eat(b',') {
                return None;
            }
        }
    }

    /// A Python dict or set, or a JavaScript object.
    fn braces(&mut self, depth: usize) -> Option<()> {
        if self.syntax == Syntax::JavaScript {
            return self.items(b'}', depth, |p, d| {
                p.space();
                match p.peek()? {
                    b'\'' | b'"' => p.string()?,
                    b'0'..=b'9' => p.number()?,
                    b if b.is_ascii_alphabetic() || b == b'_' || b == b'$' => {
                        p.word();
                    }
                    _ => return None,
                }
                p.space();
                // `{ a }` would read a variable named a.
                if !p.eat(b':') {
                    return None;
                }
                p.value(d)
            });
        }
        self.space();
        if self.eat(b'}') {
            return Some(());
        }
        let first = self.at;
        self.value(depth + 1)?;
        self.space();
        let dict = self.peek() == Some(b':');
        self.at = first;
        self.items(b'}', depth, |p, d| {
            p.value(d)?;
            if dict {
                p.space();
                if !p.eat(b':') {
                    return None;
                }
                p.value(d)?;
            }
            Some(())
        })
    }

    /// Python joins adjacent string literals into one value.
    fn strings(&mut self) -> Option<()> {
        self.string()?;
        if self.syntax == Syntax::Python {
            loop {
                let after = self.at;
                self.space();
                let start = self.at;
                let prefix = self.word().to_ascii_lowercase();
                let quoted = matches!(self.peek(), Some(b'\'' | b'"'))
                    && matches!(prefix.as_str(), "" | "r" | "u" | "b" | "br" | "rb");
                self.at = start;
                if !quoted {
                    self.at = after;
                    break;
                }
                self.string()?;
            }
        }
        Some(())
    }

    fn string(&mut self) -> Option<()> {
        if self.syntax == Syntax::Python {
            let prefix = self.word().to_ascii_lowercase();
            if !matches!(prefix.as_str(), "" | "r" | "u" | "b" | "br" | "rb") {
                return None;
            }
        }
        let quote = self.peek().filter(|q| matches!(q, b'\'' | b'"'))?;
        let triple =
            self.syntax == Syntax::Python && self.bytes[self.at..].starts_with(&[quote; 3]);
        self.at += if triple { 3 } else { 1 };
        loop {
            match self.peek()? {
                // An escape covers the next byte, even in a raw string, where
                // a backslash still keeps the quote from closing the string.
                b'\\' => self.at += 2,
                b if b == quote => {
                    if !triple {
                        self.at += 1;
                        return Some(());
                    }
                    if self.bytes[self.at..].starts_with(&[quote; 3]) {
                        self.at += 3;
                        return Some(());
                    }
                    self.at += 1;
                }
                _ => self.at += 1,
            }
            if self.at > self.bytes.len() {
                return None;
            }
        }
    }

    fn digits(&mut self, valid: impl Fn(u8) -> bool) -> usize {
        let mut count = 0;
        while let Some(b) = self.peek().filter(|&b| valid(b) || b == b'_') {
            count += usize::from(b != b'_');
            self.at += 1;
        }
        count
    }

    fn number(&mut self) -> Option<()> {
        let radix = self.bytes[self.at..]
            .get(..2)
            .map(|p| p.to_ascii_lowercase());
        let based = match radix.as_deref() {
            Some(b"0x") => Some(u8::is_ascii_hexdigit as fn(&u8) -> bool),
            Some(b"0o") => Some((|b: &u8| (b'0'..=b'7').contains(b)) as fn(&u8) -> bool),
            Some(b"0b") => Some((|b: &u8| matches!(b, b'0' | b'1')) as fn(&u8) -> bool),
            _ => None,
        };
        if let Some(valid) = based {
            self.at += 2;
            if self.digits(|b| valid(&b)) == 0 {
                return None;
            }
            if self.syntax == Syntax::JavaScript {
                self.eat(b'n');
            }
            return self.boundary();
        }
        let whole = self.digits(|b| b.is_ascii_digit());
        let mut plain = true;
        let mut fraction = 0;
        if self.eat(b'.') {
            plain = false;
            fraction = self.digits(|b| b.is_ascii_digit());
        }
        if whole + fraction == 0 {
            return None;
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            plain = false;
            self.at += 1;
            if !self.eat(b'+') {
                self.eat(b'-');
            }
            if self.digits(|b| b.is_ascii_digit()) == 0 {
                return None;
            }
        }
        match self.syntax {
            Syntax::Python => {
                if !self.eat(b'j') {
                    self.eat(b'J');
                }
            }
            Syntax::JavaScript => {
                if plain {
                    self.eat(b'n');
                }
            }
        }
        self.boundary()
    }

    /// A literal may not run into a name, as in `3abc` or `1.5.2`.
    fn boundary(&self) -> Option<()> {
        (!self
            .peek()
            .is_some_and(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b == b'.'))
        .then_some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_anyone_would_guess_are_never_hidden() {
        for value in [
            "0", "1", "-1", "None", "null", "[ ]", "{}", "''", "\"\"", "True", "()",
        ] {
            assert!(guessable(value), "{value}");
        }
        // Counts and lengths, which a learner can count or guess: Django's
        // send_messages returns 3 for three emails, and a hidden length of
        // the viewer's readRanges is at least 2.
        for value in ["2", "3", "-2", "9", "-9", "2.0", "0x9", "3e0", "+4"] {
            assert!(guessable(value), "{value}");
        }
        // The same values written as text: Django's format gives "0" for the
        // epoch and JSONField.prepare_value(None) gives "null".
        for value in [
            "'0'",
            "\"0\"",
            "\"null\"",
            "'None'",
            "'true'",
            "\"False\"",
            "'-1'",
            "\"3\"",
            "'[]'",
            "b''",
            "b'0'",
            "`0`",
            "\"\"\"null\"\"\"",
            "'NULL'",
            "' '",
        ] {
            assert!(guessable(value), "{value}");
        }
        for value in [
            "10",
            "-10",
            "2.5",
            "0.5",
            "[0]",
            "[2]",
            "'3 bolts'",
            "{'a': 1}",
            "'10'",
            "'0.5'",
            "'nothing'",
            "'null value'",
            "undefinedValue",
            "'''",
        ] {
            assert!(!guessable(value), "{value}");
        }
    }

    #[test]
    fn a_value_shown_on_screen_counts_as_copied() {
        let shown = |hidden: &str, texts: &[&str]| on_screen(hidden, texts);
        // From a URL, an argument, the line above, a setup value and a name.
        assert!(shown(
            "'octocat'",
            &["parse('https://github.com/octocat/hello')"]
        ));
        assert!(shown("100", &["parseDebounceEnv(\"100\")"]));
        assert!(shown("100.0", &["wait(100)"]));
        assert!(shown(
            "['static/', '**/vendor/**']",
            &["patterns = ['static/', '**/vendor/**']\nassert load() == <?>"]
        ));
        assert!(shown(
            "\"Boring article\"",
            &["Article(headline='Boring article')"]
        ));
        assert!(shown("'hollow'", &["test_call_returns_hollow_text"]));
        assert!(shown("'hollow'", &["it('returnsHollowShell')"]));
        assert!(shown("'3 bolts'", &["test_label_says_3_bolts"]));
        assert!(shown(
            "[\"a\\r\", \"\", \"b\"]",
            &["expect(lines).toEqual([\"a\\r\", \"\", \"b\"])"]
        ));
        assert!(shown("{ origin: 'human' }", &["origin: 'Human'"]));
        assert!(shown("-12", &["x - 12"]));
        assert!(shown("[None]", &["anything"]));
        // Parts of other words or numbers are not copies.
        assert!(!shown("'port'", &["report(x)"]));
        assert!(!shown("5", &["md5(x) == 15"]));
        assert!(!shown("10", &["wait(100)"]));
        assert!(!shown("'3 bolts'", &["assert label(' Bolt ', 3) == <?>"]));
        // Every part must be shown, not just one.
        assert!(!shown("['static/', 'dist/']", &["patterns = ['static/']"]));
        assert!(!shown("{'a': 2}", &["a = 1"]));
    }

    #[test]
    fn accepts_the_values_tests_write() {
        for value in [
            "3",
            "-3",
            "+3",
            "0",
            "1_000",
            "3.5",
            ".5",
            "5.",
            "1e9",
            "1E-5",
            "0x1F",
            "0o17",
            "0b101",
            "2j",
            "'text'",
            "\"it's\"",
            "'it\\'s'",
            "r'\\d+'",
            "b'bytes'",
            "'a' 'b'",
            "'''x'''",
            "'café'",
            "None",
            "True",
            "[]",
            "[1, 2, 3]",
            "[1, 2,]",
            "()",
            "(1,)",
            "(1, 'a')",
            "(3)",
            "{}",
            "{'a': 1, 'b': [2, (3, 4)]}",
            "{1, 2}",
            "  [ 'spaced' ]  ",
        ] {
            assert_eq!(check(value, Syntax::Python), Ok(()), "{value}");
        }
        for value in [
            "3",
            "-0",
            "10n",
            "0xffn",
            "1_000_000",
            "'text'",
            "\"double\"",
            "null",
            "undefined",
            "NaN",
            "-Infinity",
            "[1, [2, 3]]",
            "{}",
            "{ a: 1, 'b-c': [true], 3: null, $x: 'y' }",
        ] {
            assert_eq!(check(value, Syntax::JavaScript), Ok(()), "{value}");
        }
    }

    #[test]
    fn refuses_anything_that_computes_instead_of_predicts() {
        for value in [
            "",
            "   ",
            "total(2)",
            "result",
            "x",
            "1 + 2",
            "1 or True",
            "1) or (True",
            "[1] * 3",
            "-'a'",
            "f'{total(2)}'",
            "F'x'",
            "'a' + 'b'",
            "[x for x in y]",
            "{**other}",
            "1 # comment",
            "'unterminated",
            "'a'\n",
            "3abc",
            "1.5.2",
            "0x",
            "1e",
            "lambda: 3",
            "__import__('os')",
            "'\u{202e}txt'",
            "[[[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]]",
        ] {
            assert!(check(value, Syntax::Python).is_err(), "{value:?}");
        }
        for value in [
            "`template ${x}`",
            "{ a }",
            "{ [key]: 1 }",
            "{ ...rest }",
            "expect.anything()",
            "(1, 2)",
            "true && false",
            "new Date()",
            "'a' 'b'",
            "1n.5",
            "/regex/",
            "1 /* comment */",
        ] {
            assert!(check(value, Syntax::JavaScript).is_err(), "{value:?}");
        }
        assert!(check(&"9".repeat(401), Syntax::Python).is_err());
    }
}
