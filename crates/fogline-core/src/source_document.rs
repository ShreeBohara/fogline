//! Wire contract shared by the source endpoint, static exports and the reader.

use serde::Serialize;

#[derive(Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct SourceOrigin<'a> {
    pub first: usize,
    pub last: usize,
    pub commit: &'a str,
    pub origin_class: &'static str,
    pub author: Option<usize>,
    pub class: &'static str,
    pub evidence: &'static str,
    pub revision: &'a str,
}

#[derive(Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
#[serde(untagged)]
pub enum SourceDocument<'a> {
    Text(SourceText<'a>),
    Unavailable(SourceUnavailable<'a>),
}

#[derive(Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct SourceText<'a> {
    pub head: &'a str,
    pub id: usize,
    pub text: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bundle-schema", schemars(with = "String"))]
    pub encoding: Option<&'static str>,
    pub ranges: Vec<SourceOrigin<'a>>,
}

#[derive(Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct SourceUnavailable<'a> {
    pub head: &'a str,
    pub id: usize,
    pub reason: &'static str,
}
