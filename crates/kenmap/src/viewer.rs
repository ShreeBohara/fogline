//! Serve one immutable snapshot from memory and its pinned Git objects. Static exports reuse
//! this same build-time list so both modes load identical relative URLs.
mod drill;
mod encoding;
use std::collections::HashMap;
use std::convert::Infallible;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::Duration;

use http_body_util::Full;
use hyper::body::{Bytes, Incoming};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode, header};
use hyper_util::rt::TokioIo;
use kenmap_core::bundle::Bundle;

use crate::source::SourceReader;
use crate::{EXIT_FAILURE, Failure};

pub const ASSETS: &[(&str, &str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/viewer_assets.rs"));

pub fn require_assets() -> Result<(), Failure> {
    if ASSETS.is_empty() {
        return Err(failed(
            "This build has no viewer. Run pnpm install --frozen-lockfile and pnpm --filter @kenmap/viewer run build, then rebuild kenmap.",
        ));
    }
    Ok(())
}

/// A line trace owns the pinned scan inputs and runs once, on first request.
pub type Trace = Box<dyn FnOnce() -> Result<Vec<u8>, String> + Send>;

struct LazyJson {
    start: Arc<tokio::sync::Notify>,
    result: tokio::sync::watch::Receiver<Option<Bytes>>,
}

impl LazyJson {
    fn new(label: &'static str, trace: Trace) -> Self {
        let start = Arc::new(tokio::sync::Notify::new());
        let requested = Arc::clone(&start);
        let (sender, result) = tokio::sync::watch::channel(None);
        tokio::spawn(async move {
            requested.notified().await;
            match tokio::task::spawn_blocking(trace).await {
                Ok(Ok(bytes)) => {
                    sender.send_replace(Some(Bytes::from(bytes)));
                }
                Ok(Err(err)) => eprintln!("kenmap: could not read {label}: {err}"),
                Err(err) => eprintln!("kenmap: {label} worker failed: {err}"),
            }
            // Dropping the sender also wakes waiting clients on an error.
        });
        Self { start, result }
    }

    async fn get(&self) -> Option<Bytes> {
        self.start.notify_one();
        let mut result = self.result.clone();
        result.wait_for(Option::is_some).await.ok()?.clone()
    }
}

pub struct Data {
    pub drill: crate::drill::Service,
    pub trace: Option<Trace>,
    pub land: Option<Trace>,
    pub structure: Trace,
    pub source: SourceReader,
}

struct Site {
    proofs: crate::drill::ProofReader,
    drill: Arc<tokio::sync::Mutex<crate::drill::Service>>,
    /// The stop signal of the exercise that took `drill` last, so that a
    /// refused exercise can say whether that one still runs or was closed.
    drill_stop: std::sync::Mutex<crate::drill::Stop>,
    live: Option<LazyJson>,
    land: Option<LazyJson>,
    structure: LazyJson,
    source: Arc<SourceReader>,
    readers: Arc<tokio::sync::Semaphore>,
    hosts: [String; 2],
    prefix: String,
    files: HashMap<&'static str, (&'static str, Bytes)>,
    encoded: encoding::Variants,
}
impl Site {
    fn new(bundle: Bundle, run: Vec<u8>, data: Data, port: u16) -> Result<Self, Failure> {
        let mut random = [0; 16];
        getrandom::fill(&mut random)
            .map_err(|err| failed(format!("could not create a private map URL: {err}")))?;
        let prefix = format!("/{token:032x}/", token = u128::from_be_bytes(random));
        let mut files = HashMap::new();
        for &(name, mime, bytes) in ASSETS {
            let path = if name == "index.html" { "" } else { name };
            files.insert(path, (mime, Bytes::from_static(bytes)));
        }
        for (name, data) in [
            ("bundle/manifest.json", bundle.manifest),
            ("bundle/files.json", bundle.files),
            ("bundle/timeline.json", bundle.timeline),
            ("bundle/run.json", run),
        ] {
            files.insert(name, ("application/json", Bytes::from(data)));
        }
        Ok(Self {
            proofs: data.drill.proof_reader(),
            drill: Arc::new(tokio::sync::Mutex::new(data.drill)),
            drill_stop: Default::default(),
            live: data.trace.map(|run| LazyJson::new("surviving lines", run)),
            land: data.land.map(|run| LazyJson::new("line origins", run)),
            structure: LazyJson::new("code structure", data.structure),
            source: Arc::new(data.source),
            readers: Arc::new(tokio::sync::Semaphore::new(4)),
            hosts: [format!("127.0.0.1:{port}"), format!("localhost:{port}")],
            prefix,
            encoded: encoding::metadata(),
            files,
        })
    }
}

const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; connect-src 'self'; img-src 'self'; font-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

type Body = Full<Bytes>;

async fn respond(site: &Site, request: Request<Incoming>) -> Response<Body> {
    let mut hosts = request.headers().get_all(header::HOST).iter();
    let host = hosts.next().and_then(|h| h.to_str().ok());
    let allowed = hosts.next().is_none()
        && host.is_some_and(|host| site.hosts.iter().any(|expected| expected == host));
    let mut response = Response::builder()
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_SECURITY_POLICY, CSP)
        .header(header::REFERRER_POLICY, "no-referrer");
    let path = request.uri().path().strip_prefix(&site.prefix);
    if allowed && let Some(endpoint) = path.and_then(|p| p.strip_prefix("drill/")) {
        let endpoint = endpoint.to_owned();
        let (status, body) = drill::handle(site, &endpoint, request).await;
        return response
            .header(header::CONTENT_TYPE, "application/json")
            .header("Cross-Origin-Resource-Policy", "same-origin")
            .status(status)
            .body(body)
            .expect("static response");
    }
    let live = match path {
        Some("bundle/surviving.json") => site.live.as_ref(),
        Some("bundle/land.json") => site.land.as_ref(),
        Some("bundle/structure.json") => Some(&site.structure),
        _ => None,
    };
    let source_id = path
        .and_then(|path| path.strip_prefix("bundle/source/"))
        .and_then(|name| name.strip_suffix(".json"))
        .filter(|id| *id == "0" || (!id.starts_with('0') && id.bytes().all(|c| c.is_ascii_digit())))
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|&i| i < site.source.len());
    let file = path.and_then(|name| site.files.get(name));
    let method = request.method();
    let (status, body) = if !allowed {
        (StatusCode::FORBIDDEN, Body::default())
    } else if live.is_none() && file.is_none() && source_id.is_none() {
        (StatusCode::NOT_FOUND, Body::default())
    } else if method != Method::GET && method != Method::HEAD {
        response = response.header(header::ALLOW, "GET, HEAD");
        (StatusCode::METHOD_NOT_ALLOWED, Body::default())
    } else {
        let content = if let Some((mime, bytes)) = file {
            Some((*mime, bytes.clone()))
        } else if let Some(data) = live {
            data.get().await.map(|bytes| ("application/json", bytes))
        } else if let Some(i) = source_id {
            let reader = Arc::clone(&site.source);
            let permit = Arc::clone(&site.readers)
                .acquire_owned()
                .await
                .expect("open reader pool");
            tokio::task::spawn_blocking(move || {
                let _permit = permit;
                reader.read(i)
            })
            .await
            .ok()
            .and_then(Result::ok)
            .map(|bytes| ("application/json", Bytes::from(bytes)))
        } else {
            None
        };
        if let Some((mime, bytes)) = content {
            let bytes = if let Some(cache) = path.and_then(|p| site.encoded.get(p)) {
                response = response.header(header::VARY, "Accept-Encoding");
                let Some((bytes, gzip)) = encoding::select(request.headers(), bytes, cache).await
                else {
                    return response
                        .status(StatusCode::NOT_ACCEPTABLE)
                        .body(Body::default())
                        .expect("static response");
                };
                if gzip {
                    response = response.header(header::CONTENT_ENCODING, "gzip");
                }
                bytes
            } else {
                bytes
            };
            response = response
                .header(header::CONTENT_TYPE, mime)
                .header(header::CONTENT_LENGTH, bytes.len());
            (
                StatusCode::OK,
                if method == Method::HEAD {
                    Body::default()
                } else {
                    Body::new(bytes)
                },
            )
        } else {
            (StatusCode::INTERNAL_SERVER_ERROR, Body::default())
        }
    };
    response
        .status(status)
        .body(body)
        .expect("static HTTP headers are valid")
}

