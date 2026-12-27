use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

#[derive(Clone, Debug)]
pub struct ExoError(pub String);

impl std::fmt::Display for ExoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ExoError {}

impl From<String> for ExoError {
    fn from(s: String) -> Self {
        Self(s)
    }
}

impl From<&str> for ExoError {
    fn from(s: &str) -> Self {
        Self(s.to_string())
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TenantContext {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub did_peer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub persona_did: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_admin: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bypass_rls: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ExoParam {
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub value: Value,
}

pub trait ToExoParam {
    fn to_exo_param(self) -> ExoParam;
}

impl ToExoParam for ExoParam {
    fn to_exo_param(self) -> ExoParam {
        self
    }
}

impl ToExoParam for String {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "text", value: Value::String(self) }
    }
}

impl ToExoParam for &String {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "text", value: Value::String(self.clone()) }
    }
}

impl ToExoParam for &str {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "text", value: Value::String(self.to_string()) }
    }
}

impl ToExoParam for &&str {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "text", value: Value::String((*self).to_string()) }
    }
}

impl ToExoParam for i32 {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "int4", value: Value::Number(self.into()) }
    }
}

impl ToExoParam for &i32 {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "int4", value: Value::Number((*self).into()) }
    }
}

impl ToExoParam for i64 {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "int8", value: Value::Number(self.into()) }
    }
}

impl ToExoParam for &i64 {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "int8", value: Value::Number((*self).into()) }
    }
}

impl ToExoParam for f64 {
    fn to_exo_param(self) -> ExoParam {
        ExoParam {
            kind: "float8",
            value: serde_json::Number::from_f64(self).map(Value::Number).unwrap_or(Value::Null),
        }
    }
}

impl ToExoParam for bool {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "bool", value: Value::Bool(self) }
    }
}

impl ToExoParam for &bool {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "bool", value: Value::Bool(*self) }
    }
}

impl ToExoParam for Value {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "jsonb", value: self }
    }
}

impl ToExoParam for &Value {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "jsonb", value: self.clone() }
    }
}

impl ToExoParam for Vec<u8> {
    fn to_exo_param(self) -> ExoParam {
        ExoParam {
            kind: "bytea",
            value: Value::String(base64::engine::general_purpose::STANDARD.encode(self)),
        }
    }
}

impl ToExoParam for &[u8] {
    fn to_exo_param(self) -> ExoParam {
        ExoParam {
            kind: "bytea",
            value: Value::String(base64::engine::general_purpose::STANDARD.encode(self)),
        }
    }
}

impl ToExoParam for Vec<String> {
    fn to_exo_param(self) -> ExoParam {
        ExoParam {
            kind: "text[]",
            value: Value::Array(self.into_iter().map(Value::String).collect()),
        }
    }
}

impl ToExoParam for &[String] {
    fn to_exo_param(self) -> ExoParam {
        ExoParam {
            kind: "text[]",
            value: Value::Array(self.iter().cloned().map(Value::String).collect()),
        }
    }
}

impl ToExoParam for &f64 {
    fn to_exo_param(self) -> ExoParam {
        (*self).to_exo_param()
    }
}

impl ToExoParam for &Vec<u8> {
    fn to_exo_param(self) -> ExoParam {
        self.as_slice().to_exo_param()
    }
}

impl ToExoParam for &Vec<String> {
    fn to_exo_param(self) -> ExoParam {
        self.as_slice().to_exo_param()
    }
}

impl ToExoParam for u32 {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "int8", value: Value::Number((self as i64).into()) }
    }
}

impl ToExoParam for usize {
    fn to_exo_param(self) -> ExoParam {
        ExoParam { kind: "int8", value: Value::Number((self as i64).into()) }
    }
}

impl<T: ToExoParam> ToExoParam for Option<T> {
    fn to_exo_param(self) -> ExoParam {
        match self {
            Some(v) => v.to_exo_param(),
            None => ExoParam { kind: "null", value: Value::Null },
        }
    }
}

