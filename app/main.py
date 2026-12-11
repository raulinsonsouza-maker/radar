from __future__ import annotations

import os
import re
import time
from functools import lru_cache
from typing import Any, Optional

import psycopg
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.types import ASGIApp
from psycopg.rows import dict_row
from pydantic import BaseModel, EmailStr, Field
from pydantic_settings import BaseSettings

from pathlib import Path

from app.admin_finance import (
    AdminUserPatch,
    MpSettingsPayload,
    complete_mp_oauth,
    disconnect_mp,
    finance_summary,
    finance_timeseries,
    get_mp_settings_public,
    list_payments,
    list_users_enriched,
    patch_user_admin,
    payments_csv,
    save_mp_settings,
    start_mp_oauth,
    test_mp_connection,
    user_detail,
)
from app.auth import (
    LoginRequest,
    TokenResponse,
    bump_token_version,
    create_access_token,
    create_mfa_pending_token,
    fetch_user_by_email,
    fetch_user_by_id,
    get_auth_settings,
    get_current_admin,
    get_current_user,
    get_optional_user,
    mark_login,
    require_active_user,
    row_to_public,
    verify_password,
)
from app.billing import (
    CheckoutAccountRequest,
    SignupPayRequest,
    billing_config,
    get_payment_status,
    handle_webhook,
    register_checkout_account,
    signup_and_pay,
)
from app import crm as crm_mod
from app.crm import (
    LeadCreate,
    LeadLookup,
    LeadPatch,
    LossReasonsReplace,
    StageCreate,
    StagePatch,
    StagesReplace,
)
from app.billing_jobs import run_billing_jobs
from app.email import send_email, set_lifecycle_opt_out, verify_unsubscribe_token
from app.kommo import create_radar_lead
from app.mercadopago import verify_webhook_signature
from app.mfa import (
    MfaDisableRequest,
    MfaEnableRequest,
    MfaVerifyRequest,
    complete_mfa_login,
    disable_mfa,
    enable_mfa,
    mfa_status,
    setup_mfa,
)
from app.password_reset import (
    ForgotPasswordRequest,
    ResetPasswordRequest,
    enforce_forgot_rate_limits,
    request_password_reset,
    reset_password,
)
from app.rate_limit import client_ip, limiter
from app.security_audit import (
    daily_quota_limit,
    effective_rate_limit,
    enforce_daily_quota,
    get_daily_usage,
    persist_access_log,
    record_prospect_access,
)
from app.security_policy import DUMMY_PASSWORD_HASH, is_dev_env, validate_secret_key
from app.taxonomia import natureza_codigos, naturezas_para_meta
from app.users import UserCreate, UserUpdate, create_user, update_user

load_dotenv()

# Teto soft de offset (P2): uso normal da UI não chega perto; bloqueia scrape infinito
MAX_PROSPECT_OFFSET = 100_000
# Rate limit generoso anti-bot (P1 soft)
PROSPECT_RL_PER_MIN = 120
LEADS_RL_PER_MIN = 10


class Settings(BaseSettings):
    database_url: str = "postgresql://prospeccao:prospeccao@localhost:5433/prospeccao"
    cors_origins: str = "http://localhost:5173"
    secret_key: str = "dev-secret-change-me-in-production"
    kommo_token: str = ""
    kommo_subdomain: str = "symbius"
    kommo_pipeline_id: int = 11592391
    kommo_status_id: int = 109916160
    kommo_tag_id: int = 143385
    kommo_bot_id: int = 74791
    kommo_wa_source_id: int = 54839  # WhatsApp Lite 5511947192909
    kommo_integration_id: str = ""
    resend_api_key: str = ""
    email_from: str = "contato@radar.symbius.com.br"
    app_base_url: str = "https://radar.symbius.com.br"
    mp_public_key: str = ""
    mp_access_token: str = ""
    plan_price_cents: int = 4700
    trial_days: int = 15
    plan_days: int = 30
    billing_jobs_token: str = ""

    model_config = {
        "env_file": ".env",
        "extra": "ignore",
    }


@lru_cache
def get_settings() -> Settings:
    raw = Settings()
    return Settings(
        **{
            **raw.model_dump(),
            "secret_key": validate_secret_key(raw.secret_key),
        }
    )


def get_conn():
    return psycopg.connect(get_settings().database_url, row_factory=dict_row)


# Valida SECRET_KEY no import (fail-closed em produção)
_ = get_settings()
_ = get_auth_settings()

_docs = "/docs" if is_dev_env() else None
_redoc = "/redoc" if is_dev_env() else None
app = FastAPI(
    title="Prospecção CNPJ",
    version="0.2.0",
    docs_url=_docs,
    redoc_url=_redoc,
    openapi_url="/openapi.json" if is_dev_env() else None,
)

settings = get_settings()
origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
if not origins:
    if is_dev_env():
        origins = ["http://localhost:5173"]
    else:
        raise RuntimeError("CORS_ORIGINS deve listar origens explícitas em produção")
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SeoSecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Headers de segurança + X-Robots-Tag em rotas privadas/API."""

    def __init__(self, app: ASGIApp) -> None:
        super().__init__(app)

    async def dispatch(self, request: Request, call_next):  # type: ignore[override]
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=(), payment=()",
        )
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://sdk.mercadopago.com https://accounts.google.com https://connect.facebook.net https://googleads.g.doubleclick.net https://www.googleadservices.com; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; "
            "font-src 'self' https://fonts.gstatic.com data:; "
            "img-src 'self' data: https:; "
            "connect-src 'self' https://api.mercadopago.com https://www.google-analytics.com https://region1.google-analytics.com https://www.googletagmanager.com https://accounts.google.com https://oauth2.googleapis.com https://connect.facebook.net https://www.facebook.com https://www.google.com https://google.com https://googleads.g.doubleclick.net https://ad.doubleclick.net https://stats.g.doubleclick.net https://www.googleadservices.com; "
            "frame-src https://www.mercadopago.com https://www.mercadopago.com.br https://accounts.google.com https://www.facebook.com https://www.googletagmanager.com https://td.doubleclick.net; "
            "frame-ancestors 'self'; "
            "base-uri 'self'; "
            "form-action 'self' https://www.facebook.com",
        )
        if request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https":
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )
        path = request.url.path
        if path.startswith("/api") or path.startswith("/app") or path.startswith("/admin") or path.startswith("/login") or path.startswith("/esqueci-senha") or path.startswith("/redefinir-senha"):
            response.headers["X-Robots-Tag"] = "noindex, nofollow"
        return response


app.add_middleware(SeoSecurityHeadersMiddleware)


# Contagem exata em bases amplas pode passar de alguns segundos.
# Tentamos COUNT real com timeout curto; se estourar, usamos estimativa do planner.
COUNT_TIMEOUT_MS = 800

PORTE_LABELS = {
    "00": "Não informado",
    "01": "Microempresa (ME)",
    "03": "Pequena empresa (EPP)",
    "05": "Médio e grande",
}

SITUACAO_LABELS = {
    "01": "Nula",
    "02": "Ativa",
    "03": "Suspensa",
    "04": "Inapta",
    "08": "Baixada",
}

# Qualificações típicas de quem decide (Receita Federal)
SOCIO_ADMIN_CODES = ("05", "10", "16", "49")  # Admin, Diretor, Presidente, Sócio-Administrador

FAIXA_ETARIA_LABELS = {
    "0": "Não se aplica",
    "1": "0 a 12 anos",
    "2": "13 a 20 anos",
    "3": "21 a 30 anos",
    "4": "31 a 40 anos",
    "5": "41 a 50 anos",
    "6": "51 a 60 anos",
    "7": "61 a 70 anos",
    "8": "71 a 80 anos",
    "9": "Mais de 80 anos",
}

IDENTIFICADOR_SOCIO = {
    "1": "Pessoa Física",
    "2": "Pessoa Jurídica",
    "3": "Estrangeiro",
}


class SearchResponse(BaseModel):
    total: int
    total_is_capped: bool = False
    page: int
    page_size: int
    items: list[dict[str, Any]]


class LeadCaptureRequest(BaseModel):
    nome: str = Field(min_length=2, max_length=120)
    email: EmailStr
    whatsapp: str = Field(min_length=8, max_length=30)


class LeadCaptureResponse(BaseModel):
    ok: bool = True
    lead_id: Optional[int] = None
    message: str = "Recebemos seu contato. Em breve a Symbius fala com você."


def parse_money(value: Optional[str | float | int]) -> Optional[float]:
    """Aceita 50000, 50.000, R$ 50.000, 50000,50 e equivalentes."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    raw = str(value).strip()
    if not raw:
        return None
    cleaned = re.sub(r"(?i)r\$\s*", "", raw).replace(" ", "")
    if re.fullmatch(r"\d{1,3}(\.\d{3})+(,\d+)?", cleaned):
        cleaned = cleaned.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"\d+,\d+", cleaned):
        cleaned = cleaned.replace(",", ".")
    elif "," in cleaned and "." in cleaned:
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    else:
        cleaned = re.sub(r"[^\d.]", "", cleaned)
    if not cleaned:
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def parse_idade(value: Optional[str | int]) -> Optional[int]:
    if value is None:
        return None
    if isinstance(value, int):
        return value
    raw = str(value).strip()
    if not raw:
        return None
    match = re.search(r"\d+", raw)
    if not match:
        return None
    try:
        n = int(match.group(0))
    except ValueError:
        return None
    if n < 0 or n > 200:
        return None
    return n


