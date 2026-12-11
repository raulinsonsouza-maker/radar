"""Cliente Mercado Pago (Payments + Preapproval)."""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

import httpx

from app.settings_store import get_mp_credentials

logger = logging.getLogger(__name__)

MP_API = "https://api.mercadopago.com"


# Catálogo comercial (pagamento único → N dias de acesso)
PLANS: dict[str, dict[str, Any]] = {
    "monthly": {
        "id": "monthly",
        "label": "Mensal",
        "price_cents": 4700,
        "days": 30,
        "compare_at_cents": None,
    },
    "semiannual": {
        "id": "semiannual",
        "label": "Semestral",
        "price_cents": 19700,
        "days": 180,
        "compare_at_cents": 28200,  # 6 × R$47
    },
}
DEFAULT_PLAN_ID = "semiannual"


def trial_hours() -> int:
    try:
        raw = os.getenv("TRIAL_HOURS")
        if raw is not None and raw.strip() != "":
            return max(1, int(raw))
        return 24
    except ValueError:
        return 24


def trial_days() -> int:
    try:
        raw = os.getenv("TRIAL_DAYS")
        if raw is not None and raw.strip() != "":
            return max(1, int(raw))
        return max(1, trial_hours() // 24)
    except ValueError:
        return 1


def plan_price_cents() -> int:
    """Compat: preço do plano mensal (ou PLAN_PRICE_CENTS legado)."""
    try:
        override = os.getenv("PLAN_PRICE_CENTS")
        if override:
            return int(override)
    except ValueError:
        pass
    return int(PLANS["monthly"]["price_cents"])


def plan_days() -> int:
    """Compat: dias do plano mensal (ou PLAN_DAYS legado)."""
    try:
        override = os.getenv("PLAN_DAYS")
        if override:
            return int(override)
    except ValueError:
        pass
    return int(PLANS["monthly"]["days"])


def get_plan(plan_id: Optional[str]) -> dict[str, Any]:
    key = (plan_id or DEFAULT_PLAN_ID).strip().lower()
    plan = PLANS.get(key)
    if not plan:
        raise ValueError(f"Plano inválido: {plan_id}")
    return dict(plan)


def resolve_plan(
    *,
    plan_id: Optional[str] = None,
    amount_cents: Optional[int] = None,
) -> dict[str, Any]:
    """Resolve plano por id ou pelo valor cobrado (webhook / legado)."""
    if plan_id:
        try:
            return get_plan(plan_id)
        except ValueError:
            pass
    if amount_cents is not None:
        for plan in PLANS.values():
            if abs(int(amount_cents) - int(plan["price_cents"])) <= 50:
                return dict(plan)
    return get_plan(DEFAULT_PLAN_ID)


def _brl_label(cents: int) -> str:
    return f"R$ {cents / 100:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def format_plan_public(plan: dict[str, Any]) -> dict[str, Any]:
    cents = int(plan["price_cents"])
    days = int(plan["days"])
    months = max(1, round(days / 30))
    compare = plan.get("compare_at_cents")
    savings = (int(compare) - cents) if compare else 0
    per_month = int(round(cents / months))
    return {
        "id": plan["id"],
        "label": plan["label"],
        "price_cents": cents,
        "price_label": _brl_label(cents),
        "days": days,
        "months": months,
        "per_month_cents": per_month,
        "per_month_label": _brl_label(per_month),
        "compare_at_cents": int(compare) if compare else None,
        "compare_at_label": _brl_label(int(compare)) if compare else None,
        "savings_cents": savings if savings > 0 else 0,
        "savings_label": _brl_label(savings) if savings > 0 else None,
        "featured": plan["id"] == DEFAULT_PLAN_ID,
    }


def _token() -> str:
    creds = get_mp_credentials()
    token = creds.get("access_token") or ""
    if not token:
        raise RuntimeError("Mercado Pago Access Token não configurado")
    return token


def _headers(idempotency: Optional[str] = None) -> dict[str, str]:
    h = {
        "Authorization": f"Bearer {_token()}",
        "Content-Type": "application/json",
    }
    if idempotency:
        h["X-Idempotency-Key"] = idempotency
    return h


def create_payment(
    *,
    amount: float,
    description: str,
    payer_email: str,
    payer_identification: Optional[dict[str, str]] = None,
    payment_method_id: Optional[str] = None,
    token: Optional[str] = None,
    installments: int = 1,
    issuer_id: Optional[str] = None,
    external_reference: str,
    notification_url: Optional[str] = None,
    metadata: Optional[dict[str, Any]] = None,
    idempotency_key: Optional[str] = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "transaction_amount": round(amount, 2),
        "description": description,
        "external_reference": external_reference,
        "payer": {"email": payer_email},
        "metadata": metadata or {},
    }
    if payer_identification:
        body["payer"]["identification"] = payer_identification
    if notification_url:
        body["notification_url"] = notification_url
    if token:
        body["token"] = token
        body["installments"] = installments
        if payment_method_id:
            body["payment_method_id"] = payment_method_id
        if issuer_id:
            body["issuer_id"] = issuer_id
    else:
        body["payment_method_id"] = payment_method_id or "pix"

    idem = (idempotency_key or "").strip() or str(uuid.uuid4())
    with httpx.Client(timeout=40.0) as client:
        res = client.post(
            f"{MP_API}/v1/payments",
            headers=_headers(idem),
            json=body,
        )
    if res.status_code >= 400:
        logger.warning("MP payment error: %s", res.text[:800])
        raise RuntimeError(_mp_error_message(res))
    return res.json()


def get_payment(payment_id: str) -> dict[str, Any]:
    with httpx.Client(timeout=30.0) as client:
        res = client.get(
            f"{MP_API}/v1/payments/{payment_id}",
            headers=_headers(),
        )
    if res.status_code >= 400:
        raise RuntimeError(_mp_error_message(res))
    return res.json()


def create_customer(*, email: str, first_name: str, identification: Optional[dict] = None) -> dict[str, Any]:
    body: dict[str, Any] = {"email": email, "first_name": first_name}
    if identification:
        body["identification"] = identification
    with httpx.Client(timeout=30.0) as client:
        res = client.post(
            f"{MP_API}/v1/customers",
            headers=_headers(str(uuid.uuid4())),
            json=body,
        )
        if res.status_code == 400:
            # pode já existir — busca por e-mail
            search = client.get(
                f"{MP_API}/v1/customers/search",
                headers=_headers(),
                params={"email": email},
            )
            if search.status_code < 400:
                results = (search.json() or {}).get("results") or []
                if results:
                    return results[0]
        if res.status_code >= 400:
            raise RuntimeError(_mp_error_message(res))
        return res.json()


def create_preapproval(
    *,
    payer_email: str,
    card_token_id: str,
    reason: str,
    amount: float,
    external_reference: str,
    back_url: str,
    start_date: Optional[datetime] = None,
) -> dict[str, Any]:
    auto: dict[str, Any] = {
        "frequency": 1,
        "frequency_type": "months",
        "transaction_amount": round(amount, 2),
        "currency_id": "BRL",
    }
    if start_date is not None:
        if start_date.tzinfo is None:
            start_date = start_date.replace(tzinfo=timezone.utc)
        auto["start_date"] = start_date.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    body = {
        "reason": reason,
        "external_reference": external_reference,
        "payer_email": payer_email,
        "card_token_id": card_token_id,
        "auto_recurring": auto,
        "back_url": back_url,
        "status": "authorized",
    }
    with httpx.Client(timeout=40.0) as client:
        res = client.post(
            f"{MP_API}/preapproval",
            headers=_headers(str(uuid.uuid4())),
            json=body,
        )
    if res.status_code >= 400:
        logger.warning("MP preapproval error: %s", res.text[:800])
        raise RuntimeError(_mp_error_message(res))
    return res.json()


def cancel_preapproval(preapproval_id: str) -> dict[str, Any]:
    with httpx.Client(timeout=30.0) as client:
        res = client.put(
            f"{MP_API}/preapproval/{preapproval_id}",
            headers=_headers(str(uuid.uuid4())),
            json={"status": "cancelled"},
        )
    if res.status_code >= 400:
        raise RuntimeError(_mp_error_message(res))
    return res.json()


def get_preapproval(preapproval_id: str) -> dict[str, Any]:
    with httpx.Client(timeout=30.0) as client:
        res = client.get(
            f"{MP_API}/preapproval/{preapproval_id}",
            headers=_headers(),
        )
    if res.status_code >= 400:
        raise RuntimeError(_mp_error_message(res))
    return res.json()


def test_credentials(access_token: str) -> dict[str, Any]:
    with httpx.Client(timeout=20.0) as client:
        res = client.get(
            f"{MP_API}/users/me",
            headers={"Authorization": f"Bearer {access_token}"},
        )
    if res.status_code >= 400:
        raise RuntimeError(_mp_error_message(res))
    data = res.json()
    return {
        "ok": True,
        "id": data.get("id"),
        "nickname": data.get("nickname"),
        "email": data.get("email"),
    }


def verify_webhook_signature(
    *,
    x_signature: Optional[str],
    x_request_id: Optional[str],
    data_id: Optional[str],
    max_age_sec: int = 300,
) -> bool:
    """Valida x-signature do MP. Sempre exige secret (fail-closed)."""
    secret = (os.getenv("MP_WEBHOOK_SECRET") or "").strip()
    if not secret:
        logger.error("MP_WEBHOOK_SECRET ausente — webhook rejeitado")
        return False
    if not x_signature or not data_id:
        return False
    parts = {}
    for chunk in x_signature.split(","):
        if "=" in chunk:
            k, v = chunk.split("=", 1)
            parts[k.strip()] = v.strip()
    ts = parts.get("ts")
    v1 = parts.get("v1")
    if not ts or not v1:
        return False
    try:
        ts_i = int(ts)
    except ValueError:
        return False
    now = int(datetime.now(timezone.utc).timestamp())
    if abs(now - ts_i) > max_age_sec:
        logger.warning("Webhook MP rejeitado: ts fora da janela (%s)", ts)
        return False
    manifest = f"id:{data_id};request-id:{x_request_id or ''};ts:{ts};"
    digest = hmac.new(secret.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(digest, v1)


def _mp_error_message(res: httpx.Response) -> str:
    try:
        data = res.json()
        msg = data.get("message") or data.get("error") or res.text
        if isinstance(msg, dict):
            msg = str(msg)
        cause = data.get("cause")
        cause_desc = ""
        if isinstance(cause, list) and cause:
            cause_desc = str(cause[0].get("description") or cause[0].get("code") or "")
        blob = f"{msg} {cause_desc}".lower()
        if "identification" in blob or "2067" in blob:
            return "CPF/CNPJ inválido para o Mercado Pago. Informe um documento real e tente de novo."
        if "without key enabled for qr" in blob or "13253" in blob:
            return (
                "Pix indisponível nesta conta Mercado Pago: cadastre uma chave Pix "
                "(preferencialmente aleatória) em mercadopago.com.br e tente novamente."
            )
        if "invalid email" in blob or "payer.email" in blob:
            return "E-mail inválido para o pagamento. Confira o e-mail da conta."
        return f"Mercado Pago: {msg}"
    except Exception:
        return f"Mercado Pago HTTP {res.status_code}"


def exchange_oauth_code(
    *,
    client_id: str,
    client_secret: str,
    code: str,
    redirect_uri: str,
) -> dict[str, Any]:
    body = {
        "client_id": client_id,
        "client_secret": client_secret,
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
    }
    with httpx.Client(timeout=30.0) as client:
        res = client.post(
            f"{MP_API}/oauth/token",
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            json=body,
        )
    if res.status_code >= 400:
        logger.warning("MP oauth token error: %s", res.text[:800])
        raise RuntimeError(_mp_error_message(res))
    return res.json()


def refresh_oauth_token(
    *,
    client_id: str,
    client_secret: str,
    refresh_token: str,
) -> dict[str, Any]:
    body = {
        "client_id": client_id,
        "client_secret": client_secret,
        "grant_type": "refresh_token",
        "refresh_token": refresh_token,
    }
    with httpx.Client(timeout=30.0) as client:
        res = client.post(
            f"{MP_API}/oauth/token",
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            json=body,
        )
    if res.status_code >= 400:
        raise RuntimeError(_mp_error_message(res))
    return res.json()


def build_oauth_authorize_url(
    *,
    client_id: str,
    redirect_uri: str,
    state: str,
) -> str:
    from urllib.parse import urlencode

    q = urlencode(
        {
            "client_id": client_id,
            "response_type": "code",
            "platform_id": "mp",
            "state": state,
            "redirect_uri": redirect_uri,
        }
    )
    return f"https://auth.mercadopago.com/authorization?{q}"


def extract_pix_qr(payment: dict[str, Any]) -> dict[str, Optional[str]]:
    poi = payment.get("point_of_interaction") or {}
    tx = poi.get("transaction_data") or {}
    return {
        "qr_code": tx.get("qr_code"),
        "qr_code_base64": tx.get("qr_code_base64"),
        "ticket_url": tx.get("ticket_url"),
    }