impl<T: ToExoParam + Clone> ToExoParam for &Option<T> {
    fn to_exo_param(self) -> ExoParam {
        match self {
            Some(v) => v.clone().to_exo_param(),
            None => ExoParam { kind: "null", value: Value::Null },
        }
    }
}

pub trait FromExoValue: Sized {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError>;
}

impl FromExoValue for String {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        match v {
            Value::String(s) => Ok(s.clone()),
            Value::Number(n) => Ok(n.to_string()),
            Value::Bool(b) => Ok(b.to_string()),
            Value::Null => Err(ExoError("unexpected null for String".into())),
            other => Ok(other.to_string()),
        }
    }
}

impl FromExoValue for i64 {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        match v {
            Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).ok_or_else(|| ExoError("invalid i64".into())),
            Value::String(s) => s.parse::<i64>().map_err(|e| ExoError(e.to_string())),
            _ => Err(ExoError("unexpected type for i64".into())),
        }
    }
}

impl FromExoValue for i32 {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        i64::from_exo_value(v).map(|n| n as i32)
    }
}

impl FromExoValue for f64 {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        match v {
            Value::Number(n) => n.as_f64().ok_or_else(|| ExoError("invalid f64".into())),
            Value::String(s) => s.parse::<f64>().map_err(|e| ExoError(e.to_string())),
            _ => Err(ExoError("unexpected type for f64".into())),
        }
    }
}

impl FromExoValue for bool {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        match v {
            Value::Bool(b) => Ok(*b),
            Value::String(s) => Ok(matches!(s.as_str(), "true" | "t" | "1")),
            Value::Number(n) => Ok(n.as_i64().unwrap_or(0) != 0),
            _ => Err(ExoError("unexpected type for bool".into())),
        }
    }
}

impl FromExoValue for Value {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        Ok(v.clone())
    }
}

impl FromExoValue for Vec<u8> {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        match v {
            Value::String(s) => base64::engine::general_purpose::STANDARD
                .decode(s)
                .map_err(|e| ExoError(e.to_string())),
            Value::Array(arr) => Ok(arr
                .iter()
                .filter_map(|x| x.as_u64().map(|n| n as u8))
                .collect()),
            _ => Err(ExoError("unexpected type for Vec<u8>".into())),
        }
    }
}

impl FromExoValue for Vec<String> {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        match v {
            Value::Array(arr) => Ok(arr
                .iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()),
            Value::Null => Ok(Vec::new()),
            _ => Err(ExoError("unexpected type for Vec<String>".into())),
        }
    }
}

impl<T: FromExoValue> FromExoValue for Option<T> {
    fn from_exo_value(v: &Value) -> Result<Self, ExoError> {
        if v.is_null() {
            Ok(None)
        } else {
            T::from_exo_value(v).map(Some)
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct ExoRow {
    pub map: Map<String, Value>,
}

pub trait ExoColumnIndex {
    fn lookup<'a>(&self, map: &'a Map<String, Value>) -> Option<&'a Value>;
    fn label(&self) -> String;
}

impl ExoColumnIndex for &str {
    fn lookup<'a>(&self, map: &'a Map<String, Value>) -> Option<&'a Value> {
        map.get(*self)
    }
    fn label(&self) -> String {
        (*self).to_string()
    }
}

impl ExoColumnIndex for usize {
    fn lookup<'a>(&self, map: &'a Map<String, Value>) -> Option<&'a Value> {
        map.values().nth(*self)
    }
    fn label(&self) -> String {
        format!("#{self}")
    }
}

impl ExoRow {
    pub fn from_value(v: Value) -> Self {
        match v {
            Value::Object(map) => Self { map },
            _ => Self { map: Map::new() },
        }
    }