def resolve_nicho_clause(
    nicho: str,
    *,
    cur=None,
) -> tuple[str, list[Any]] | None:
    """Traduz slug de nicho em cláusula eficiente sobre e.cnae_fiscal_principal."""
    if cur is None:
        with get_conn() as conn, conn.cursor() as own_cur:
            return resolve_nicho_clause(nicho, cur=own_cur)

    cur.execute(
        "SELECT tipo, valor FROM nicho_cnaes WHERE nicho_slug = %s",
        (nicho,),
    )
    rows = cur.fetchall()

    if not rows:
        return "FALSE", []

    prefixes = [r["valor"] for r in rows if r["tipo"] == "prefixo"]
    codes = [r["valor"] for r in rows if r["tipo"] == "codigo"]

    parts: list[str] = []
    params: list[Any] = []
    for prefix in prefixes:
        parts.append("e.cnae_fiscal_principal LIKE %s")
        params.append(f"{prefix}%")
    if codes:
        placeholders = ", ".join(["%s"] * len(codes))
        parts.append(f"e.cnae_fiscal_principal IN ({placeholders})")
        params.extend(codes)
    return "(" + " OR ".join(parts) + ")", params


def _as_list(value: Optional[str | list[str]]) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [v.strip() for v in value.replace(";", ",").split(",") if v.strip()]
    out: list[str] = []
    for item in value:
        out.extend(_as_list(item))
    return out


def lookup_cnpjs_by_text(cur, q: str, limit: int = 5000) -> list[str]:
    """Resolve texto → cnpj_basico via índice trigram (rápido)."""
    like = f"%{q.strip()}%"
    cur.execute(
        """
        SELECT cnpj_basico FROM (
            SELECT cnpj_basico FROM empresas WHERE razao_social ILIKE %s
            UNION
            SELECT cnpj_basico FROM estabelecimentos WHERE nome_fantasia ILIKE %s
        ) t
        LIMIT %s
        """,
        [like, like, limit],
    )
    return [r["cnpj_basico"] for r in cur.fetchall()]


# FROM enxuto — só estabelecimentos+empresas (dims entram após LIMIT)
PROSPECT_FROM_BASE = """
FROM estabelecimentos e
INNER JOIN empresas emp ON emp.cnpj_basico = e.cnpj_basico
"""


@lru_cache(maxsize=1)
def _mei_present_cached() -> bool:
    """True se ainda há MEI em simples (após purge costuma ser False)."""
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT EXISTS (SELECT 1 FROM simples WHERE opcao_mei = 'S')"
        )
        row = cur.fetchone()
        return bool(row["exists"] if isinstance(row, dict) else row[0])


def refresh_mei_present_cache() -> None:
    _mei_present_cached.cache_clear()


def build_filters(
    q: Optional[str],
    situacao: Optional[str],
    uf: Optional[str | list[str]],
    municipio: Optional[str | list[str]],
    cnae: Optional[str],
    nicho: Optional[str | list[str]],
    natureza: Optional[str],
    natureza_grupo: Optional[str],
    porte: Optional[str],
    opcao_simples: Optional[str],
    capital_min: Optional[float],
    capital_max: Optional[float],
    data_inicio_de: Optional[str],
    data_inicio_ate: Optional[str],
    idade_min: Optional[int],
    idade_max: Optional[int],
    tem_telefone: Optional[bool],
    tem_telefone_2: Optional[bool],
    tem_email: Optional[bool],
    tem_socio_admin: Optional[bool],
    matriz_apenas: Optional[bool],
    cnpj_basicos: Optional[list[str]] = None,
    *,
    setor: Optional[str] = None,
    cur=None,
) -> tuple[str, list[Any]]:
    """WHERE sobre aliases e/emp (tabelas base — sargável nos índices parciais)."""
    clauses: list[str] = []
    params: list[Any] = []

    # MEI fora — só se ainda existir na base (evita anti-join inútil pós-purge)
    if _mei_present_cached():
        clauses.append(
            "NOT EXISTS ("
            "SELECT 1 FROM simples s_mei "
            "WHERE s_mei.cnpj_basico = e.cnpj_basico AND s_mei.opcao_mei = 'S'"
            ")"
        )

    if cnpj_basicos is not None:
        if not cnpj_basicos:
            clauses.append("FALSE")
        else:
            clauses.append("e.cnpj_basico = ANY(%s)")
            params.append(cnpj_basicos)
    elif q:
        q_raw = q.strip()
        q_clean = q_raw.replace(".", "").replace("/", "").replace("-", "")
        if q_clean.isdigit() and len(q_clean) >= 4:
            clauses.append("e.cnpj LIKE %s")
            params.append(f"{q_clean}%")
        elif q_raw:
            # Fallback raro: lookup_cnpjs_by_text deve ter rodado antes
            like = f"%{q_raw}%"
            clauses.append("(emp.razao_social ILIKE %s OR e.nome_fantasia ILIKE %s)")
            params.extend([like, like])

    if situacao:
        clauses.append("e.situacao_cadastral = %s")
        params.append(situacao)

    ufs = [u.upper() for u in _as_list(uf)]
    if len(ufs) == 1:
        clauses.append("e.uf = %s")
        params.append(ufs[0])
    elif len(ufs) > 1:
        placeholders = ", ".join(["%s"] * len(ufs))
        clauses.append(f"e.uf IN ({placeholders})")
        params.extend(ufs)

    municipios = _as_list(municipio)
    if municipios:
        codes = [m for m in municipios if len(m) == 4 and m.isdigit()]
        names = [m for m in municipios if m not in codes]
        parts: list[str] = []
        if codes:
            placeholders = ", ".join(["%s"] * len(codes))
            parts.append(f"e.municipio IN ({placeholders})")
            params.extend(codes)
        # Nomes livres: resolve códigos via municipios (evita ILIKE na view)
        for name in names:
            parts.append(
                "e.municipio IN ("
                "SELECT codigo FROM municipios WHERE nome ILIKE %s"
                ")"
            )
            params.append(f"%{name}%")
        if parts:
            clauses.append("(" + " OR ".join(parts) + ")")

    setor_slugs = [s.strip().lower() for s in _as_list(setor) if s and s.strip()]
    if setor_slugs:
        from app.market_estimate import SETORES_CNAE

        prefixes: list[str] = []
        seen_p: set[str] = set()
        for slug in setor_slugs:
            for p in SETORES_CNAE.get(slug) or ():
                if p not in seen_p:
                    seen_p.add(p)
                    prefixes.append(p)
        if prefixes:
            s_parts = ["e.cnae_fiscal_principal LIKE %s" for _ in prefixes]
            clauses.append("(" + " OR ".join(s_parts) + ")")
            params.extend(f"{p}%" for p in prefixes)

    nicho_slugs = [s for s in _as_list(nicho) if s]
    if nicho_slugs:
        nicho_parts: list[str] = []
        nicho_params: list[Any] = []
        for slug in nicho_slugs:
            resolved = resolve_nicho_clause(slug, cur=cur)
            if not resolved:
                continue
            clause, slug_params = resolved
            if clause == "FALSE":
                continue
            nicho_parts.append(clause)
            nicho_params.extend(slug_params)
        if nicho_parts:
            clauses.append("(" + " OR ".join(nicho_parts) + ")")
            params.extend(nicho_params)
        else:
            clauses.append("FALSE")

    if cnae:
        cnae_digits = "".join(ch for ch in cnae if ch.isdigit())
        if len(cnae_digits) == 7:
            clauses.append("e.cnae_fiscal_principal = %s")
            params.append(cnae_digits)
        else:
            # Só igualdade por código; descrição resolve no frontend/meta
            clauses.append("e.cnae_fiscal_principal = %s")
            params.append(cnae.strip())

    if natureza:
        nat_digits = "".join(ch for ch in natureza if ch.isdigit())
        if nat_digits:
            clauses.append("emp.natureza_juridica = %s")
            params.append(nat_digits.zfill(4) if len(nat_digits) <= 4 else nat_digits)
        else:
            clauses.append("emp.natureza_juridica = %s")
            params.append(natureza.strip())
    elif natureza_grupo in {"alta", "opcional", "permitidas"}:
        if natureza_grupo == "alta":
            codes = natureza_codigos("alta")
        elif natureza_grupo == "opcional":
            codes = natureza_codigos("opcional")
        else:
            codes = natureza_codigos("alta") + natureza_codigos("opcional")
        if codes:
            placeholders = ", ".join(["%s"] * len(codes))
            clauses.append(f"emp.natureza_juridica IN ({placeholders})")
            params.extend(codes)

    if porte:
        clauses.append("emp.porte = %s")
        params.append(porte)

    if opcao_simples in {"S", "N"}:
        clauses.append(
            "EXISTS ("
            "SELECT 1 FROM simples sx "
            "WHERE sx.cnpj_basico = e.cnpj_basico AND sx.opcao_simples = %s"
            ")"
        )
        params.append(opcao_simples)

    if capital_min is not None:
        clauses.append("emp.capital_social >= %s")
        params.append(capital_min)

    if capital_max is not None:
        clauses.append("emp.capital_social <= %s")
        params.append(capital_max)

    if data_inicio_de:
        clauses.append("e.data_inicio_atividade >= %s")
        params.append(data_inicio_de)

    if data_inicio_ate:
        clauses.append("e.data_inicio_atividade <= %s")
        params.append(data_inicio_ate)

    if idade_min is not None:
        clauses.append(
            "e.data_inicio_atividade IS NOT NULL AND "
            "e.data_inicio_atividade <= (CURRENT_DATE - make_interval(years => %s))"
        )
        params.append(idade_min)

    if idade_max is not None:
        clauses.append(
            "e.data_inicio_atividade IS NOT NULL AND "
            "e.data_inicio_atividade >= (CURRENT_DATE - make_interval(years => %s))"
        )
        params.append(idade_max)

    if tem_telefone is True:
        clauses.append("e.telefone_1 IS NOT NULL AND e.telefone_1 <> ''")
    if tem_telefone_2 is True:
        clauses.append("e.telefone_2 IS NOT NULL AND e.telefone_2 <> ''")
    if tem_email is True:
        clauses.append("e.correio_eletronico IS NOT NULL AND e.correio_eletronico <> ''")
    if tem_socio_admin is True:
        placeholders = ", ".join(["%s"] * len(SOCIO_ADMIN_CODES))
        clauses.append(
            "EXISTS ("
            "SELECT 1 FROM socios so "
            "WHERE so.cnpj_basico = e.cnpj_basico "
            f"AND so.qualificacao_socio IN ({placeholders})"
            ")"
        )
        params.extend(SOCIO_ADMIN_CODES)
    if matriz_apenas is True:
        clauses.append("e.identificador_matriz_filial = '1'")

    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    return where, params


