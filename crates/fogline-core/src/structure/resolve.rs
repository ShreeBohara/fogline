//! Conservative, offline module resolution. Every returned ID names a file
//! in the same Git tree. An unrecognized module spelling produces no edge.
use std::collections::{HashMap, HashSet};

use super::parse::{Grammar, Parsed, Request};
use crate::files::Files;

pub(super) struct Resolver<'a> {
    paths: HashMap<&'a str, usize>,
    manifests: HashSet<&'a str>,
    python_projects: HashSet<&'a str>,
    ts_configs: HashMap<String, TsPaths>,
    go_modules: Vec<(String, String)>,
    go_dirs: HashMap<&'a str, Vec<usize>>,
    java_types: HashMap<String, Vec<usize>>,
    java_packages: HashMap<String, Vec<usize>>,
}

impl<'a> Resolver<'a> {
    pub fn new(files: &'a Files) -> Self {
        let mut paths = HashMap::new();
        let mut manifests = HashSet::new();
        let mut python_projects = HashSet::new();
        let mut go_dirs: HashMap<_, Vec<_>> = HashMap::new();
        for (id, file) in files.entries.iter().enumerate() {
            if file.flags.bits() != 0 || file.raw_path.is_some() {
                continue;
            }
            let path = file.path.as_str();
            paths.insert(path, id);
            if name(path) == "Cargo.toml" {
                manifests.insert(parent(path));
            }
            if matches!(name(path), "pyproject.toml" | "setup.py") {
                python_projects.insert(parent(path));
            }
            if path.ends_with(".go") && !path.ends_with("_test.go") {
                go_dirs.entry(parent(path)).or_default().push(id);
            }
        }
        Self {
            paths,
            manifests,
            python_projects,
            ts_configs: HashMap::new(),
            go_dirs,
            go_modules: vec![],
            java_types: HashMap::new(),
            java_packages: HashMap::new(),
        }
    }

    pub fn add_ts_config(&mut self, path: &str, contents: &str) {
        if let Some(aliases) = TsPaths::read(parent(path), contents) {
            self.ts_configs.insert(parent(path).into(), aliases);
        }
    }

    pub fn add_go_module(&mut self, path: &str, contents: &str) {
        for line in contents.lines() {
            let mut words = line.split("//").next().unwrap_or("").split_whitespace();
            if words.next() == Some("module")
                && let Some(module) = words.next()
            {
                self.go_modules
                    .push((module.trim_matches('"').into(), parent(path).into()));
                break;
            }
        }
    }

    pub fn record(&mut self, id: usize, grammar: Grammar, parsed: &Parsed) {
        if grammar == Grammar::Java {
            let package = parsed.package.as_deref().unwrap_or_default();
            self.java_packages
                .entry(package.into())
                .or_default()
                .push(id);
            for name in &parsed.top_types {
                let key = if package.is_empty() {
                    name.clone()
                } else {
                    format!("{package}.{name}")
                };
                self.java_types.entry(key).or_default().push(id);
            }
        }
    }

    pub fn targets(&self, path: &str, grammar: Grammar, request: &Request) -> Vec<usize> {
        let module = &request.module;
        match grammar {
            Grammar::JavaScript | Grammar::TypeScript | Grammar::Tsx => {
                self.javascript(path, module).into_iter().collect()
            }
            Grammar::Python => self.python(path, request),
            Grammar::Rust => self.rust(path, request).into_iter().collect(),
            Grammar::Go => {
                let mut targets = Vec::new();
                // The most specific go.mod wins when a workspace nests modules.
                let longest = self
                    .go_modules
                    .iter()
                    .filter_map(|(prefix, _)| go_suffix(module, prefix).map(|_| prefix.len()))
                    .max();
                for (prefix, dir) in &self.go_modules {
                    if Some(prefix.len()) == longest
                        && let Some(suffix) = go_suffix(module, prefix)
                        && let Some(files) = self.go_dirs.get(join(dir, suffix).as_str())
                    {
                        targets.extend(files)
                    }
                }
                targets
            }
            Grammar::Java => {
                if !request.members.is_empty()
                    && let Some(targets) = self.java_packages.get(module)
                {
                    return targets.clone();
                }
                // A static or nested import can extend past the declaring type.
                let mut key = module.as_str();
                loop {
                    if let Some(targets) = self.java_types.get(key) {
                        return targets.clone();
                    }
                    match key.rsplit_once('.') {
                        Some((shorter, _)) => key = shorter,
                        None => return vec![],
                    }
                }
            }
        }
    }