    pub fn try_get<T: FromExoValue, I: ExoColumnIndex>(&self, col: I) -> Result<T, ExoError> {
        let val = col
            .lookup(&self.map)
            .ok_or_else(|| ExoError(format!("missing column: {}", col.label())))?;
        T::from_exo_value(val)
    }

    pub fn get<T: FromExoValue + Default, I: ExoColumnIndex>(&self, col: I) -> T {
        self.try_get(col).unwrap_or_default()
    }
}

#[derive(Clone, Debug, Default)]
pub struct ExoQueryResult {
    rows_affected: u64,
}

impl ExoQueryResult {
    pub fn rows_affected(&self) -> u64 {
        self.rows_affected
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformHealth {
    pub ok: bool,
    pub data: String,
    pub identity: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityVerifyResult {
    pub valid: bool,
    pub user_id: String,
    pub email: String,
    #[serde(default)]
    pub email_verified: bool,
    #[serde(default)]
    pub name: String,
    pub image: Option<String>,
    pub did_peer: Option<String>,
    #[serde(default)]
    pub provider_id: String,
    #[serde(default)]
    pub providers: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityAccountRecord {
    pub provider_id: String,
    pub account_id: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityUserSnapshot {
    pub user_id: String,
    pub email: String,
    #[serde(default)]
    pub email_verified: bool,
    #[serde(default)]
    pub name: String,
    pub image: Option<String>,
    pub did_peer: Option<String>,
    #[serde(default)]
    pub providers: Vec<String>,
    #[serde(default)]
    pub accounts: Vec<IdentityAccountRecord>,
}

struct ExoPlatformInner {
    base_url: String,
    service_token: String,
    http: Client,
}

#[derive(Clone)]
pub struct ExoPlatformClient {
    inner: Arc<ExoPlatformInner>,
}

pub type ExoDataPool = ExoPlatformClient;

impl ExoPlatformClient {
    pub fn from_url_and_token(base_url: &str, service_token: &str) -> Option<Self> {
        let base = base_url.trim().trim_end_matches('/').to_string();
        let token = service_token.trim().to_string();
        if base.is_empty() || token.is_empty() {
            return None;
        }
        let http = Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .ok()?;
        Some(Self {
            inner: Arc::new(ExoPlatformInner {
                base_url: base,
                service_token: token,
                http,
            }),
        })
    }

    pub fn from_env() -> Option<Self> {
        let base_url = std::env::var("EXOFACTORY_SERVICE_URL")
            .ok()
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty())?;
        let service_token = std::env::var("EXOFACTORY_SERVICE_TOKEN")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())?;
        let http = Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .ok()?;
        Some(Self {
            inner: Arc::new(ExoPlatformInner {
                base_url,
                service_token,
                http,
            }),
        })
    }

    pub fn is_closed(&self) -> bool {
        false
    }

    pub async fn close(&self) {}

    pub fn begin_tx(&self, tenant: Option<TenantContext>) -> ExoTx {
        ExoTx {
            client: self.clone(),
            tenant,
            pending: Vec::new(),
        }
    }

    pub async fn begin(&self) -> Result<ExoTx, ExoError> {
        Ok(self.begin_tx(None))
    }

    pub async fn health(&self) -> PlatformHealth {
        let url = format!("{}/api/services/v1/health", self.inner.base_url);
        let resp = match self
            .inner
            .http
            .get(&url)
            .bearer_auth(&self.inner.service_token)
            .timeout(Duration::from_secs(6))
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => {
                return PlatformHealth {
                    ok: false,
                    data: "unavailable".into(),
                    identity: "unavailable".into(),
                };
            }
        };
        let Ok(body) = resp.json::<Value>().await else {
            return PlatformHealth {
                ok: false,
                data: "unavailable".into(),
                identity: "unavailable".into(),
            };
        };
        PlatformHealth {
            ok: body.get("ok").and_then(Value::as_bool).unwrap_or(false),
            data: body
                .get("data")
                .and_then(Value::as_str)
                .unwrap_or("unavailable")
                .to_string(),
            identity: body
                .get("identity")
                .and_then(Value::as_str)
                .unwrap_or("unavailable")
                .to_string(),
        }
    }

    pub async fn data_query(
        &self,
        sql: &str,
        params: &[ExoParam],
        tenant: Option<&TenantContext>,
    ) -> Result<Vec<ExoRow>, ExoError> {
        let url = format!("{}/api/services/v1/data/query", self.inner.base_url);
        let body = json!({
            "sql": sql,
            "params": params,
            "tenant": tenant,
        });
        let resp = self
            .inner
            .http
            .post(&url)
            .bearer_auth(&self.inner.service_token)
            .json(&body)
            .send()
            .await
            .map_err(|e| ExoError(format!("data service request failed: {e}")))?;
        let status = resp.status();
        let data: Value = resp
            .json()
            .await
            .map_err(|e| ExoError(format!("data service decode failed: {e}")))?;
        if !status.is_success() || data.get("ok").and_then(Value::as_bool) == Some(false) {
            let msg = data
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("data service query error");
            return Err(ExoError(msg.to_string()));
        }
        let rows = data
            .get("rows")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .map(ExoRow::from_value)
            .collect();
        Ok(rows)
    }

    pub async fn data_execute(
        &self,
        sql: &str,
        params: &[ExoParam],
        tenant: Option<&TenantContext>,
    ) -> Result<ExoQueryResult, ExoError> {
        let url = format!("{}/api/services/v1/data/execute", self.inner.base_url);
        let body = json!({
            "sql": sql,
            "params": params,
            "tenant": tenant,
        });
        let resp = self
            .inner
            .http
            .post(&url)
            .bearer_auth(&self.inner.service_token)
            .json(&body)
            .send()
            .await
            .map_err(|e| ExoError(format!("data service execute failed: {e}")))?;
        let status = resp.status();
        let data: Value = resp
            .json()
            .await
            .map_err(|e| ExoError(format!("data service decode failed: {e}")))?;
        if !status.is_success() || data.get("ok").and_then(Value::as_bool) == Some(false) {
            let msg = data
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("data service execute error");
            return Err(ExoError(msg.to_string()));
        }
        Ok(ExoQueryResult {
            rows_affected: data.get("rowsAffected").and_then(Value::as_u64).unwrap_or(0),
        })
    }

    pub async fn data_transaction(
        &self,
        operations: &[TxOp],
        tenant: Option<&TenantContext>,
    ) -> Result<(), ExoError> {
        if operations.is_empty() {
            return Ok(());
        }
        let url = format!("{}/api/services/v1/data/transaction", self.inner.base_url);
        let body = json!({
            "operations": operations,
            "tenant": tenant,
        });
        let resp = self
            .inner
            .http
            .post(&url)
            .bearer_auth(&self.inner.service_token)
            .json(&body)
            .send()
            .await
            .map_err(|e| ExoError(format!("data service transaction failed: {e}")))?;
        let status = resp.status();
        let data: Value = resp
            .json()
            .await
            .map_err(|e| ExoError(format!("data service decode failed: {e}")))?;
        if !status.is_success() || data.get("ok").and_then(Value::as_bool) == Some(false) {
            let msg = data
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("data service transaction error");
            return Err(ExoError(msg.to_string()));
        }
        Ok(())
    }

    pub async fn identity_verify(&self, token: &str) -> Result<IdentityVerifyResult, String> {
        let url = format!("{}/api/services/v1/identity/verify", self.inner.base_url);
        let resp = self
            .inner
            .http
            .post(&url)
            .bearer_auth(&self.inner.service_token)
            .json(&json!({ "token": token }))
            .send()
            .await
            .map_err(|e| format!("identity service unreachable: {e}"))?;
        let status = resp.status();
        let data: Value = resp
            .json()
            .await
            .map_err(|e| format!("identity response decode failed: {e}"))?;
        if !status.is_success() || data.get("valid").and_then(Value::as_bool) != Some(true) {
            return Err(
                data.get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("invalid token")
                    .to_string(),
            );
        }
        serde_json::from_value(data).map_err(|e| format!("identity parse failed: {e}"))
    }

    pub async fn identity_get_user(
        &self,
        user_id: &str,
    ) -> Result<Option<IdentityUserSnapshot>, String> {
        let url = format!(
            "{}/api/services/v1/identity/users/{}",
            self.inner.base_url,
            urlencoding_simple(user_id)
        );
        let resp = self
            .inner
            .http
            .get(&url)
            .bearer_auth(&self.inner.service_token)
            .send()
            .await
            .map_err(|e| format!("identity lookup failed: {e}"))?;
        if resp.status().as_u16() == 404 {
            return Ok(None);
        }
        if !resp.status().is_success() {
            return Err(format!("identity lookup returned HTTP {}", resp.status()));
        }
        let snap: IdentityUserSnapshot = resp
            .json()
            .await
            .map_err(|e| format!("identity decode failed: {e}"))?;
        Ok(Some(snap))
    }

    pub async fn identity_get_user_accounts(
        &self,
        user_id: &str,
    ) -> Result<Vec<IdentityAccountRecord>, String> {
        let url = format!(
            "{}/api/services/v1/identity/users/{}/accounts",
            self.inner.base_url,
            urlencoding_simple(user_id)
        );
        let resp = self
            .inner
            .http
            .get(&url)
            .bearer_auth(&self.inner.service_token)
            .send()
            .await
            .map_err(|e| format!("identity accounts lookup failed: {e}"))?;
        if !resp.status().is_success() {
            return Ok(Vec::new());
        }
        let data: Value = resp
            .json()
            .await
            .map_err(|e| format!("identity accounts decode failed: {e}"))?;
        let accounts = data
            .get("accounts")
            .cloned()
            .unwrap_or_else(|| Value::Array(Vec::new()));
        serde_json::from_value(accounts).map_err(|e| format!("identity accounts parse failed: {e}"))
    }
}

fn urlencoding_simple(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[derive(Clone, Debug, Serialize)]
pub struct TxOp {
    pub kind: &'static str,
    pub sql: String,
    pub params: Vec<ExoParam>,
}

pub struct ExoTx {
    client: ExoPlatformClient,
    pub tenant: Option<TenantContext>,
    pending: Vec<TxOp>,
}

impl ExoTx {
    pub async fn commit(self) -> Result<(), ExoError> {
        self.client
            .data_transaction(&self.pending, self.tenant.as_ref())
            .await
    }

    pub async fn rollback(self) -> Result<(), ExoError> {
        Ok(())
    }
}

#[allow(async_fn_in_trait)]
pub trait ExoExecutor {
    async fn exec_query(&mut self, sql: &str, params: &[ExoParam]) -> Result<Vec<ExoRow>, ExoError>;
    async fn exec_execute(&mut self, sql: &str, params: &[ExoParam]) -> Result<ExoQueryResult, ExoError>;
}

impl ExoExecutor for ExoPlatformClient {
    async fn exec_query(&mut self, sql: &str, params: &[ExoParam]) -> Result<Vec<ExoRow>, ExoError> {
        self.data_query(sql, params, None).await
    }

    async fn exec_execute(&mut self, sql: &str, params: &[ExoParam]) -> Result<ExoQueryResult, ExoError> {
        self.data_execute(sql, params, None).await
    }
}

impl ExoExecutor for &ExoPlatformClient {
    async fn exec_query(&mut self, sql: &str, params: &[ExoParam]) -> Result<Vec<ExoRow>, ExoError> {
        self.data_query(sql, params, None).await
    }
    async fn exec_execute(&mut self, sql: &str, params: &[ExoParam]) -> Result<ExoQueryResult, ExoError> {
        self.data_execute(sql, params, None).await
    }
}

impl ExoExecutor for &mut ExoTx {
    async fn exec_query(&mut self, sql: &str, params: &[ExoParam]) -> Result<Vec<ExoRow>, ExoError> {
        self.client.data_query(sql, params, self.tenant.as_ref()).await
    }
    async fn exec_execute(&mut self, sql: &str, params: &[ExoParam]) -> Result<ExoQueryResult, ExoError> {
        self.pending.push(TxOp {
            kind: "execute",
            sql: sql.to_string(),
            params: params.to_vec(),
        });
        Ok(ExoQueryResult { rows_affected: 1 })
    }
}

pub struct ExoQuery {
    sql: String,
    params: Vec<ExoParam>,
}

pub fn query(sql: impl Into<String>) -> ExoQuery {
    ExoQuery {
        sql: sql.into(),
        params: Vec::new(),
    }
}

impl ExoQuery {
    pub fn bind<T: ToExoParam>(mut self, val: T) -> Self {
        self.params.push(val.to_exo_param());
        self
    }

    pub async fn fetch_one<E: ExoExecutor>(self, mut exec: E) -> Result<ExoRow, ExoError> {
        let rows = exec.exec_query(&self.sql, &self.params).await?;
        rows.into_iter()
            .next()
            .ok_or_else(|| ExoError("no rows returned".into()))
    }

    pub async fn fetch_optional<E: ExoExecutor>(self, mut exec: E) -> Result<Option<ExoRow>, ExoError> {
        let rows = exec.exec_query(&self.sql, &self.params).await?;
        Ok(rows.into_iter().next())
    }

    pub async fn fetch_all<E: ExoExecutor>(self, mut exec: E) -> Result<Vec<ExoRow>, ExoError> {
        exec.exec_query(&self.sql, &self.params).await
    }

    pub async fn execute<E: ExoExecutor>(self, mut exec: E) -> Result<ExoQueryResult, ExoError> {
        exec.exec_execute(&self.sql, &self.params).await
    }
}

pub struct ExoQueryScalar<T> {
    sql: String,
    params: Vec<ExoParam>,
    _phantom: std::marker::PhantomData<T>,
}

pub fn query_scalar<T>(sql: impl Into<String>) -> ExoQueryScalar<T> {
    ExoQueryScalar {
        sql: sql.into(),
        params: Vec::new(),
        _phantom: std::marker::PhantomData,
    }
}

impl<T: FromExoValue> ExoQueryScalar<T> {
    pub fn bind<P: ToExoParam>(mut self, val: P) -> Self {
        self.params.push(val.to_exo_param());
        self
    }

    pub async fn fetch_one<E: ExoExecutor>(self, mut exec: E) -> Result<T, ExoError> {
        let rows = exec.exec_query(&self.sql, &self.params).await?;
        let row = rows
            .into_iter()
            .next()
            .ok_or_else(|| ExoError("no rows returned".into()))?;
        let val = row
            .map
            .values()
            .next()
            .ok_or_else(|| ExoError("empty row".into()))?;
        T::from_exo_value(val)
    }

    pub async fn fetch_optional<E: ExoExecutor>(self, mut exec: E) -> Result<Option<T>, ExoError> {
        let rows = exec.exec_query(&self.sql, &self.params).await?;
        let Some(row) = rows.into_iter().next() else {
            return Ok(None);
        };
        let Some(val) = row.map.values().next() else {
            return Ok(None);
        };
        if val.is_null() {
            Ok(None)
        } else {
            T::from_exo_value(val).map(Some)
        }
    }

    pub async fn fetch_all<E: ExoExecutor>(self, mut exec: E) -> Result<Vec<T>, ExoError> {
        let rows = exec.exec_query(&self.sql, &self.params).await?;
        let mut out = Vec::with_capacity(rows.len());
        for row in rows {
            if let Some(val) = row.map.values().next() {
                out.push(T::from_exo_value(val)?);
            }
        }
        Ok(out)
    }
}