pub fn serve(
    bundle: Bundle,
    run: Vec<u8>,
    data: Data,
    port: u16,
    no_browser: bool,
    json: bool,
    scratch: Option<PathBuf>,
) -> Result<(), Failure> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(failed)?;
    runtime.block_on(async {
        let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port))
            .await
            .map_err(|err| {
                failed(format!(
                    "could not listen on 127.0.0.1:{port}: {err}. Try another port."
                ))
            })?;
        let port = listener.local_addr().map_err(failed)?.port();
        let site = Arc::new(Site::new(bundle, run, data, port)?);
        let url = format!("http://{}{}", site.hosts[0], site.prefix);
        if json {
            writeln!(io::stdout().lock(), "{}", serde_json::json!({"url":url})).map_err(failed)?;
        }
        eprintln!("  map       {url}      Ctrl-C to stop");
        if !no_browser && std::env::var_os("CI").is_none() {
            // Wait on a separate thread: some desktop handlers stay open
            // until their window closes, while the server must start now.
            std::thread::spawn(move || {
                let opened = open_in_browser(&url, scratch.as_deref()).is_ok_and(|opened| opened);
                if let Some(hint) = browser_hint(opened) {
                    eprintln!("kenmap: {hint}");
                }
            });
        }
        loop {
            let stream = match listener.accept().await {
                Ok((stream, _)) => stream,
                Err(err) => {
                    // A connection can disappear before accept. Back off on
                    // listener errors so a temporary resource limit does not spin.
                    if !matches!(
                        err.kind(),
                        io::ErrorKind::ConnectionRefused
                            | io::ErrorKind::ConnectionAborted
                            | io::ErrorKind::ConnectionReset
                    ) {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                    }
                    continue;
                }
            };
            let site = Arc::clone(&site);
            tokio::spawn(async move {
                let handler = service_fn(|request| {
                    let site = &site;
                    async move { Ok::<_, Infallible>(respond(site, request).await) }
                });
                // A closed connection does not affect the next one.
                let _ = http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), handler)
                    .await;
            });
        }
    })
}