    fn javascript(&self, path: &str, module: &str) -> Option<usize> {
        if module.starts_with("./") || module.starts_with("../") {
            return self.javascript_file(&normalized(parent(path), module)?);
        }
        // Stop at the closest config, including configs we cannot interpret.
        let mut dir = parent(path);
        while !self.paths.contains_key(join(dir, "tsconfig.json").as_str()) {
            if dir.is_empty() {
                return None;
            }
            dir = parent(dir);
        }
        let config = self.ts_configs.get(dir)?;
        let (substitutions, capture) = config.match_module(module)?;
        substitutions.iter().find_map(|raw| {
            let spelling = raw.replace('*', capture);
            self.javascript_file(&normalized(&config.base, &spelling)?)
        })
    }

    fn javascript_file(&self, candidate: &str) -> Option<usize> {
        if let Some(id) = self.paths.get(candidate) {
            return Some(*id);
        }
        let extensions: &[&str] = match candidate.rsplit_once('.') {
            Some((_, "js" | "jsx")) => &["ts", "tsx"],
            Some((_, "mjs")) => &["mts"],
            Some((_, "cjs")) => &["cts"],
            _ => &[],
        };
        if !extensions.is_empty() {
            let (stem, _) = candidate.rsplit_once('.')?;
            for ext in extensions {
                if let Some(id) = self.paths.get(format!("{stem}.{ext}").as_str()) {
                    return Some(*id);
                }
            }
        }
        for base in [candidate.to_owned(), join(candidate, "index")] {
            for ext in ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs", "json"] {
                if let Some(id) = self.paths.get(format!("{base}.{ext}").as_str()) {
                    return Some(*id);
                }
            }
        }
        None
    }

    fn python(&self, path: &str, request: &Request) -> Vec<usize> {
        let dots = request.module.bytes().take_while(|b| *b == b'.').count();
        let suffix = request.module[dots..].replace('.', "/");
        let mut dir = parent(path);
        let src_root;
        let mut roots = Vec::new();
        if dots > 0 {
            let regular_package = self.paths.contains_key(join(dir, "__init__.py").as_str());
            for _ in 1..dots {
                if dir.is_empty() {
                    return vec![];
                }
                dir = parent(dir);
                if regular_package && !self.paths.contains_key(join(dir, "__init__.py").as_str()) {
                    return vec![];
                }
            }
            roots.push(dir);
        } else {
            // Tests and entry points can sit outside their importable package.
            // Use the nearest project's roots, including in monorepositories.
            let mut project = dir;
            while !project.is_empty() && !self.python_projects.contains(project) {
                project = parent(project);
            }
            roots.push(project);
            src_root = join(project, "src");
            roots.push(&src_root);
            while !dir.is_empty() && self.paths.contains_key(join(dir, "__init__.py").as_str()) {
                dir = parent(dir);
            }
            if dir != parent(path) {
                roots.push(dir)
            }
        }
        let mut targets = Vec::new();
        let mut resolve = |module: &str| {
            let mut candidates = roots
                .iter()
                .filter_map(|root| self.python_file(root, module));
            if let Some(first) = candidates.next()
                && candidates.all(|id| id == first)
            {
                targets.push(first);
            }
        };
        resolve(&suffix);
        for member in &request.members {
            resolve(&join(&suffix, member));
        }
        targets
    }

    fn python_file(&self, root: &str, module: &str) -> Option<usize> {
        let mut base = root.to_owned();
        let mut parts = module.split('/').peekable();
        while let Some(part) = parts.next() {
            base = join(&base, part);
            let package = self.paths.get(join(&base, "__init__.py").as_str());
            let file = self.paths.get(format!("{base}.py").as_str());
            if parts.peek().is_none() {
                return package.or(file).copied();
            }
            // An ordinary module shadows a same-named namespace directory.
            if package.is_none() && file.is_some() {
                return None;
            }
        }
        None
    }

    fn rust(&self, path: &str, request: &Request) -> Option<usize> {
        let mut crate_dir = parent(path);
        while !crate_dir.is_empty() && !self.manifests.contains(crate_dir) {
            crate_dir = parent(crate_dir)
        }
        let root = join(crate_dir, "src");
        if !path.strip_prefix(&root)?.starts_with('/') {
            return None;
        }
        let mut parts = request.module.split("::").peekable();
        let mut dir = match parts.peek().copied() {
            Some("self" | "super") => {
                let dir = parent(path);
                let stem = name(path).strip_suffix(".rs")?;
                let mut base = if matches!(stem, "mod" | "lib" | "main") {
                    dir.to_owned()
                } else {
                    join(dir, stem)
                };
                for scope in &request.members {
                    base = join(&base, scope)
                }
                if parts.peek() == Some(&"self") {
                    parts.next();
                }
                while parts.peek() == Some(&"super") {
                    if base == root {
                        return None;
                    }
                    base = parent(&base).into();
                    parts.next();
                }
                base
            }
            _ => {
                if parts.peek() == Some(&"crate") {
                    parts.next();
                }
                root.clone()
            }
        };
        let find_file = |dir: &str| {
            if dir == root {
                return None;
            }
            [format!("{dir}.rs"), join(dir, "mod.rs")]
                .into_iter()
                .find_map(|file| self.paths.get(file.as_str()).copied())
        };
        // The final components can be items within the last file module.
        let mut target = find_file(&dir);
        for part in parts {
            if part.is_empty() {
                return None;
            }
            dir = join(&dir, part);
            if let Some(id) = find_file(&dir) {
                target = Some(id)
            }
        }
        target
    }
}

