//! Serve one immutable snapshot, entirely from memory. Static exports reuse
//! this same build-time list so both modes load identical relative URLs.
use std::collections::HashMap;
use std::convert::Infallible;
use std::future::ready;
use std::io::{self, Write};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::Duration;

use fogline_core::bundle::Bundle;
use http_body_util::Full;
use hyper::body::{Bytes, Incoming};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode, header};
use hyper_util::rt::TokioIo;

use crate::{EXIT_FAILURE, Failure};

pub const ASSETS: &[(&str, &str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/viewer_assets.rs"));

pub fn require_assets() -> Result<(), Failure> {
    if ASSETS.is_empty() {
        return Err(failed(
            "This build has no viewer. Run pnpm install --frozen-lockfile and pnpm --filter @fogline/viewer run build, then rebuild fogline.",
        ));
    }
    Ok(())
}

struct Site {
    hosts: [String; 2],
    prefix: String,
    files: HashMap<&'static str, (&'static str, Bytes)>,
}
impl Site {
    fn new(bundle: Bundle, run: Vec<u8>, port: u16) -> Result<Self, Failure> {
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
            hosts: [format!("127.0.0.1:{port}"), format!("localhost:{port}")],
            prefix,
            files,
        })
    }
}

const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; connect-src 'self'; img-src 'self'; font-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

type Body = Full<Bytes>;

fn respond(site: &Site, request: &Request<Incoming>) -> Response<Body> {
    let mut hosts = request.headers().get_all(header::HOST).iter();
    let host = hosts.next().and_then(|h| h.to_str().ok());
    let allowed = hosts.next().is_none()
        && host.is_some_and(|host| site.hosts.iter().any(|expected| expected == host));
    let mut response = Response::builder()
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_SECURITY_POLICY, CSP)
        .header(header::REFERRER_POLICY, "no-referrer");
    let (status, body) = if !allowed {
        (StatusCode::FORBIDDEN, Body::default())
    } else if let Some((mime, bytes)) = request
        .uri()
        .path()
        .strip_prefix(&site.prefix)
        .and_then(|name| site.files.get(name))
    {
        let method = request.method();
        if method == Method::GET || method == Method::HEAD {
            response = response
                .header(header::CONTENT_TYPE, *mime)
                .header(header::CONTENT_LENGTH, bytes.len());
            (
                StatusCode::OK,
                if method == Method::HEAD {
                    Body::default()
                } else {
                    Body::new(bytes.clone())
                },
            )
        } else {
            response = response.header(header::ALLOW, "GET, HEAD");
            (StatusCode::METHOD_NOT_ALLOWED, Body::default())
        }
    } else {
        (StatusCode::NOT_FOUND, Body::default())
    };
    response
        .status(status)
        .body(body)
        .expect("static HTTP headers are valid")
}

pub fn serve(
    bundle: Bundle,
    run: Vec<u8>,
    port: u16,
    no_browser: bool,
    json: bool,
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
        let site = Arc::new(Site::new(bundle, run, port)?);
        let url = format!("http://{}{}", site.hosts[0], site.prefix);
        if json {
            writeln!(io::stdout().lock(), "{}", serde_json::json!({"url":url})).map_err(failed)?;
        }
        eprintln!("  map       {url}      Ctrl-C to stop");
        if !no_browser && std::env::var_os("CI").is_none() {
            // Wait on a separate thread: some desktop handlers stay open
            // until their window closes, while the server must start now.
            std::thread::spawn(move || {
                if !launch(&url).is_ok_and(|s| s.success()) {
                    eprintln!("fogline: Open the map URL above in your browser.");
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
                let handler =
                    service_fn(|request| ready(Ok::<_, Infallible>(respond(&site, &request))));
                // A closed connection does not affect the next one.
                let _ = http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), handler)
                    .await;
            });
        }
    })
}

fn launch(url: &str) -> io::Result<std::process::ExitStatus> {
    #[cfg(target_os = "macos")]
    let mut command = Command::new("open");
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = Command::new("rundll32.exe");
        cmd.arg("url.dll,FileProtocolHandler");
        cmd
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut command = Command::new("xdg-open");
    command
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
}
fn failed(err: impl std::fmt::Display) -> Failure {
    Failure::new(EXIT_FAILURE, err.to_string())
}