/// What to tell the person after trying to open their browser. Only on macOS
/// does the opener's success mean the map is on screen: `xdg-open` reports
/// success even when a Snap or Flatpak browser cannot read the private page
/// it was given.
fn browser_hint(opened: bool) -> Option<&'static str> {
    if !opened {
        Some("Open the map URL above in your browser.")
    } else if cfg!(target_os = "macos") {
        None
    } else {
        Some("If the map did not open, open the URL above in your browser.")
    }
}

/// Opens the map in the default browser without putting its private address
/// in any process's arguments, which other users of this computer can list
/// (`ps`). On macOS a one-line AppleScript arrives on standard input. Elsewhere
/// the browser opens a page that only this user can read and that forwards to
/// the map; Jupyter opens its notebooks the same way. A browser that cannot
/// read the page (some sandboxed Linux packages cannot read the temporary
/// folder) shows an error, and the address printed in the terminal still works.
fn open_in_browser(url: &str, scratch: Option<&Path>) -> io::Result<bool> {
    #[cfg(target_os = "macos")]
    {
        let _ = scratch;
        by_script(Command::new("osascript"), url)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let scratch = scratch.ok_or_else(|| io::Error::other("no private folder for the page"))?;
        #[cfg(target_os = "windows")]
        let opener = {
            let mut cmd = Command::new("rundll32.exe");
            cmd.arg("url.dll,FileProtocolHandler");
            cmd
        };
        #[cfg(not(target_os = "windows"))]
        let opener = Command::new("xdg-open");
        // Long enough for a browser that has to start first to read it.
        by_page(opener, url, scratch, Duration::from_secs(120))
    }
}

