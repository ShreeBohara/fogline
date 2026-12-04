//! A learner's answer can select only indices in an existing mission. The
//! host owns the Docker arguments, profile, pinned input, and test selector.
use super::mission::{Edit, Runner, TestRun};
use super::snapshot::{Snapshot, safe_path};
use serde::Deserialize;
use serde_json::json;
use std::io::{self, Read, Write};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

pub(super) struct Sandbox {
    endpoint: String,
    image: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct Verdict {
    pub outcome: String,
    #[serde(default)]
    pub passed: u32,
    #[serde(default)]
    pub failed: u32,
    #[serde(default)]
    pub probe: bool,
    pub reason: Option<String>,
    pub case: Option<String>,
}

impl Verdict {
    pub(super) fn confirms_target(&self, baseline: &Self) -> bool {
        self.outcome == "failed"
            && self.failed == 1
            && self.passed == 0
            && self.probe
            && baseline.case.is_some()
            && self.case == baseline.case
    }
}

fn wait_until(child: &mut Child, deadline: Instant) -> Option<ExitStatus> {
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

// These Docker commands produce only a socket address, an image ID or a
// container name. A hung daemon must release the single exercise slot.
fn docker_line(cmd: &mut Command, timeout: Duration) -> Result<String, String> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    if !wait_until(&mut child, Instant::now() + timeout).is_some_and(|s| s.success()) {
        return Err("Local Docker did not complete the request.".into());
    }
    let mut text = String::new();
    child
        .stdout
        .take()
        .expect("piped Docker output")
        .take(4097)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    if text.len() > 4096 {
        return Err("Unexpected Docker response.".into());
    }
    Ok(text.trim().to_owned())
}

impl Sandbox {
    pub(super) fn local_endpoint() -> Result<String, String> {
        let endpoint = if let Ok(host) = std::env::var("DOCKER_HOST") {
            host
        } else {
            docker_line(
                Command::new("docker").args([
                    "context",
                    "inspect",
                    "--format",
                    "{{.Endpoints.docker.Host}}",
                ]),
                Duration::from_secs(5),
            )
            .map_err(|_| "Install and start a local Docker Engine to grade exercises.")?
        };
        if !(endpoint.starts_with("unix:///") || endpoint.starts_with("npipe:////./pipe/")) {
            return Err(
                "Grading requires a local Docker socket. Select a local Docker context.".into(),
            );
        }
        Ok(endpoint)
    }

    pub fn connect() -> Result<Self, String> {
        let mut sandbox = Self {
            endpoint: Self::local_endpoint()?,
            image: String::new(),
        };
        let id = docker_line(
            sandbox.docker().args([
                "image",
                "inspect",
                "--format",
                "{{.Id}}",
                "fogline-grader:v1",
            ]),
            Duration::from_secs(5),
        )
        .unwrap_or_default();
        if !id
            .strip_prefix("sha256:")
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            return Err("Build the local grader first with `fogline drill-setup`.".into());
        }
        sandbox.image = id;
        Ok(sandbox)
    }

    pub fn image_id(&self) -> &str {
        &self.image
    }

    fn docker(&self) -> Command {
        let mut docker = Command::new("docker");
        docker
            .env_remove("DOCKER_CONTEXT")
            .env_remove("DOCKER_TLS_VERIFY")
            .env_remove("DOCKER_CERT_PATH")
            .args(["--host", &self.endpoint]);
        docker
    }

    pub fn run(
        &self,
        snapshot: &Snapshot,
        test: &TestRun,
        edit: Option<&Edit>,
    ) -> Result<Verdict, String> {
        self.run_before(
            snapshot,
            test,
            edit,
            Instant::now() + Duration::from_secs(75),
        )
    }

    pub fn run_before(
        &self,
        snapshot: &Snapshot,
        test: &TestRun,
        edit: Option<&Edit>,
        deadline: Instant,
    ) -> Result<Verdict, String> {
        if Instant::now() >= deadline {
            return Err("Time expired while validating this exercise.".into());
        }
        if (test.cwd != "." && !safe_path(&test.cwd))
            || !safe_path(&test.path)
            || edit.is_some_and(|e| !safe_path(&e.path) || e.contents.len() > 4 * 1024 * 1024)
        {
            return Err("Invalid grader input.".into());
        }
        let profile = match test.runner {
            Runner::Pytest => "pytest",
            Runner::Vitest => "vitest",
            Runner::Jest => "jest",
        };
        let header =
            json!({"runner":profile,"cwd":test.cwd,"path":test.path,"selector":test.selector,
            "isolated": test.isolated, "edit":edit.map(|e| e.path.as_str())})
            .to_string();
        let mut random = [0; 16];
        getrandom::fill(&mut random).map_err(|e| e.to_string())?;
        let name = format!("fogline-drill-{:032x}", u128::from_be_bytes(random));
        let mut docker = self.docker();
        docker.args([
            "run",
            "--rm",
            "-i",
            "--name",
            &name,
            "--pull=never",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--user=65534:65534",
            "--pids-limit=128",
            "--cpus=1",
            "--memory=1g",
            "--memory-swap=1g",
            "--log-driver=none",
            "--tmpfs=/work:rw,noexec,nosuid,nodev,size=640m,mode=1777",
            "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777",
            "--ulimit=nofile=1024:1024",
        ]);
        for key in [
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "FTP_PROXY",
            "NO_PROXY",
            "ALL_PROXY",
            "http_proxy",
            "https_proxy",
            "ftp_proxy",
            "no_proxy",
            "all_proxy",
        ] {
            docker.arg("--env").arg(format!("{key}="));
        }
        docker.args([
            "--entrypoint=/usr/local/bin/python3",
            &self.image,
            "-I",
            "/opt/fogline/runner.py",
        ]);
        let mut child = docker
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        let mut stdin = child.stdin.take().expect("piped Docker stdin");
        let stdout = child.stdout.take().expect("piped Docker stdout");
        let result = std::thread::scope(|scope| -> Result<Vec<u8>, String> {
            let send = scope.spawn(move || -> io::Result<()> {
                writeln!(stdin, "{header}")?;
                snapshot.copy_to(&mut stdin)?;
                if let Some(e) = edit {
                    stdin.write_all(&(e.contents.len() as u32).to_be_bytes())?;
                    stdin.write_all(&e.contents)?;
                }
                Ok(())
            });
            let receive = scope.spawn(move || {
                let mut bytes = Vec::new();
                stdout.take(4097).read_to_end(&mut bytes).map(|_| bytes)
            });
            let status = wait_until(
                &mut child,
                deadline.min(Instant::now() + Duration::from_secs(75)),
            );
            if status.is_none() {
                let _ = docker_line(
                    self.docker().args(["rm", "-f", &name]),
                    Duration::from_secs(3),
                );
            }
            let sent = send.join().expect("Docker input writer");
            let output = receive
                .join()
                .expect("Docker result reader")
                .map_err(|e| e.to_string())?;
            if !status.is_some_and(|s| s.success()) || output.len() > 4096 || sent.is_err() {
                return Err("The local grader did not complete. Check that Docker is running and has enough memory.".into());
            }
            Ok(output)
        })?;
        serde_json::from_slice(&result)
            .map_err(|_| "The local grader returned an invalid response.".into())
    }
}