def _filter_kwargs(
    q, situacao, uf, municipio, cnae, nicho, natureza, natureza_grupo, porte,
    opcao_simples, capital_min, capital_max,
    data_inicio_de, data_inicio_ate, idade_min, idade_max,
    tem_telefone, tem_telefone_2, tem_email, tem_socio_admin, matriz_apenas,
    cnpj_basicos=None,
    setor=None,
    cur=None,
):
    return build_filters(
        q, situacao, uf, municipio, cnae, nicho, natureza, natureza_grupo, porte,
        opcao_simples, capital_min, capital_max,
        data_inicio_de, data_inicio_ate, idade_min, idade_max,
        tem_telefone, tem_telefone_2, tem_email, tem_socio_admin, matriz_apenas,
        cnpj_basicos=cnpj_basicos,
        setor=setor,
        cur=cur,
    )


def _prepare_text_q(q: Optional[str]) -> tuple[Optional[str], bool]:
    """Retorna (q_para_filtro, precisa_lookup_texto)."""
    if not q or not q.strip():
        return None, False
    q_raw = q.strip()
    q_clean = q_raw.replace(".", "").replace("/", "").replace("-", "")
    if q_clean.isdigit() and len(q_clean) >= 4:
        return q_raw, False
    return q_raw, True


def _empty_search(page: int, page_size: int) -> dict[str, Any]:
    return {
        "total": 0,
        "total_is_capped": False,
        "page": page,
        "page_size": page_size,
        "items": [],
    }


def _estimate_count(cur, where: str, params: list[Any]) -> int:
    """Estimativa rápida via EXPLAIN (sem varrer a base)."""
    cur.execute(
        f"EXPLAIN (FORMAT JSON) SELECT 1 {PROSPECT_FROM_BASE}{where}",
        params,
    )
    row = cur.fetchone()
    raw = row["QUERY PLAN"] if isinstance(row, dict) else row[0]
    plan = raw[0]["Plan"] if isinstance(raw, list) else raw["Plan"]
    estimated = int(plan.get("Plan Rows") or 0)
    return max(estimated, 0)


def _count_prospectos(cur, where: str, params: list[Any]) -> tuple[int, bool]:
    """COUNT exato com timeout; cai para estimativa se a base for ampla demais.

    Retorna (total, is_estimate).
    """
    # SET não aceita placeholder ($1); valor é constante interna.
    cur.execute(f"SET LOCAL statement_timeout = '{COUNT_TIMEOUT_MS}ms'")
    try:
        cur.execute(
            f"SELECT COUNT(*)::bigint AS total {PROSPECT_FROM_BASE}{where}",
            params,
        )
        total = int(cur.fetchone()["total"])
        cur.execute("SET LOCAL statement_timeout = 0")
        return total, False
    except Exception as exc:
        msg = str(exc).lower()
        cur.connection.rollback()
        if "timeout" not in msg and "cancel" not in msg:
            raise
        estimated = _estimate_count(cur, where, params)
        return estimated, True


# Expressões espelhadas da view — alias `base` = página já limitada
_SQL_TIPO_ESTAB = """
CASE base.identificador_matriz_filial
    WHEN '1' THEN 'Matriz'
    WHEN '2' THEN 'Filial'
    ELSE base.identificador_matriz_filial
END
"""
_SQL_PORTE_DESC = """
CASE base.porte
    WHEN '00' THEN 'Não informado'
    WHEN '01' THEN 'Microempresa (ME)'
    WHEN '03' THEN 'Pequena empresa (EPP)'
    WHEN '05' THEN 'Médio e grande'
    ELSE base.porte
END
"""
_SQL_SIT_DESC = """
CASE base.situacao_cadastral
    WHEN '01' THEN 'Nula'
    WHEN '02' THEN 'Ativa'
    WHEN '03' THEN 'Suspensa'
    WHEN '04' THEN 'Inapta'
    WHEN '08' THEN 'Baixada'
    ELSE base.situacao_cadastral
END
"""
_SQL_TELEFONE = """
NULLIF(TRIM(CONCAT_WS(' ', NULLIF(base.ddd_1, ''), NULLIF(base.telefone_1, ''))), '')
"""
_SQL_TELEFONE_2 = """
NULLIF(TRIM(CONCAT_WS(' ', NULLIF(base.ddd_2, ''), NULLIF(base.telefone_2, ''))), '')
"""
_SQL_EMAIL = "NULLIF(TRIM(base.correio_eletronico), '')"

# Página: filtra/ordena/limita SÓ em e+emp; dims entram depois (crítico p/ índice+LIMIT)
_PROSPECT_PAGE_SELECT = f"""
SELECT
    base.cnpj,
    base.cnpj_basico,
    base.razao_social,
    base.nome_fantasia,
    base.porte,
    {_SQL_PORTE_DESC} AS porte_descricao,
    base.capital_social,
    base.natureza_juridica,
    nj.descricao AS natureza_descricao,
    base.situacao_cadastral,
    {_SQL_SIT_DESC} AS situacao_descricao,
    m.descricao AS motivo_descricao,
    base.cnae_fiscal_principal,
    c.descricao AS cnae_descricao,
    base.cnae_fiscal_secundaria,
    base.uf,
    mu.nome AS municipio_nome,
    {_SQL_TELEFONE} AS telefone,
    {_SQL_TELEFONE_2} AS telefone_2,
    {_SQL_EMAIL} AS email,
    s.opcao_simples,
    base.data_inicio_atividade,
    {_SQL_TIPO_ESTAB} AS tipo_estabelecimento,
    base.bairro,
    base.logradouro,
    base.numero,
    base.cep,
    CASE
        WHEN base.data_inicio_atividade IS NULL THEN NULL
        ELSE EXTRACT(YEAR FROM AGE(CURRENT_DATE, base.data_inicio_atividade))::int
    END AS idade_anos,
    0 AS qtd_socios,
    0 AS qtd_filiais,
    NULL::text AS socio_admin_nome
FROM (
    SELECT
        e.cnpj,
        e.cnpj_basico,
        emp.razao_social,
        e.nome_fantasia,
        emp.porte,
        emp.capital_social,
        emp.natureza_juridica,
        e.situacao_cadastral,
        e.motivo_situacao_cadastral,
        e.cnae_fiscal_principal,
        e.cnae_fiscal_secundaria,
        e.uf,
        e.municipio,
        e.ddd_1,
        e.telefone_1,
        e.ddd_2,
        e.telefone_2,
        e.correio_eletronico,
        e.data_inicio_atividade,
        e.identificador_matriz_filial,
        e.bairro,
        e.logradouro,
        e.numero,
        e.cep
    {PROSPECT_FROM_BASE}
    {{where}}
    ORDER BY e.cnpj
    LIMIT %s OFFSET %s
) base
LEFT JOIN simples s ON s.cnpj_basico = base.cnpj_basico
LEFT JOIN cnaes c ON c.codigo = base.cnae_fiscal_principal
LEFT JOIN municipios mu ON mu.codigo = base.municipio
LEFT JOIN naturezas_juridicas nj ON nj.codigo = base.natureza_juridica
LEFT JOIN motivos m ON m.codigo = base.motivo_situacao_cadastral
"""