/// Our own address: `http://127.0.0.1:<port>/<32 hex digits>/`, with no quote
/// or angle bracket to escape in the page or the script below.
fn is_plain_address(url: &str) -> bool {
    url.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b":/._-".contains(&b))
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn by_script(mut osascript: Command, url: &str) -> io::Result<bool> {
    if !is_plain_address(url) {
        return Err(io::Error::other("unexpected map address"));
    }
    let mut child = osascript
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let script = format!("open location \"{url}\"\n");
    let sent = child
        .stdin
        .take()
        .expect("piped osascript input")
        .write_all(script.as_bytes());
    let status = child.wait()?;
    sent?;
    Ok(status.success())
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn by_page(mut opener: Command, url: &str, scratch: &Path, keep: Duration) -> io::Result<bool> {
    if !is_plain_address(url) {
        return Err(io::Error::other("unexpected map address"));
    }
    // A new folder that only this user can enter, removed on drop. tempfile
    // otherwise creates it with the default permissions, readable by all.
    let mut folder = tempfile::Builder::new();
    folder.prefix("kenmap-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        folder.permissions(std::fs::Permissions::from_mode(0o700));
    }
    let dir = folder.tempdir_in(scratch)?;
    let page = dir.path().join("open-map.html");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(&page)?.write_all(
        format!(
            concat!(
                "<!doctype html><meta charset=\"utf-8\">",
                "<meta name=\"referrer\" content=\"no-referrer\">",
                "<meta http-equiv=\"refresh\" content=\"0;url={url}\">",
                "<title>Kenmap</title><a href=\"{url}\">Open the Kenmap map</a>\n"
            ),
            url = url
        )
        .as_bytes(),
    )?;
    let opened = opener
        .arg(&page)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?
        .success();
    if opened {
        std::thread::sleep(keep);
    }
    Ok(opened)
}

fn failed(err: impl std::fmt::Display) -> Failure {
    Failure::new(EXIT_FAILURE, err.to_string())
}

#[cfg(test)]
#[cfg(unix)]
mod tests {
    use super::*;
    use std::fs;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef";

    /// A stand-in for the system's opener. It records what every user of the
    /// computer could see (its arguments) and what only it receives.
    fn recorder(dir: &Path) -> (PathBuf, PathBuf) {
        let log = dir.join("seen");
        let program = dir.join("opener");
        fs::write(
            &program,
            format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{log}.args'\ncat > '{log}.stdin'\n\
                 if [ -n \"$1\" ]; then cat \"$1\" > '{log}.page'; \
                 ls -ld \"$1\" \"$(dirname \"$1\")\" > '{log}.modes'; fi\n",
                log = log.display()
            ),
        )
        .expect("write the stand-in opener");
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755))
            .expect("make it executable");
        (program, log)
    }

    fn seen(log: &Path, what: &str) -> String {
        fs::read_to_string(log.with_extension(what)).expect("the opener ran")
    }

    #[test]
    fn the_address_hint_stays_unless_the_opener_can_confirm() {
        assert!(browser_hint(false).is_some());
        assert_eq!(browser_hint(true).is_none(), cfg!(target_os = "macos"));
    }

    #[test]
    fn the_map_address_never_appears_in_an_openers_arguments() {
        let url = format!("http://127.0.0.1:4173/{TOKEN}/");
        let dir = tempfile::tempdir().unwrap();
        let (program, log) = recorder(dir.path());

        let scratch = dir.path().join("scratch");
        fs::create_dir(&scratch).unwrap();
        assert!(by_page(Command::new(&program), &url, &scratch, Duration::ZERO).unwrap());
        let args = seen(&log, "args");
        assert!(
            args.ends_with("open-map.html\n") && !args.contains(TOKEN),
            "{args}"
        );
        assert!(seen(&log, "page").contains(&format!("content=\"0;url={url}\"")));
        let modes = seen(&log, "modes");
        // `ls` may add `@` or `+` after the mode for extended attributes.
        let private = |mode: &str| {
            modes
                .lines()
                .any(|l| l.starts_with(mode) && l[10..].starts_with([' ', '@', '+', '.']))
        };
        assert!(private("-rw-------") && private("drwx------"), "{modes}");
        assert_eq!(
            fs::read_dir(&scratch).unwrap().count(),
            0,
            "the page is removed"
        );

        assert!(by_script(Command::new(&program), &url).unwrap());
        assert_eq!(seen(&log, "args"), "\n", "no arguments at all");
        assert_eq!(seen(&log, "stdin"), format!("open location \"{url}\"\n"));

        assert!(
            by_page(
                Command::new(&program),
                "http://x/\"><script>",
                &scratch,
                Duration::ZERO
            )
            .is_err()
        );
    }
}
