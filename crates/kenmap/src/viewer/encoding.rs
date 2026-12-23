//! The same pinned JSON under HTTP identity or gzip content coding.
use flate2::{Compression, write::GzEncoder};
use hyper::{HeaderMap, body::Bytes, header};
use std::{collections::HashMap, io::Write};
use tokio::sync::OnceCell;

const MIN_BYTES: usize = 32 * 1024;
pub(super) type Variants = HashMap<&'static str, OnceCell<Option<Bytes>>>;

pub(super) fn metadata() -> Variants {
    [
        "bundle/files.json",
        "bundle/timeline.json",
        "bundle/structure.json",
        "bundle/surviving.json",
        "bundle/land.json",
    ]
    .into_iter()
    .map(|name| (name, OnceCell::new()))
    .collect()
}

// Accept-Encoding's qvalues use thousandths, with an explicit coding taking
// precedence over '*'. Identity is acceptable by default except for '*;q=0'.
#[derive(Default)]
struct Preferences {
    gzip: Option<u16>,
    identity: Option<u16>,
    any: Option<u16>,
}

impl Preferences {
    fn parse(headers: &HeaderMap) -> Self {
        let mut result = Self::default();
        for value in headers
            .get_all(header::ACCEPT_ENCODING)
            .iter()
            .filter_map(|h| h.to_str().ok())
        {
            for item in value.split(',') {
                let mut parts = item.split(';').map(str::trim);
                let coding = parts.next().unwrap_or_default();
                let target = if coding.eq_ignore_ascii_case("gzip")
                    || coding.eq_ignore_ascii_case("x-gzip")
                {
                    &mut result.gzip
                } else if coding.eq_ignore_ascii_case("identity") {
                    &mut result.identity
                } else if coding == "*" {
                    &mut result.any
                } else {
                    continue;
                };
                let weight = match parts.next() {
                    None => 1000,
                    Some(parameter) => parameter
                        .split_once('=')
                        .filter(|(k, _)| k.trim().eq_ignore_ascii_case("q"))
                        .and_then(|(_, v)| quality(v.trim()))
                        .unwrap_or(0),
                };
                *target = Some(target.unwrap_or(0).max(weight));
            }
        }
        result
    }
}

fn quality(value: &str) -> Option<u16> {
    let (whole, frac) = value.split_once('.').unwrap_or((value, ""));
    if frac.len() > 3 || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let decimal = frac.bytes().fold(0, |n, b| n * 10 + u16::from(b - b'0'))
        * 10u16.pow(3 - frac.len() as u32);
    match whole {
        "1" if decimal == 0 => Some(1000),
        "0" => Some(decimal),
        _ => None,
    }
}

pub(super) async fn select(
    headers: &HeaderMap,
    raw: Bytes,
    cache: &OnceCell<Option<Bytes>>,
) -> Option<(Bytes, bool)> {
    let pref = Preferences::parse(headers);
    let gzip = pref.gzip.or(pref.any).unwrap_or(0);
    let identity = pref
        .identity
        .unwrap_or(if pref.any == Some(0) { 0 } else { 1000 });
    if gzip > 0 && gzip >= pref.identity.unwrap_or(0) && (raw.len() >= MIN_BYTES || identity == 0) {
        // Each immutable representation compresses at most once per server.
        // Never occupy the loopback request thread with the compression work.
        let encoded = cache
            .get_or_init(|| async {
                let bytes = raw.clone();
                tokio::task::spawn_blocking(move || {
                    let mut out = GzEncoder::new(Vec::new(), Compression::fast());
                    out.write_all(&bytes).ok()?;
                    Some(Bytes::from(out.finish().ok()?))
                })
                .await
                .ok()
                .flatten()
            })
            .await;
        if let Some(encoded) = encoded
            && (encoded.len() < raw.len() || identity == 0)
        {
            return Some((encoded.clone(), true));
        }
    }
    (identity > 0).then_some((raw, false))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn coding_priorities_validate_and_preserve_original_bytes() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let raw = Bytes::from(vec![b'x'; MIN_BYTES]);
        let cell = OnceCell::new();
        for (header, expected) in [
            ("", Some(false)),
            ("br", Some(false)),
            ("br, gzip", Some(true)),
            ("gzip;q=0, *;q=0.5", Some(false)),
            ("*;q=0, gzip;q=0.9", Some(true)),
            ("gzip;q=0.2, identity;q=0.8", Some(false)),
            ("gzip;q=2", Some(false)),
            ("br, *;q=0", None),
            ("gzip;q=0, identity;q=0", None),
        ] {
            let mut headers = HeaderMap::new();
            headers.insert(header::ACCEPT_ENCODING, header.parse().unwrap());
            let body = runtime.block_on(select(&headers, raw.clone(), &cell));
            assert_eq!(
                body.as_ref().map(|(_, encoded)| *encoded),
                expected,
                "{header}"
            );
            if let Some((bytes, encoded)) = body {
                if encoded {
                    let mut decoded = Vec::new();
                    flate2::read::GzDecoder::new(&bytes[..])
                        .read_to_end(&mut decoded)
                        .unwrap();
                    assert_eq!(decoded, raw);
                } else {
                    assert_eq!(bytes, raw);
                }
            }
        }
        assert!(cell.get().is_some());
    }
}