/// TypeScript path mapping is data. Read the local subset we can honor without
/// loading external configs, plugins, package managers or filesystem state.
struct TsPaths {
    base: String,
    rules: Vec<(String, Vec<String>)>,
}

impl TsPaths {
    fn read(dir: &str, source: &str) -> Option<Self> {
        let config: serde_json::Value = serde_json::from_str(source).ok()?;
        if config.get("extends").is_some() {
            return None;
        }
        let options = config.get("compilerOptions")?;
        let base = options.get("baseUrl").map_or(Some("."), |v| v.as_str())?;
        let base = normalized(dir, base)?;
        let mut rules = Vec::new();
        for (pattern, values) in options.get("paths")?.as_object()? {
            if pattern.matches('*').count() > 1 {
                continue;
            }
            let values = values
                .as_array()?
                .iter()
                .map(|v| v.as_str().map(str::to_owned))
                .collect::<Option<Vec<_>>>()?;
            rules.push((pattern.clone(), values));
        }
        Some(Self { base, rules })
    }

    fn match_module<'a, 'b>(&'a self, module: &'b str) -> Option<(&'a [String], &'b str)> {
        let mut wildcard = None;
        let mut best = None;
        for (pattern, substitutions) in &self.rules {
            if pattern == module {
                return Some((substitutions, ""));
            }
            if let Some((prefix, suffix)) = pattern.split_once('*')
                && let Some(capture) = module
                    .strip_prefix(prefix)
                    .and_then(|tail| tail.strip_suffix(suffix))
            {
                // The compiler prefers the longest matching prefix. Suppress a
                // tie because JSON object order is not retained by this reader.
                if best.is_none_or(|len| prefix.len() > len) {
                    best = Some(prefix.len());
                    wildcard = Some((substitutions.as_slice(), capture));
                } else if best == Some(prefix.len()) {
                    wildcard = None;
                }
            }
        }
        wildcard
    }
}

fn go_suffix<'a>(module: &'a str, prefix: &str) -> Option<&'a str> {
    if module == prefix {
        Some("")
    } else {
        module.strip_prefix(prefix)?.strip_prefix('/')
    }
}
fn name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}
fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(parent, _)| parent)
}
fn join(dir: &str, child: &str) -> String {
    if dir.is_empty() {
        child.into()
    } else if child.is_empty() {
        dir.into()
    } else {
        format!("{dir}/{child}")
    }
}
/// Resolve dots without allowing an import to leave the repository.
fn normalized(dir: &str, relative: &str) -> Option<String> {
    if relative.starts_with('/')
        || relative.contains('\\')
        || relative.as_bytes().get(1) == Some(&b':')
    {
        return None;
    }
    let mut parts = dir.split('/').filter(|s| !s.is_empty()).collect::<Vec<_>>();
    for part in relative.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            name => parts.push(name),
        }
    }
    Some(parts.join("/"))
}