_PROSPECT_EXPORT_SELECT = f"""
SELECT
    base.cnpj,
    base.razao_social,
    base.nome_fantasia,
    {_SQL_TIPO_ESTAB} AS tipo_estabelecimento,
    {_SQL_SIT_DESC} AS situacao_descricao,
    {_SQL_PORTE_DESC} AS porte_descricao,
    base.capital_social,
    nj.descricao AS natureza_descricao,
    base.cnae_fiscal_principal,
    c.descricao AS cnae_descricao,
    base.uf,
    mu.nome AS municipio_nome,
    base.bairro,
    base.logradouro,
    base.numero,
    base.cep,
    {_SQL_TELEFONE} AS telefone,
    {_SQL_TELEFONE_2} AS telefone_2,
    {_SQL_EMAIL} AS email,
    s.opcao_simples,
    base.data_inicio_atividade,
    CASE
        WHEN base.data_inicio_atividade IS NULL THEN NULL
        ELSE EXTRACT(YEAR FROM AGE(CURRENT_DATE, base.data_inicio_atividade))::int
    END AS idade_anos,
    NULL::text AS socio_admin_nome,
    0 AS qtd_socios,
    0 AS qtd_filiais
FROM (
    SELECT
        e.cnpj,
        e.cnpj_basico,
        emp.razao_social,
        e.nome_fantasia,
        emp.porte,
        emp.capital_social,
        emp.natureza_juridica,
        e.situacao_cadastral,
        e.cnae_fiscal_principal,
        e.uf,
        e.municipio,
        e.ddd_1,
        e.telefone_1,
        e.ddd_2,
        e.telefone_2,
        e.correio_eletronico,
        e.data_inicio_atividade,
        e.identificador_matriz_filial,
        e.bairro,
        e.logradouro,
        e.numero,
        e.cep
    {PROSPECT_FROM_BASE}
    {{where}}
    ORDER BY e.cnpj
    LIMIT %s
) base
LEFT JOIN simples s ON s.cnpj_basico = base.cnpj_basico
LEFT JOIN cnaes c ON c.codigo = base.cnae_fiscal_principal
LEFT JOIN municipios mu ON mu.codigo = base.municipio
LEFT JOIN naturezas_juridicas nj ON nj.codigo = base.natureza_juridica
"""


def _enrich_prospecto(item: dict[str, Any]) -> None:
    if item.get("data_inicio_atividade"):
        item["data_inicio_atividade"] = item["data_inicio_atividade"].isoformat()
    if item.get("capital_social") is not None:
        item["capital_social"] = float(item["capital_social"])
    if item.get("idade_anos") is not None:
        item["idade_anos"] = int(item["idade_anos"])
    if item.get("qtd_socios") is not None:
        item["qtd_socios"] = int(item["qtd_socios"])
    if item.get("qtd_filiais") is not None:
        item["qtd_filiais"] = int(item["qtd_filiais"])


@app.get("/api/health")
def health():
    return {"ok": True, "status": "up"}


@app.post("/api/leads", response_model=LeadCaptureResponse)
async def capture_lead(payload: LeadCaptureRequest, request: Request):
    limiter.check(f"leads:ip:{client_ip(request)}", limit=LEADS_RL_PER_MIN, window_sec=60)
    cfg = get_settings()
    if not cfg.kommo_token.strip():
        raise HTTPException(status_code=503, detail="Captura de leads indisponível no momento")

    nome = payload.nome.strip()
    email = str(payload.email).strip().lower()
    whatsapp = payload.whatsapp.strip()
    if not re.search(r"\d{8,}", whatsapp):
        raise HTTPException(status_code=422, detail="Informe um WhatsApp válido")

    try:
        created = await create_radar_lead(
            token=cfg.kommo_token,
            subdomain=cfg.kommo_subdomain.strip() or "symbius",
            nome=nome,
            email=email,
            whatsapp=whatsapp,
            pipeline_id=cfg.kommo_pipeline_id,
            status_id=cfg.kommo_status_id,
            tag_id=cfg.kommo_tag_id,
            bot_id=cfg.kommo_bot_id,
            wa_source_id=cfg.kommo_wa_source_id,
        )
    except Exception as err:
        # Log detalhe interno; resposta ao cliente permanece genérica.
        import logging

        logging.getLogger("radar.kommo").exception("Falha ao criar lead no Kommo: %s", err)
        raise HTTPException(
            status_code=502,
            detail="Não foi possível registrar seu contato. Tente novamente em instantes.",
        ) from err

    lead_id = None
    if isinstance(created, dict):
        raw_id = created.get("id")
        if isinstance(raw_id, int):
            lead_id = raw_id
    return LeadCaptureResponse(lead_id=lead_id)


@app.post("/api/auth/login")
def login(payload: LoginRequest, request: Request):
    ip = client_ip(request)
    email = str(payload.email).strip().lower()
    limiter.check(f"login:ip:{ip}", limit=30, window_sec=60)
    limiter.check(f"login:email:{email}", limit=10, window_sec=300)

    user = fetch_user_by_email(email)
    # Timing uniforme: sempre verifica hash (dummy se usuário inexistente)
    hashed = user["password_hash"] if user else DUMMY_PASSWORD_HASH
    password_ok = verify_password(payload.password, hashed)
    if not user or not password_ok or not user["ativo"]:
        raise HTTPException(status_code=401, detail="E-mail ou senha inválidos")

    if user.get("role") == "admin" and user.get("mfa_enabled"):
        return {
            "mfa_required": True,
            "mfa_token": create_mfa_pending_token(user),
            "token_type": "bearer",
        }

    mark_login(user["id"])
    token = create_access_token(user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": row_to_public(user),
    }


@app.post("/api/auth/mfa/verify", response_model=TokenResponse)
def auth_mfa_verify(payload: MfaVerifyRequest, request: Request):
    limiter.check(f"mfa:ip:{client_ip(request)}", limit=20, window_sec=300)
    return complete_mfa_login(payload.mfa_token, payload.code)


class GoogleAuthRequest(BaseModel):
    credential: str = Field(..., min_length=20)
    nome: Optional[str] = None
    telefone: Optional[str] = None
    attribution: Optional[dict[str, Any]] = None
    qualification: Optional[dict[str, Any]] = None
    # Meta CAPI / Pixel (cookies _fbp/_fbc e URL da página de origem)
    meta_fbp: Optional[str] = Field(default=None, max_length=256)
    meta_fbc: Optional[str] = Field(default=None, max_length=512)
    meta_source_url: Optional[str] = Field(default=None, max_length=1024)


@app.get("/api/auth/google-config")
def auth_google_config():
    client_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    return {"enabled": bool(client_id), "client_id": client_id}


