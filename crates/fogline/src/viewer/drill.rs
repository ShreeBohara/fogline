//! Only a same-origin JSON POST inside the capability URL can start work.
//! Snapshot and mission ownership stay on the server; input contains ordinals.
use super::{Body, Site};
use http_body_util::{BodyExt, Full};
use hyper::body::{Bytes, Incoming};
use hyper::{HeaderMap, Method, Request, StatusCode, header};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    file: usize,
    line: usize,
    kind: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Answer {
    id: String,
    answer: Vec<usize>,
}

fn exactly(headers: &HeaderMap, name: &str, value: &str) -> bool {
    let mut all = headers.get_all(name).iter();
    all.next().is_some_and(|h| h.as_bytes() == value.as_bytes()) && all.next().is_none()
}
fn authorized(host: &str, headers: &HeaderMap) -> bool {
    exactly(headers, "origin", &format!("http://{host}"))
        && exactly(headers, "content-type", "application/json")
        && exactly(headers, "x-fogline-drill", "1")
        && (!headers.contains_key("sec-fetch-site")
            || exactly(headers, "sec-fetch-site", "same-origin"))
}

fn response(status: StatusCode, value: Value) -> (StatusCode, Body) {
    (status, Full::new(Bytes::from(value.to_string())))
}
fn error(status: StatusCode, message: &str) -> (StatusCode, Body) {
    response(status, json!({"error":message}))
}

pub(super) async fn handle(
    site: &Site,
    endpoint: &str,
    mut req: Request<Incoming>,
) -> (StatusCode, Body) {
    let is_read = endpoint == "proofs";
    if !matches!(endpoint, "proofs" | "start" | "answer") {
        return error(StatusCode::NOT_FOUND, "Unknown exercise endpoint.");
    }
    if (is_read && req.method() != Method::GET) || (!is_read && req.method() != Method::POST) {
        return error(StatusCode::METHOD_NOT_ALLOWED, "Unsupported method.");
    }
    if is_read {
        let Ok(permit) = Arc::clone(&site.readers).try_acquire_owned() else {
            return error(
                StatusCode::SERVICE_UNAVAILABLE,
                "The map is busy reading local data.",
            );
        };
        let proofs = site.proofs.clone();
        return tokio::task::spawn_blocking(move || {
            let _permit = permit;
            result(proofs.read())
        })
        .await
        .unwrap_or_else(stopped);
    }
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    if !authorized(host, req.headers()) {
        return error(
            StatusCode::FORBIDDEN,
            "This action must start from the local map.",
        );
    }
    let Ok(mut service) = Arc::clone(&site.drill).try_lock_owned() else {
        return error(
            StatusCode::CONFLICT,
            "A local exercise is running. Try again when it finishes.",
        );
    };
    enum Op {
        Start(Start),
        Grade(Answer),
    }
    let op = {
        let bounded = async {
            let mut bytes = Vec::new();
            while let Some(frame) = req.body_mut().frame().await {
                let data = frame.ok()?.into_data().ok()?;
                if data.len() > 4096 - bytes.len() {
                    return None;
                }
                bytes.extend_from_slice(&data);
            }
            Some(bytes)
        };
        let Ok(Some(body)) = tokio::time::timeout(std::time::Duration::from_secs(3), bounded).await
        else {
            return error(StatusCode::BAD_REQUEST, "A small JSON body is required.");
        };
        if endpoint == "start" {
            let Ok(start) = serde_json::from_slice::<Start>(&body) else {
                return error(StatusCode::BAD_REQUEST, "Invalid function selection.");
            };
            if start
                .kind
                .as_deref()
                .is_some_and(|k| !matches!(k, "parsons" | "predict" | "refix"))
            {
                return error(StatusCode::BAD_REQUEST, "Unknown exercise type.");
            }
            Op::Start(start)
        } else {
            let Ok(answer) = serde_json::from_slice::<Answer>(&body) else {
                return error(StatusCode::BAD_REQUEST, "Invalid answer.");
            };
            if answer.id.len() != 32
                || !answer.id.bytes().all(|b| b.is_ascii_hexdigit())
                || answer.answer.len() > 64
            {
                return error(StatusCode::BAD_REQUEST, "Invalid answer.");
            }
            Op::Grade(answer)
        }
    };
    tokio::task::spawn_blocking(move || match op {
        Op::Start(s) => match service.start(s.file, s.line, s.kind.as_deref()) {
            Ok(value) => response(StatusCode::OK, json!(value)),
            Err(crate::drill::StartError::Selection(message)) => {
                error(StatusCode::UNPROCESSABLE_ENTITY, &message)
            }
            Err(crate::drill::StartError::Local(message)) => {
                error(StatusCode::SERVICE_UNAVAILABLE, &message)
            }
        },
        Op::Grade(a) => result(service.grade(&a.id, &a.answer).map(|v| json!(v))),
    })
    .await
    .unwrap_or_else(stopped)
}

fn stopped(_: tokio::task::JoinError) -> (StatusCode, Body) {
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "The local grader stopped unexpectedly.",
    )
}

fn result(value: Result<Value, String>) -> (StatusCode, Body) {
    match value {
        Ok(v) => response(StatusCode::OK, v),
        Err(message) => error(StatusCode::UNPROCESSABLE_ENTITY, &message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_the_exact_origin_and_json_request_can_start_a_grade() {
        let mut h = HeaderMap::new();
        h.insert("origin", "http://127.0.0.1:8011".parse().unwrap());
        h.insert("content-type", "application/json".parse().unwrap());
        h.insert("x-fogline-drill", "1".parse().unwrap());
        assert!(authorized("127.0.0.1:8011", &h));
        assert!(!authorized("127.0.0.1:8012", &h));
        for key in ["origin", "content-type", "x-fogline-drill"] {
            let mut missing = h.clone();
            missing.remove(key);
            assert!(!authorized("127.0.0.1:8011", &missing));
        }
        h.append("origin", "null".parse().unwrap());
        assert!(!authorized("127.0.0.1:8011", &h));
    }
}