@app.post("/api/auth/google")
def auth_google(payload: GoogleAuthRequest, request: Request):
    import json
    import secrets
    from datetime import datetime, timedelta, timezone
    import httpx
    from app import billing as billing_mod
    from app import mercadopago as mp_mod
    from app.attribution import build_origem
    from app.auth import hash_password

    ip = client_ip(request)
    limiter.check(f"google:ip:{ip}", limit=30, window_sec=60)

    client_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    if not client_id:
        raise HTTPException(status_code=503, detail="Login com Google não configurado.")

    try:
        resp = httpx.get(
            "https://oauth2.googleapis.com/tokeninfo",
            params={"id_token": payload.credential},
            timeout=8.0,
        )
    except Exception:
        raise HTTPException(status_code=502, detail="Não foi possível validar o token do Google.")

    if resp.status_code != 200:
        raise HTTPException(status_code=401, detail="Token do Google inválido ou expirado.")

    info = resp.json()
    if info.get("aud") != client_id:
        raise HTTPException(status_code=401, detail="Token do Google não pertence a este aplicativo.")
    if info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise HTTPException(status_code=401, detail="Emissor do token do Google inválido.")
    if str(info.get("email_verified", "")).lower() != "true":
        raise HTTPException(status_code=401, detail="E-mail da conta Google não verificado.")

    email = str(info.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=401, detail="Conta Google sem e-mail.")
    google_name = str(info.get("name") or email.split("@")[0]).strip()

    user = fetch_user_by_email(email)
    if user:
        if not user["ativo"]:
            raise HTTPException(status_code=401, detail="Conta desativada.")
        if user.get("role") == "admin" and user.get("mfa_enabled"):
            return {
                "mfa_required": True,
                "mfa_token": create_mfa_pending_token(user),
                "token_type": "bearer",
            }
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("UPDATE usuarios SET ultimo_login = NOW() WHERE id = %s", (user["id"],))
            conn.commit()
        token = create_access_token(user)
        return {
            "access_token": token,
            "token_type": "bearer",
            "user": row_to_public(user),
            "is_new_user": False,
        }

    # Usuário novo: exige WhatsApp (10-11 dígitos) e Nome antes de criar a conta trial
    phone_digits = "".join(ch for ch in (payload.telefone or "") if ch.isdigit())
    if len(phone_digits) < 10 or len(phone_digits) > 11:
        return {
            "needs_profile": True,
            "email": email,
            "nome": (payload.nome or google_name).strip(),
        }

    final_name = (payload.nome or google_name).strip() or email.split("@")[0]
    trial_hours = mp_mod.trial_hours()
    trial_days = mp_mod.trial_days()
    expires = datetime.now(timezone.utc) + timedelta(hours=trial_hours)
    canal, detalhe = build_origem(
        payload.attribution,
        qualification=payload.qualification,
    )
    detalhe = {**detalhe, "auth_provider": "google"}

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO usuarios (
                email, nome, password_hash, role, ativo, telefone,
                subscription_status, access_expires_at, plan_price_cents, origem, ultimo_login,
                origem_canal, origem_detalhe
            ) VALUES (
                %s, %s, %s, 'cliente', TRUE, %s,
                'trialing', %s, %s, 'google', NOW(),
                %s, %s::jsonb
            )
            RETURNING *
            """,
            (
                email,
                final_name,
                hash_password(secrets.token_urlsafe(32)),
                phone_digits,
                expires,
                mp_mod.plan_price_cents(),
                canal,
                json.dumps(detalhe, ensure_ascii=False),
            ),
        )
        row = dict(cur.fetchone())
        conn.commit()

    billing_mod.log_subscription_event(
        row["id"],
        "trial_started",
        f"Trial {trial_hours}h via Google",
    )

    # Meta CAPI: CompleteRegistration server-side (dedupe com o Pixel via event_id)
    from app import meta_capi
    from app.email import app_base_url
    from app.meta_capi import client_ip_from_headers

    base_url = app_base_url().rstrip("/")
    source_url = (payload.meta_source_url or "").strip()
    if not source_url.startswith(base_url):
        source_url = f"{base_url}/login"
    meta_event_id: Optional[str] = None
    try:
        meta_event_id = meta_capi.track_complete_registration(
            user_id=int(row["id"]),
            email=email,
            phone=phone_digits,
            nome=final_name,
            client_ip=client_ip_from_headers(request.headers, ip),
            user_agent=request.headers.get("user-agent"),
            fbp=payload.meta_fbp,
            fbc=payload.meta_fbc,
            event_source_url=source_url,
        )
    except Exception:  # noqa: BLE001 — tracking nunca derruba o cadastro
        import logging

        logging.getLogger("radar.meta_capi").exception("Falha ao enviar CompleteRegistration (Google)")

    token = create_access_token(row)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": row_to_public(row),
        "is_new_user": True,
        "trial_started": True,
        "trial_hours": trial_hours,
        "trial_days": trial_days,
        "meta_event_id": meta_event_id,
    }


@app.post("/api/auth/logout")
def auth_logout(user: dict[str, Any] = Depends(get_current_user)):
    bump_token_version(int(user["id"]))
    return {"ok": True}


@app.get("/api/auth/me")
def auth_me(user: dict[str, Any] = Depends(get_current_user)):
    return row_to_public(user)


@app.post("/api/auth/forgot-password")
def auth_forgot_password(payload: ForgotPasswordRequest, request: Request):
    enforce_forgot_rate_limits(request, str(payload.email))
    return request_password_reset(str(payload.email))


@app.post("/api/auth/reset-password")
def auth_reset_password(payload: ResetPasswordRequest):
    return reset_password(payload.token, payload.password)


@app.get("/api/admin/mfa")
def admin_mfa_status(admin: dict[str, Any] = Depends(get_current_admin)):
    return mfa_status(admin)


@app.post("/api/admin/mfa/setup")
def admin_mfa_setup(admin: dict[str, Any] = Depends(get_current_admin)):
    return setup_mfa(admin)


@app.post("/api/admin/mfa/enable")
def admin_mfa_enable(
    payload: MfaEnableRequest,
    admin: dict[str, Any] = Depends(get_current_admin),
):
    return enable_mfa(admin, payload.code)


@app.post("/api/admin/mfa/disable")
def admin_mfa_disable(
    payload: MfaDisableRequest,
    admin: dict[str, Any] = Depends(get_current_admin),
):
    return disable_mfa(admin, payload.code, payload.password)


@app.get("/api/billing/config")
def api_billing_config():
    return billing_config()


@app.post("/api/billing/checkout-account")
def api_billing_checkout_account(
    payload: CheckoutAccountRequest,
    request: Request,
    actor: Optional[dict[str, Any]] = Depends(get_optional_user),
):
    from app.meta_capi import client_ip_from_headers

    return register_checkout_account(
        payload,
        actor=actor,
        client_ip=client_ip_from_headers(
            request.headers,
            fallback=request.client.host if request.client else None,
        ),
        user_agent=request.headers.get("user-agent"),
    )


@app.post("/api/billing/signup-pay")
def api_billing_signup_pay(
    payload: SignupPayRequest,
    request: Request,
    actor: Optional[dict[str, Any]] = Depends(get_optional_user),
):
    from app.meta_capi import client_ip_from_headers

    return signup_and_pay(
        payload,
        actor=actor,
        client_ip=client_ip_from_headers(
            request.headers,
            fallback=request.client.host if request.client else None,
        ),
        user_agent=request.headers.get("user-agent"),
    )


@app.get("/api/billing/payment/{payment_id}")
def api_billing_payment(
    payment_id: str,
    actor: dict[str, Any] = Depends(get_current_user),
):
    return get_payment_status(payment_id, actor=actor)


@app.post("/api/billing/webhook")
async def api_billing_webhook(request: Request):
    body = {}
    try:
        body = await request.json()
    except Exception:
        body = {}
    raw_qs = request.query_params
    data_id = raw_qs.get("data.id") or raw_qs.get("id")
    if isinstance(body, dict):
        data = body.get("data") or {}
        data_id = data_id or data.get("id") or body.get("id")
    x_sig = request.headers.get("x-signature")
    x_rid = request.headers.get("x-request-id")
    if not verify_webhook_signature(
        x_signature=x_sig,
        x_request_id=x_rid,
        data_id=str(data_id) if data_id else None,
    ):
        raise HTTPException(status_code=401, detail="Assinatura inválida")
    return handle_webhook(body if isinstance(body, dict) else {}, data_id=str(data_id) if data_id else None)


@app.get("/api/internal/billing-jobs")
def api_billing_jobs(
    request: Request,
    token: str = Query(""),
):
    expected = (get_settings().billing_jobs_token or os.getenv("BILLING_JOBS_TOKEN") or "").strip()
    header_token = (request.headers.get("x-billing-jobs-token") or "").strip()
    provided = header_token or token
    if not expected or provided != expected:
        raise HTTPException(status_code=404, detail="Not found")
    return run_billing_jobs()


@app.get("/api/admin/usuarios")
def admin_list_users(
    q: Optional[str] = None,
    status: Optional[str] = None,
    _: dict[str, Any] = Depends(get_current_admin),
):
    return list_users_enriched(q=q, status=status)


@app.get("/api/admin/usuarios/{user_id}")
def admin_user_detail(user_id: int, _: dict[str, Any] = Depends(get_current_admin)):
    return user_detail(user_id)


@app.post("/api/admin/usuarios")
def admin_create_user(
    payload: UserCreate,
    _: dict[str, Any] = Depends(get_current_admin),
):
    return create_user(payload)


@app.patch("/api/admin/usuarios/{user_id}")
def admin_update_user(
    user_id: int,
    payload: UserUpdate,
    _: dict[str, Any] = Depends(get_current_admin),
):
    return update_user(user_id, payload)


@app.patch("/api/admin/usuarios/{user_id}/billing")
def admin_patch_user_billing(
    user_id: int,
    payload: AdminUserPatch,
    _: dict[str, Any] = Depends(get_current_admin),
):
    return patch_user_admin(user_id, payload)


@app.get("/api/admin/finance/summary")
def admin_finance_summary(_: dict[str, Any] = Depends(get_current_admin)):
    return finance_summary()


@app.get("/api/admin/finance/timeseries")
def admin_finance_timeseries(
    range: str = Query("30d", alias="range"),
    _: dict[str, Any] = Depends(get_current_admin),
):
    return finance_timeseries(range)


@app.get("/api/admin/pagamentos")
def admin_pagamentos(
    status: Optional[str] = None,
    method: Optional[str] = None,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    _: dict[str, Any] = Depends(get_current_admin),
):
    return list_payments(status=status, method=method, limit=limit, offset=offset)


@app.get("/api/admin/pagamentos/export")
def admin_pagamentos_export(
    status: Optional[str] = None,
    method: Optional[str] = None,
    _: dict[str, Any] = Depends(get_current_admin),
):
    content = payments_csv(status=status, method=method)
    return StreamingResponse(
        iter([content]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=pagamentos.csv"},
    )


@app.get("/api/admin/settings/mercadopago")
def admin_get_mp(_: dict[str, Any] = Depends(get_current_admin)):
    return get_mp_settings_public()


@app.put("/api/admin/settings/mercadopago")
def admin_put_mp(
    payload: MpSettingsPayload,
    _: dict[str, Any] = Depends(get_current_admin),
):
    return save_mp_settings(payload)


@app.post("/api/admin/settings/mercadopago/test")
def admin_test_mp(
    payload: Optional[MpSettingsPayload] = None,
    _: dict[str, Any] = Depends(get_current_admin),
):
    token = payload.access_token if payload else None
    return test_mp_connection(token)


@app.post("/api/admin/settings/mercadopago/oauth/start")
def admin_mp_oauth_start(admin: dict[str, Any] = Depends(get_current_admin)):
    return start_mp_oauth(int(admin["id"]))


@app.get("/api/admin/settings/mercadopago/oauth/callback")
def admin_mp_oauth_callback(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
):
    base = (os.getenv("APP_BASE_URL") or "https://radar.symbius.com.br").rstrip("/")
    if error:
        return RedirectResponse(
            f"{base}/admin/configuracoes?mp=error&detail={error}",
            status_code=302,
        )
    if not code or not state:
        return RedirectResponse(
            f"{base}/admin/configuracoes?mp=error&detail=missing_code",
            status_code=302,
        )
    try:
        complete_mp_oauth(code=code, state=state)
    except HTTPException as exc:
        detail = exc.detail if isinstance(exc.detail, str) else "oauth_failed"
        from urllib.parse import quote

        return RedirectResponse(
            f"{base}/admin/configuracoes?mp=error&detail={quote(str(detail)[:120])}",
            status_code=302,
        )
    return RedirectResponse(f"{base}/admin/configuracoes?mp=connected", status_code=302)


@app.post("/api/admin/settings/mercadopago/disconnect")
def admin_mp_disconnect(_: dict[str, Any] = Depends(get_current_admin)):
    return disconnect_mp()


@app.post("/api/admin/settings/email-test")
def admin_email_test(
    to: Optional[str] = None,
    admin: dict[str, Any] = Depends(get_current_admin),
):
    dest = (to or admin.get("email") or "").strip()
    if not dest:
        raise HTTPException(status_code=400, detail="Informe o e-mail de destino")
    result = send_email("test", dest, {"to": dest}, user_id=admin.get("id"))
    return result


class EmailUnsubscribeRequest(BaseModel):
    u: int = Field(..., ge=1)
    t: str = Field(..., min_length=16, max_length=128)
    opt_out: bool = True


@app.get("/api/email/unsubscribe")
def api_email_unsubscribe_get(
    u: int = Query(..., ge=1),
    t: str = Query(..., min_length=16, max_length=128),
    opt_out: bool = Query(True),
):
    if not verify_unsubscribe_token(u, t):
        raise HTTPException(status_code=400, detail="Link inválido ou expirado")
    if not set_lifecycle_opt_out(u, opt_out):
        raise HTTPException(status_code=404, detail="Conta não encontrada")
    return {
        "ok": True,
        "opt_out": opt_out,
        "message": (
            "Você não receberá mais lembretes comerciais."
            if opt_out
            else "Lembretes comerciais reativados."
        ),
    }


@app.post("/api/email/unsubscribe")
def api_email_unsubscribe_post(payload: EmailUnsubscribeRequest):
    if not verify_unsubscribe_token(payload.u, payload.t):
        raise HTTPException(status_code=400, detail="Link inválido ou expirado")
    if not set_lifecycle_opt_out(payload.u, payload.opt_out):
        raise HTTPException(status_code=404, detail="Conta não encontrada")
    return {
        "ok": True,
        "opt_out": payload.opt_out,
        "message": (
            "Você não receberá mais lembretes comerciais."
            if payload.opt_out
            else "Lembretes comerciais reativados."
        ),
    }


class SmartParseRequest(BaseModel):
    q: str = Field(default="", max_length=240)


_NICHOS_CACHE: dict[str, Any] = {"ts": 0.0, "rows": []}


def _load_nichos_cache() -> list[dict[str, Any]]:
    now = time.monotonic()
    cached = _NICHOS_CACHE["rows"]
    if cached and (now - _NICHOS_CACHE["ts"]) < _MUNICIPIOS_TTL:
        return cached
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT slug, nome FROM nichos ORDER BY nome")
            rows = [dict(r) for r in cur.fetchall()]
        _NICHOS_CACHE["rows"] = rows
        _NICHOS_CACHE["ts"] = now
        return rows
    except Exception:
        return []


@app.post("/api/smart-parse")
def smart_parse(
    payload: SmartParseRequest,
    _user: dict[str, Any] = Depends(require_active_user),
):
    from app.smart_search import parse_smart_query

    return parse_smart_query(
        payload.q,
        get_municipios=_load_municipios_cache,
        get_nichos=_load_nichos_cache,
    )


_MUNICIPIOS_CACHE: dict[str, Any] = {"ts": 0.0, "rows": []}
_MUNICIPIOS_TTL = 86400.0


def _strip_accents(text: str) -> str:
    import unicodedata

    nfkd = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch)).lower()


def _load_municipios_cache() -> list[dict[str, Any]]:
    now = time.monotonic()
    cached = _MUNICIPIOS_CACHE["rows"]
    if cached and (now - _MUNICIPIOS_CACHE["ts"]) < _MUNICIPIOS_TTL:
        return cached
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT m.codigo, m.nome, e.uf, COUNT(*) AS qtd
            FROM municipios m
            JOIN estabelecimentos e ON e.municipio = m.codigo
            GROUP BY m.codigo, m.nome, e.uf
            ORDER BY qtd DESC, m.nome
            """
        )
        rows = [
            {
                "codigo": r["codigo"],
                "nome": r["nome"],
                "uf": r["uf"],
                "qtd": r["qtd"],
                "norm": _strip_accents(r["nome"] or ""),
            }
            for r in cur.fetchall()
        ]
    _MUNICIPIOS_CACHE["rows"] = rows
    _MUNICIPIOS_CACHE["ts"] = now
    return rows


@app.get("/api/municipios")
def search_municipios(
    q: str = Query(..., min_length=1),
    uf: Optional[list[str]] = Query(None),
    limit: int = Query(40, ge=1, le=80),
    _: dict[str, Any] = Depends(require_active_user),
):
    """Busca instantânea de cidades em memória (com normalização sem acento)."""
    term = _strip_accents(q.strip())
    if not term:
        return []

    ufs = {u.upper() for u in _as_list(uf)}
    rows = _load_municipios_cache()

    starts: list[dict[str, Any]] = []
    contains: list[dict[str, Any]] = []
    for r in rows:
        if ufs and r["uf"] not in ufs:
            continue
        norm = r["norm"]
        if norm.startswith(term):
            starts.append(r)
        elif term in norm:
            contains.append(r)
        if len(starts) >= limit:
            break

    matched = (starts + contains)[:limit]
    return [
        {"codigo": r["codigo"], "nome": r["nome"], "uf": r["uf"], "qtd": r["qtd"]}
        for r in matched
    ]


@app.get("/api/meta")
def meta(_: dict[str, Any] = Depends(require_active_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT DISTINCT uf FROM estabelecimentos WHERE uf IS NOT NULL ORDER BY uf")
        ufs = [r["uf"] for r in cur.fetchall()]
        # Cidades sob demanda em /api/municipios (meta completa é lenta)
        municipios: list[dict[str, Any]] = []
        cur.execute(
            """
            SELECT c.codigo, c.descricao, COUNT(*) AS qtd
            FROM estabelecimentos e
            JOIN cnaes c ON c.codigo = e.cnae_fiscal_principal
            GROUP BY c.codigo, c.descricao
            ORDER BY qtd DESC
            LIMIT 300
            """
        )
        cnaes = cur.fetchall()
        cur.execute("SELECT codigo, descricao FROM motivos ORDER BY codigo")
        motivos = cur.fetchall()

        nichos_tree: list[dict[str, Any]] = []
        try:
            cur.execute(
                """
                SELECT slug, nome_amigavel, nome_oficial, parent_slug, ordem
                FROM nichos
                ORDER BY ordem, nome_amigavel
                """
            )
            rows = cur.fetchall()
            by_parent: dict[str | None, list] = {}
            for r in rows:
                by_parent.setdefault(r["parent_slug"], []).append(r)
            for parent in by_parent.get(None, []):
                filhos = [
                    {
                        "slug": f["slug"],
                        "nome": f["nome_amigavel"],
                        "nome_oficial": f["nome_oficial"],
                    }
                    for f in by_parent.get(parent["slug"], [])
                ]
                nichos_tree.append(
                    {
                        "slug": parent["slug"],
                        "nome": parent["nome_amigavel"],
                        "nome_oficial": parent["nome_oficial"],
                        "filhos": filhos,
                    }
                )
        except Exception:  # noqa: BLE001
            nichos_tree = []

    return {
        "ufs": ufs,
        "naturezas": naturezas_para_meta(),
        "nichos": nichos_tree,
        "municipios": municipios,
        "cnaes": cnaes,
        "motivos": motivos,
        "portes": [{"codigo": k, "descricao": v} for k, v in PORTE_LABELS.items()],
        "situacoes": [{"codigo": k, "descricao": v} for k, v in SITUACAO_LABELS.items()],
    }


# ---------------------------------------------------------------------------
# CRM interno
# ---------------------------------------------------------------------------

CRM_RL_PER_MIN = 60


@app.get("/api/crm/board")
def api_crm_board(user: dict[str, Any] = Depends(require_active_user)):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.get_board(int(user["id"]))


@app.post("/api/crm/leads")
def api_crm_create_lead(
    payload: LeadCreate,
    request: Request,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    lead = crm_mod.create_lead(int(user["id"]), payload)
    persist_access_log(
        user_id=int(user["id"]),
        endpoint="/api/crm/leads",
        page=None,
        page_size=None,
        records_count=1,
        ip=client_ip(request),
    )
    return lead


@app.post("/api/crm/leads/lookup")
def api_crm_lookup_leads(
    payload: LeadLookup,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    mapping = crm_mod.lookup_leads(int(user["id"]), payload.cnpjs)
    return {"map": mapping}


@app.get("/api/crm/leads/{lead_id}")
def api_crm_get_lead(lead_id: int, user: dict[str, Any] = Depends(require_active_user)):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.get_lead(int(user["id"]), lead_id)


@app.patch("/api/crm/leads/{lead_id}")
def api_crm_patch_lead(
    lead_id: int,
    payload: LeadPatch,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.patch_lead(int(user["id"]), lead_id, payload)


@app.delete("/api/crm/leads/{lead_id}")
def api_crm_delete_lead(lead_id: int, user: dict[str, Any] = Depends(require_active_user)):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.delete_lead(int(user["id"]), lead_id)


@app.post("/api/crm/leads/{lead_id}/refresh")
def api_crm_refresh_lead(lead_id: int, user: dict[str, Any] = Depends(require_active_user)):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.refresh_lead(int(user["id"]), lead_id)


@app.get("/api/crm/leads/{lead_id}/activities")
def api_crm_list_activities(lead_id: int, user: dict[str, Any] = Depends(require_active_user)):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return {"items": crm_mod.list_activities(int(user["id"]), lead_id)}


@app.post("/api/crm/leads/{lead_id}/activities")
def api_crm_create_activity(
    lead_id: int,
    payload: crm_mod.ActivityCreate,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.create_activity(int(user["id"]), lead_id, payload)


@app.delete("/api/crm/leads/{lead_id}/activities/{activity_id}")
def api_crm_delete_activity(
    lead_id: int,
    activity_id: int,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.delete_activity(int(user["id"]), lead_id, activity_id)


@app.put("/api/crm/stages")
def api_crm_replace_stages(
    payload: StagesReplace,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.replace_stages(int(user["id"]), payload)


@app.post("/api/crm/stages")
def api_crm_create_stage(
    payload: StageCreate,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.create_stage(int(user["id"]), payload)


@app.patch("/api/crm/stages/{stage_id}")
def api_crm_patch_stage(
    stage_id: int,
    payload: StagePatch,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.patch_stage(int(user["id"]), stage_id, payload)


@app.delete("/api/crm/stages/{stage_id}")
def api_crm_delete_stage(
    stage_id: int,
    move_to: Optional[int] = Query(None),
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.delete_stage(int(user["id"]), stage_id, move_to)


@app.get("/api/crm/loss-reasons")
def api_crm_list_loss_reasons(user: dict[str, Any] = Depends(require_active_user)):
    return crm_mod.list_loss_reasons(int(user["id"]))


@app.put("/api/crm/loss-reasons")
def api_crm_replace_loss_reasons(
    payload: LossReasonsReplace,
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=CRM_RL_PER_MIN, window_sec=60)
    return crm_mod.replace_loss_reasons(int(user["id"]), payload)


@app.get("/api/crm/export")
def api_crm_export(
    q: Optional[str] = None,
    stage_id: Optional[int] = Query(None),
    user: dict[str, Any] = Depends(require_active_user),
):
    limiter.check(f"crm:user:{user['id']}", limit=12, window_sec=60)
    body = crm_mod.export_csv(int(user["id"]), q=q, stage_id=stage_id)

    def gen():
        yield body

    return StreamingResponse(
        gen(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=radar-crm.csv"},
    )


@app.get("/api/prospectos", response_model=SearchResponse)
def search_prospectos(
    request: Request,
    q: Optional[str] = None,
    situacao: Optional[str] = Query("02"),
    uf: Optional[list[str]] = Query(None),
    municipio: Optional[list[str]] = Query(None),
    setor: Optional[list[str]] = Query(None),
    cnae: Optional[str] = None,
    nicho: Optional[list[str]] = Query(None),
    natureza: Optional[str] = None,
    natureza_grupo: Optional[str] = None,
    porte: Optional[str] = None,
    opcao_simples: Optional[str] = None,
    capital_min: Optional[str] = None,
    capital_max: Optional[str] = None,
    data_inicio_de: Optional[str] = None,
    data_inicio_ate: Optional[str] = None,
    idade_min: Optional[str] = None,
    idade_max: Optional[str] = None,
    tem_telefone: Optional[bool] = None,
    tem_telefone_2: Optional[bool] = None,
    tem_email: Optional[bool] = None,
    tem_socio_admin: Optional[bool] = None,
    matriz_apenas: Optional[bool] = True,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
    user: dict[str, Any] = Depends(require_active_user),
):
    rl = effective_rate_limit(user, normal=PROSPECT_RL_PER_MIN)
    limiter.check(
        f"prospectos:user:{user['id']}",
        limit=rl,
        window_sec=60,
    )
    offset = (page - 1) * page_size
    if offset > MAX_PROSPECT_OFFSET:
        raise HTTPException(
            status_code=400,
            detail="Paginação além do limite. Refine os filtros.",
        )
    enforce_daily_quota(user, estimated=page_size)
    q_filter, needs_text_lookup = _prepare_text_q(q)
    capital_min_n = parse_money(capital_min)
    capital_max_n = parse_money(capital_max)
    idade_min_n = parse_idade(idade_min)
    idade_max_n = parse_idade(idade_max)

    with get_conn() as conn, conn.cursor() as cur:
        cnpj_basicos = None
        if needs_text_lookup and q_filter:
            cnpj_basicos = lookup_cnpjs_by_text(cur, q_filter)
            if not cnpj_basicos:
                return _empty_search(page, page_size)

        where, params = _filter_kwargs(
            q_filter if not needs_text_lookup else None,
            situacao, uf, municipio, cnae, nicho, natureza, natureza_grupo, porte,
            opcao_simples, capital_min_n, capital_max_n,
            data_inicio_de, data_inicio_ate, idade_min_n, idade_max_n,
            tem_telefone, tem_telefone_2, tem_email, tem_socio_admin, matriz_apenas,
            cnpj_basicos=cnpj_basicos,
            setor=setor,
            cur=cur,
        )

        # Contagem: exata rápida; senão estimativa (timeout curto p/ não travar UI).
        total, total_is_capped = _count_prospectos(cur, where, params)

        # LIMIT primeiro em e+emp; JOINs de dimensão só na página (evita hash de milhões).
        cur.execute(
            _PROSPECT_PAGE_SELECT.format(where=where),
            [*params, page_size, offset],
        )
        items = cur.fetchall()

        # Sócio admin em lote (1 query para a página) — evita N LATERALs
        if items:
            basicos = list({it["cnpj_basico"] for it in items if it.get("cnpj_basico")})
            if basicos:
                admin_ph = ", ".join(["%s"] * len(SOCIO_ADMIN_CODES))
                cur.execute(
                    f"""
                    SELECT DISTINCT ON (so.cnpj_basico)
                        so.cnpj_basico,
                        so.nome_socio
                    FROM socios so
                    WHERE so.cnpj_basico = ANY(%s)
                      AND so.qualificacao_socio IN ({admin_ph})
                    ORDER BY so.cnpj_basico,
                        CASE so.qualificacao_socio
                            WHEN '49' THEN 0 WHEN '05' THEN 1 WHEN '16' THEN 2 ELSE 3
                        END,
                        so.nome_socio
                    """,
                    [basicos, *SOCIO_ADMIN_CODES],
                )
                admin_map = {
                    r["cnpj_basico"]: r["nome_socio"] for r in cur.fetchall()
                }
                for item in items:
                    item["socio_admin_nome"] = admin_map.get(item["cnpj_basico"])

        for item in items:
            _enrich_prospecto(item)

    # Nunca reportar total menor que o que já foi materializado nesta página
    # (estimativa EXPLAIN pode ficar abaixo do SELECT real após timeout).
    floor_total = offset + len(items)
    if total < floor_total:
        total = floor_total
        if len(items) >= page_size:
            total_is_capped = True

    record_prospect_access(
        user_id=int(user["id"]),
        endpoint="/api/prospectos",
        page=page,
        page_size=page_size,
        records_count=len(items),
        extra={"ip": client_ip(request)},
        user=user,
    )

    return {
        "total": total,
        "total_is_capped": total_is_capped,
        "page": page,
        "page_size": page_size,
        "items": items,
    }


@app.get("/api/prospectos/{cnpj}/socios")
def list_socios(
    cnpj: str,
    request: Request,
    user: dict[str, Any] = Depends(require_active_user),
):
    rl = effective_rate_limit(user, normal=PROSPECT_RL_PER_MIN)
    limiter.check(
        f"socios:user:{user['id']}",
        limit=rl,
        window_sec=60,
    )
    enforce_daily_quota(user, estimated=20)
    digits = "".join(ch for ch in cnpj if ch.isdigit())
    if len(digits) < 8:
        raise HTTPException(status_code=400, detail="CNPJ inválido")
    cnpj_basico = digits[:8]

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                s.nome_socio,
                s.cnpj_cpf_socio,
                s.identificador_socio,
                s.qualificacao_socio,
                q.descricao AS qualificacao_descricao,
                s.data_entrada_sociedade,
                s.pais,
                p.nome AS pais_nome,
                s.faixa_etaria,
                s.nome_representante,
                s.qualificacao_representante_legal,
                qr.descricao AS qualificacao_representante_descricao
            FROM socios s
            LEFT JOIN qualificacoes q ON q.codigo = s.qualificacao_socio
            LEFT JOIN qualificacoes qr ON qr.codigo = s.qualificacao_representante_legal
            LEFT JOIN paises p ON p.codigo = s.pais
            WHERE s.cnpj_basico = %s
            ORDER BY
                CASE WHEN s.qualificacao_socio IN ('05', '10', '16', '49') THEN 0 ELSE 1 END,
                s.data_entrada_sociedade NULLS LAST,
                s.nome_socio NULLS LAST
            LIMIT 100
            """,
            (cnpj_basico,),
        )
        rows = cur.fetchall()

    items: list[dict[str, Any]] = []
    for row in rows:
        ident = row.get("identificador_socio")
        data = row.get("data_entrada_sociedade")
        qual = row.get("qualificacao_socio")
        faixa = row.get("faixa_etaria")
        items.append(
            {
                "nome_socio": row.get("nome_socio"),
                "cnpj_cpf_socio": row.get("cnpj_cpf_socio"),
                "identificador_socio": ident,
                "tipo_socio": IDENTIFICADOR_SOCIO.get(ident) if ident else None,
                "qualificacao_socio": qual,
                "qualificacao_descricao": row.get("qualificacao_descricao"),
                "eh_admin": qual in SOCIO_ADMIN_CODES if qual else False,
                "data_entrada_sociedade": data.isoformat() if data else None,
                "pais": row.get("pais"),
                "pais_nome": row.get("pais_nome"),
                "faixa_etaria": faixa,
                "faixa_etaria_descricao": FAIXA_ETARIA_LABELS.get(faixa) if faixa else None,
                "nome_representante": row.get("nome_representante"),
                "qualificacao_representante_legal": row.get("qualificacao_representante_legal"),
                "qualificacao_representante_descricao": row.get(
                    "qualificacao_representante_descricao"
                ),
            }
        )
    record_prospect_access(
        user_id=int(user["id"]),
        endpoint="/api/prospectos/socios",
        records_count=len(items),
        extra={
            "cnpj_prefix": "".join(ch for ch in cnpj if ch.isdigit())[:8],
            "ip": client_ip(request),
        },
        user=user,
    )
    return items


# Exportação da lista filtrada: admin e a conta operacional do Radar.
_EXPORT_ALLOWED_EMAILS = frozenset({"raul@symbius.com.br"})
_EXPORT_COLUMNS = (
    ("cnpj", "CNPJ"),
    ("razao_social", "Razão social"),
    ("nome_fantasia", "Nome fantasia"),
    ("tipo_estabelecimento", "Tipo"),
    ("situacao_descricao", "Situação"),
    ("porte_descricao", "Porte"),
    ("capital_social", "Capital social"),
    ("natureza_descricao", "Natureza jurídica"),
    ("cnae_fiscal_principal", "CNAE"),
    ("cnae_descricao", "Segmento"),
    ("uf", "UF"),
    ("municipio_nome", "Município"),
    ("bairro", "Bairro"),
    ("logradouro", "Logradouro"),
    ("numero", "Número"),
    ("cep", "CEP"),
    ("telefone", "Telefone"),
    ("telefone_2", "Telefone 2"),
    ("email", "E-mail"),
    ("opcao_simples", "Simples"),
    ("data_inicio_atividade", "Início da atividade"),
    ("idade_anos", "Idade (anos)"),
    ("socio_admin_nome", "Sócio administrador"),
    ("qtd_socios", "Qtd. sócios"),
    ("qtd_filiais", "Qtd. filiais"),
)


def _can_export_prospectos(user: dict[str, Any]) -> bool:
    if user.get("role") == "admin":
        return True
    email = (user.get("email") or "").strip().lower()
    return email in _EXPORT_ALLOWED_EMAILS


def _csv_cell(key: str, value: Any) -> str:
    if value is None:
        return ""
    if key == "cnpj":
        digits = "".join(ch for ch in str(value) if ch.isdigit()).zfill(14)
        return f'="{digits}"'
    if key in {"telefone", "telefone_2", "cep", "cnae_fiscal_principal"}:
        text = str(value).strip()
        return f'="{text}"' if text else ""
    if key == "capital_social":
        try:
            return f"{float(value):.2f}".replace(".", ",")
        except (TypeError, ValueError):
            return str(value)
    if key == "data_inicio_atividade" and hasattr(value, "strftime"):
        return value.strftime("%d/%m/%Y")
    if key == "opcao_simples":
        code = str(value).strip().upper()
        return {"S": "Sim", "N": "Não"}.get(code, str(value))
    return str(value)


@app.get("/api/prospectos/export")
def export_prospectos(
    request: Request,
    q: Optional[str] = None,
    situacao: Optional[str] = Query("02"),
    uf: Optional[list[str]] = Query(None),
    municipio: Optional[list[str]] = Query(None),
    setor: Optional[list[str]] = Query(None),
    cnae: Optional[str] = None,
    nicho: Optional[list[str]] = Query(None),
    natureza: Optional[str] = None,
    natureza_grupo: Optional[str] = None,
    porte: Optional[str] = None,
    opcao_simples: Optional[str] = None,
    capital_min: Optional[str] = None,
    capital_max: Optional[str] = None,
    data_inicio_de: Optional[str] = None,
    data_inicio_ate: Optional[str] = None,
    idade_min: Optional[str] = None,
    idade_max: Optional[str] = None,
    tem_telefone: Optional[bool] = None,
    tem_telefone_2: Optional[bool] = None,
    tem_email: Optional[bool] = None,
    tem_socio_admin: Optional[bool] = None,
    matriz_apenas: Optional[bool] = True,
    limit: int = Query(10000, ge=1, le=10000),
    user: dict[str, Any] = Depends(require_active_user),
):
    if not _can_export_prospectos(user):
        raise HTTPException(status_code=403, detail="Exportação indisponível")
    rl = effective_rate_limit(user, normal=6)
    limiter.check(f"export:user:{user['id']}", limit=rl, window_sec=60)
    if user.get("role") != "admin":
        remaining = daily_quota_limit() - get_daily_usage(int(user["id"]))
        if remaining <= 0:
            raise HTTPException(
                status_code=429,
                detail="Limite diário de consultas atingido. Tente amanhã ou refine os filtros.",
            )
        limit = min(limit, remaining)
    q_filter, needs_text_lookup = _prepare_text_q(q)
    capital_min_n = parse_money(capital_min)
    capital_max_n = parse_money(capital_max)
    idade_min_n = parse_idade(idade_min)
    idade_max_n = parse_idade(idade_max)

    def generate():
        import csv
        from io import StringIO

        exported = 0
        buf = StringIO()
        writer = csv.writer(buf, delimiter=";", lineterminator="\r\n")
        yield "\ufeff"
        writer.writerow([label for _, label in _EXPORT_COLUMNS])
        yield buf.getvalue()
        buf.seek(0)
        buf.truncate(0)

        with get_conn() as conn, conn.cursor() as cur:
            cnpj_basicos = None
            if needs_text_lookup and q_filter:
                cnpj_basicos = lookup_cnpjs_by_text(cur, q_filter)
                if not cnpj_basicos:
                    return

            where, params = _filter_kwargs(
                q_filter if not needs_text_lookup else None,
                situacao, uf, municipio, cnae, nicho, natureza, natureza_grupo, porte,
                opcao_simples, capital_min_n, capital_max_n,
                data_inicio_de, data_inicio_ate, idade_min_n, idade_max_n,
                tem_telefone, tem_telefone_2, tem_email, tem_socio_admin, matriz_apenas,
                cnpj_basicos=cnpj_basicos,
                setor=setor,
                cur=cur,
            )
            cur.execute(
                _PROSPECT_EXPORT_SELECT.format(where=where),
                [*params, limit],
            )
            for row in cur:
                writer.writerow([_csv_cell(key, row.get(key)) for key, _label in _EXPORT_COLUMNS])
                exported += 1
                yield buf.getvalue()
                buf.seek(0)
                buf.truncate(0)
        record_prospect_access(
            user_id=int(user["id"]),
            endpoint="/api/prospectos/export",
            page_size=limit,
            records_count=exported,
            extra={"ip": client_ip(request)},
            user=user,
        )

    return StreamingResponse(
        generate(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=radar-prospectos.csv"},
    )


# Produção: servir SPA do Vite (frontend/dist)
_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
_SEO_STATIC_TYPES = {
    "robots.txt": "text/plain; charset=utf-8",
    "sitemap.xml": "application/xml; charset=utf-8",
    "sitemap-pages.xml": "application/xml; charset=utf-8",
    "llms.txt": "text/plain; charset=utf-8",
    "llms-full.txt": "text/plain; charset=utf-8",
    "humans.txt": "text/plain; charset=utf-8",
    "security.txt": "text/plain; charset=utf-8",
    "ai.txt": "text/plain; charset=utf-8",
    "site.webmanifest": "application/manifest+json; charset=utf-8",
}

from app import market_estimate as _market_estimate


@app.get("/api/public/nichos")
def api_public_nichos():
    return {"nichos": _market_estimate.list_public_nichos()}


@app.post("/api/public/market-estimate")
def api_public_market_estimate(
    payload: _market_estimate.MarketEstimateRequest,
    request: Request,
):
    ip = client_ip(request)
    _market_estimate.check_rate_limit(ip)
    return _market_estimate.estimate_market(
        setor=payload.setor,
        nicho=payload.nicho,
        uf=payload.uf,
        ufs=payload.ufs,
        porte=payload.porte,
    )


if os.getenv("SERVE_FRONTEND", "").strip() in {"1", "true", "yes"} and _FRONTEND_DIST.is_dir():
    assets = _FRONTEND_DIST / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.api_route("/{full_path:path}", methods=["GET", "HEAD"])
    def spa_fallback(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")
        # Não servir SPA em rotas de docs (mesmo com docs_url=None)
        if full_path in {"docs", "redoc", "openapi.json"} or full_path.startswith("docs/"):
            raise HTTPException(status_code=404, detail="Not Found")
        candidate = _FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            media = _SEO_STATIC_TYPES.get(full_path.split("/")[-1])
            if media:
                return FileResponse(candidate, media_type=media)
            return FileResponse(candidate)
        return FileResponse(_FRONTEND_DIST / "index.html")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=os.getenv("API_HOST", "0.0.0.0"),
        port=int(os.getenv("API_PORT", "8000")),
        reload=True,
    )
