"""Billing: signup/pay, ativação, webhook, recorrência."""

from __future__ import annotations

import json
import logging
import hashlib
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import HTTPException
from pydantic import BaseModel, EmailStr, Field, field_validator

from app.auth import (
    create_access_token,
    fetch_user_by_email,
    fetch_user_by_id,
    get_conn,
    hash_password,
    row_to_public,
    verify_password,
)
from app.email import app_base_url, send_email
from app import mercadopago as mp
from app.security_policy import (
    MIN_PASSWORD_LEN,
    assert_payable_email,
    validate_password_strength,
    validate_signup_password,
)
from app.settings_store import get_mp_credentials
from app import meta_capi
from app.attribution import build_origem

logger = logging.getLogger(__name__)

# Tolerância de arredondamento (1 centavo)
_AMOUNT_TOLERANCE_CENTS = 1


def _is_repeated_digits(digits: str) -> bool:
    return len(digits) > 0 and digits == digits[0] * len(digits)


def _is_valid_cpf(digits: str) -> bool:
    if len(digits) != 11 or _is_repeated_digits(digits):
        return False
    total = sum(int(digits[i]) * (10 - i) for i in range(9))
    mod = (total * 10) % 11
    if mod == 10:
        mod = 0
    if mod != int(digits[9]):
        return False
    total = sum(int(digits[i]) * (11 - i) for i in range(10))
    mod = (total * 10) % 11
    if mod == 10:
        mod = 0
    return mod == int(digits[10])


def _is_valid_cnpj(digits: str) -> bool:
    if len(digits) != 14 or _is_repeated_digits(digits):
        return False
    w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    total = sum(int(digits[i]) * w1[i] for i in range(12))
    mod = total % 11
    d1 = 0 if mod < 2 else 11 - mod
    if d1 != int(digits[12]):
        return False
    total = sum(int(digits[i]) * w2[i] for i in range(13))
    mod = total % 11
    d2 = 0 if mod < 2 else 11 - mod
    return d2 == int(digits[13])


def _is_valid_cpf_cnpj(digits: str) -> bool:
    if len(digits) == 11:
        return _is_valid_cpf(digits)
    if len(digits) == 14:
        return _is_valid_cnpj(digits)
    return False


# DDDs brasileiros válidos (ANATEL)
_VALID_BR_DDDS = frozenset(
    {
        11, 12, 13, 14, 15, 16, 17, 18, 19,
        21, 22, 24, 27, 28,
        31, 32, 33, 34, 35, 37, 38,
        41, 42, 43, 44, 45, 46, 47, 48, 49,
        51, 53, 54, 55,
        61, 62, 63, 64, 65, 66, 67, 68, 69,
        71, 73, 74, 75, 77, 79,
        81, 82, 83, 84, 85, 86, 87, 88, 89,
        91, 92, 93, 94, 95, 96, 97, 98, 99,
    }
)


def assert_payable_document(raw: str) -> str:
    """CPF/CNPJ com dígitos verificadores — exigido pelo Mercado Pago."""
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) not in {11, 14}:
        raise ValueError(
            "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido."
        )
    if not _is_valid_cpf_cnpj(digits):
        kind = "CPF" if len(digits) == 11 else "CNPJ"
        raise ValueError(
            f"{kind} inválido — confira os dígitos verificadores."
        )
    return digits


def assert_payable_phone(raw: str) -> str:
    """Telefone BR com DDD válido (10 ou 11 dígitos), sem +55."""
    digits = re.sub(r"\D", "", raw or "")
    if digits.startswith("55") and len(digits) >= 12:
        digits = digits[2:]
    if len(digits) not in {10, 11}:
        raise ValueError(
            "Telefone inválido. Use DDD + número (10 ou 11 dígitos), "
            "ex.: (11) 99999-9999."
        )
    ddd = int(digits[:2])
    if ddd not in _VALID_BR_DDDS:
        raise ValueError("DDD inválido. Confira o código de área do telefone.")
    local = digits[2:]
    if digits == digits[0] * len(digits) or local == "0" * len(local):
        raise ValueError("Telefone inválido. Informe um número real.")
    if len(digits) == 11 and local[0] != "9":
        raise ValueError(
            "Celular deve ter 9 dígitos após o DDD e começar com 9."
        )
    if len(digits) == 10 and local[0] not in "2345":
        raise ValueError(
            "Telefone fixo inválido. Confira o número após o DDD."
        )
    return digits


class CheckoutAccountRequest(BaseModel):
    """Dados da conta — salvos no cadastro/trial. CPF/CNPJ opcional (só na cobrança)."""

    nome: str = Field(min_length=2, max_length=200)
    email: EmailStr
    telefone: str = Field(min_length=8, max_length=32)
    password: Optional[str] = Field(default=None, max_length=128)
    cpf: Optional[str] = Field(default=None, max_length=22)
    renew: bool = False  # renovação / conta já existente
    # Meta CAPI / Pixel (opcional — cookies _fbp/_fbc do browser)
    meta_fbp: Optional[str] = Field(default=None, max_length=256)
    meta_fbc: Optional[str] = Field(default=None, max_length=512)
    # Origem do cadastro (gclid, fbclid, utm_*, referrer) guardada no navegador
    attribution: Optional[dict[str, Any]] = None
    # Respostas de qualificação do funil conversacional (/comecar)
    qualification: Optional[dict[str, Any]] = None

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return assert_payable_email(str(v))

    @field_validator("password")
    @classmethod
    def normalize_password(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip()
        if not s:
            return None
        if len(s) < MIN_PASSWORD_LEN:
            raise ValueError(f"A senha deve ter pelo menos {MIN_PASSWORD_LEN} caracteres")
        return validate_signup_password(s)

    @field_validator("cpf")
    @classmethod
    def digits_cpf(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip()
        if not s:
            return None
        return assert_payable_document(s)

    @field_validator("telefone")
    @classmethod
    def normalize_phone(cls, v: str) -> str:
        return assert_payable_phone(v)


class SignupPayRequest(CheckoutAccountRequest):
    method: str = Field(pattern="^(credit_card|pix)$")
    plan_id: str = Field(default=mp.DEFAULT_PLAN_ID, min_length=3, max_length=32)
    card_token: Optional[str] = None
    payment_method_id: Optional[str] = None
    issuer_id: Optional[str] = None
    installments: int = Field(default=1, ge=1, le=6)
    auto_renew: bool = True

    @field_validator("cpf")
    @classmethod
    def require_cpf_for_payment(cls, v: Optional[str]) -> str:
        if not v:
            raise ValueError("Informe CPF ou CNPJ para concluir o pagamento.")
        return assert_payable_document(v)

    @field_validator("plan_id")
    @classmethod
    def validate_plan_id(cls, v: str) -> str:
        key = (v or "").strip().lower()
        if key not in mp.PLANS:
            raise ValueError("Plano inválido. Use monthly ou semiannual.")
        return key


def _only_digits(v: str) -> str:
    return re.sub(r"\D", "", v or "")


def _pending_email_sent_recently(user_id: int, *, hours: int = 3) -> bool:
    """Evita spam se o cliente regenerar o mesmo Pix em poucos minutos."""
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT 1 FROM email_log
                WHERE user_id = %s
                  AND template = 'payment_pending'
                  AND status = 'sent'
                  AND criado_em >= NOW() - (%s * INTERVAL '1 hour')
                LIMIT 1
                """,
                (int(user_id), int(hours)),
            )
            return bool(cur.fetchone())
    except Exception:
        logger.exception("Falha ao checar email_log payment_pending")
        return False


def notify_payment_pending(
    user: dict[str, Any],
    *,
    method: str,
    amount_cents: int,
    pix: Optional[dict[str, Any]] = None,
) -> None:
    """E-mail imediato após gerar Pix/cartão ainda pendente."""
    if not user or not user.get("email") or not user.get("id"):
        return
    if _pending_email_sent_recently(int(user["id"])):
        return

    pix = pix or {}
    qr_b64 = (pix.get("qr_code_base64") or "").strip()
    if qr_b64.startswith("data:"):
        # data:image/png;base64,XXXX
        parts = qr_b64.split(",", 1)
        qr_b64 = parts[1] if len(parts) == 2 else qr_b64

    qr_cid = "pix-qr@radar"
    attachments: list[dict[str, Any]] = []
    ctx: dict[str, Any] = {
        "nome": user.get("nome") or "",
        "amount": format_brl(amount_cents),
        "method": method,
        "checkout_url": f"{app_base_url()}/checkout",
        "pix_qr_code": pix.get("qr_code") or "",
        "pix_ticket_url": pix.get("ticket_url") or "",
    }
    if method == "pix" and qr_b64:
        ctx["pix_qr_cid"] = qr_cid
        attachments.append(
            {
                "filename": "pix-qr.png",
                "content": qr_b64,
                "content_id": qr_cid,
            }
        )

    try:
        send_email(
            "payment_pending",
            str(user["email"]),
            ctx,
            user_id=int(user["id"]),
            attachments=attachments or None,
        )
    except Exception:
        logger.exception("Falha ao enviar payment_pending para user=%s", user.get("id"))


def format_brl(cents: int) -> str:
    return f"{cents / 100:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _fmt_dt(dt: Optional[datetime]) -> str:
    if not dt:
        return "—"
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    local = dt.astimezone(timezone(timedelta(hours=-3)))
    return local.strftime("%d/%m/%Y")


def billing_config() -> dict[str, Any]:
    creds = get_mp_credentials()
    plans = [mp.format_plan_public(p) for p in mp.PLANS.values()]
    default = mp.get_plan(mp.DEFAULT_PLAN_ID)
    # Compat com clientes antigos: campos flat = plano destaque (semestral)
    return {
        "public_key": creds.get("public_key") or "",
        "trial_hours": mp.trial_hours(),
        "trial_days": mp.trial_days(),
        "plans": plans,
        "default_plan_id": mp.DEFAULT_PLAN_ID,
        "plan_price_cents": int(default["price_cents"]),
        "plan_price_label": f"R$ {format_brl(int(default['price_cents']))}",
        "plan_days": int(default["days"]),
        "currency": "BRL",
    }


def log_subscription_event(
    user_id: Optional[int],
    event_type: str,
    detail: Optional[str] = None,
    raw: Optional[dict] = None,
) -> None:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO subscription_events (user_id, event_type, detail, raw_json)
            VALUES (%s, %s, %s, %s::jsonb)
            """,
            (user_id, event_type, detail, json.dumps(raw) if raw else None),
        )
        conn.commit()


def upsert_payment(
    *,
    user_id: Optional[int],
    mp_payment_id: str,
    status: str,
    amount_cents: int,
    method: Optional[str],
    paid_at: Optional[datetime],
    raw: dict[str, Any],
    description: Optional[str] = None,
) -> dict[str, Any]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO payments (
                user_id, mp_payment_id, status, amount_cents, method, description, paid_at, raw_json
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
            ON CONFLICT (mp_payment_id) DO UPDATE SET
                status = EXCLUDED.status,
                paid_at = COALESCE(EXCLUDED.paid_at, payments.paid_at),
                raw_json = EXCLUDED.raw_json,
                user_id = COALESCE(EXCLUDED.user_id, payments.user_id)
            RETURNING id, user_id, mp_payment_id, status, amount_cents, method, paid_at, criado_em
            """,
            (
                user_id,
                str(mp_payment_id),
                status,
                amount_cents,
                method,
                description,
                paid_at,
                json.dumps(raw),
            ),
        )
        row = cur.fetchone()
        conn.commit()
    return dict(row)


def _payment_amount_ok(
    amount_cents: Optional[int],
    *,
    plan_id: Optional[str] = None,
) -> bool:
    if amount_cents is None:
        return False
    plan = mp.resolve_plan(plan_id=plan_id, amount_cents=amount_cents)
    expected = int(plan["price_cents"])
    return int(amount_cents) + _AMOUNT_TOLERANCE_CENTS >= expected


def try_grant_access_for_payment(
    *,
    mp_payment_id: str,
    user_id: int,
    amount_cents: Optional[int],
    method: Optional[str],
    event: str = "activated",
    is_renewal: bool = False,
    plan_id: Optional[str] = None,
    amount_label_cents: Optional[int] = None,
) -> bool:
    """Ativa acesso no máximo uma vez por payment (atômico) e só se o valor for válido."""
    plan = mp.resolve_plan(plan_id=plan_id, amount_cents=amount_cents)
    if not _payment_amount_ok(amount_cents, plan_id=plan["id"]):
        logger.warning(
            "Pagamento %s sem valor suficiente (%s < %s) — acesso não ativado",
            mp_payment_id,
            amount_cents,
            plan["price_cents"],
        )
        log_subscription_event(
            user_id,
            "activation_skipped_amount",
            f"mp={mp_payment_id} cents={amount_cents} plan={plan['id']}",
        )
        return False

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE payments
            SET access_granted_at = NOW()
            WHERE mp_payment_id = %s
              AND access_granted_at IS NULL
            RETURNING id
            """,
            (str(mp_payment_id),),
        )
        claimed = cur.fetchone()
        conn.commit()

    if not claimed:
        return False

    activate_access(
        user_id,
        days=int(plan["days"]),
        event=event,
        method=method,
        is_renewal=is_renewal,
        amount_cents=amount_label_cents or amount_cents or int(plan["price_cents"]),
        plan_price_cents=int(plan["price_cents"]),
    )
    # Meta CAPI Purchase (dedupe com Pixel via event_id=purchase_{mp_payment_id})
    try:
        u = fetch_user_by_id(int(user_id)) or {}
        value_cents = amount_label_cents or amount_cents or int(plan["price_cents"])
        radar_meta = _payment_radar_meta(str(mp_payment_id))
        meta_capi.track_purchase(
            payment_id=str(mp_payment_id),
            user_id=int(user_id),
            value=float(value_cents) / 100.0,
            currency="BRL",
            email=str(u.get("email") or "") or None,
            phone=str(u.get("telefone") or "") or None,
            nome=str(u.get("nome") or "") or None,
            fbp=radar_meta.get("fbp"),
            fbc=radar_meta.get("fbc"),
            client_ip=radar_meta.get("client_ip"),
            user_agent=radar_meta.get("user_agent"),
            event_source_url=f"{app_base_url()}/checkout",
        )
    except Exception:
        logger.exception("Meta CAPI Purchase falhou payment=%s", mp_payment_id)
    return True


def _payment_radar_meta(mp_payment_id: str) -> dict[str, Optional[str]]:
    """Lê fbp/fbc/IP gravados no raw_json do pagamento (não sobrescritos pelo MP)."""
    out: dict[str, Optional[str]] = {
        "fbp": None,
        "fbc": None,
        "client_ip": None,
        "user_agent": None,
    }
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT raw_json FROM payments WHERE mp_payment_id = %s",
                (str(mp_payment_id),),
            )
            row = cur.fetchone()
        raw = row["raw_json"] if row else None
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except Exception:
                raw = {}
        if not isinstance(raw, dict):
            return out
        meta = raw.get("_radar_meta") or {}
        if not isinstance(meta, dict):
            # fallback: metadata do MP
            meta = (raw.get("metadata") or {}) if isinstance(raw.get("metadata"), dict) else {}
        for key in ("fbp", "fbc", "client_ip", "user_agent"):
            val = meta.get(key) or meta.get(f"meta_{key}")
            if val:
                out[key] = str(val).strip()
    except Exception:
        logger.exception("Falha ao ler _radar_meta payment=%s", mp_payment_id)
    return out


def _with_radar_meta(
    payment: dict[str, Any],
    *,
    fbp: Optional[str] = None,
    fbc: Optional[str] = None,
    client_ip: Optional[str] = None,
    user_agent: Optional[str] = None,
    previous_raw: Any = None,
) -> dict[str, Any]:
    """Anexa _radar_meta ao JSON do pagamento (preserva cookies em syncs posteriores)."""
    out = dict(payment or {})
    prev: dict[str, Any] = {}
    if isinstance(previous_raw, str):
        try:
            previous_raw = json.loads(previous_raw)
        except Exception:
            previous_raw = {}
    if isinstance(previous_raw, dict):
        prev = previous_raw.get("_radar_meta") or {}
        if not isinstance(prev, dict):
            prev = {}
    meta = {
        "fbp": (fbp or prev.get("fbp") or None),
        "fbc": (fbc or prev.get("fbc") or None),
        "client_ip": (client_ip or prev.get("client_ip") or None),
        "user_agent": (user_agent or prev.get("user_agent") or None),
    }
    out["_radar_meta"] = {k: v for k, v in meta.items() if v}
    return out


def activate_access(
    user_id: int,
    *,
    days: Optional[int] = None,
    event: str = "activated",
    send_emails: bool = True,
    method: Optional[str] = None,
    is_renewal: bool = False,
    amount_cents: Optional[int] = None,
    plan_price_cents: Optional[int] = None,
) -> datetime:
    days = days if days is not None else mp.plan_days()
    now = datetime.now(timezone.utc)
    user = fetch_user_by_id(user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Usuário não encontrado")

    current = user.get("access_expires_at")
    if current and getattr(current, "tzinfo", None) is None:
        current = current.replace(tzinfo=timezone.utc)
    base = current if current and current > now else now
    expires = base + timedelta(days=days)

    price_cents = plan_price_cents or amount_cents or mp.plan_price_cents()
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE usuarios SET
                subscription_status = 'active',
                access_expires_at = %s,
                last_payment_at = NOW(),
                plan_price_cents = %s,
                ativo = TRUE,
                cancel_at_period_end = FALSE,
                atualizado_em = NOW()
            WHERE id = %s
            """,
            (expires, int(price_cents), user_id),
        )
        conn.commit()

    log_subscription_event(user_id, event, f"+{days}d até {_fmt_dt(expires)}")

    if send_emails:
        amount = format_brl(int(amount_cents or price_cents))
        ctx = {
            "nome": user["nome"],
            "expires_at": _fmt_dt(expires),
            "amount": amount,
            "method": method or "",
            "email": user["email"],
        }
        if is_renewal:
            send_email("renewal_success", user["email"], ctx, user_id=user_id)
        else:
            send_email("welcome", user["email"], ctx, user_id=user_id)
            send_email("payment_received", user["email"], ctx, user_id=user_id)
            admin_to = (os.getenv("ADMIN_NOTIFY_EMAIL") or os.getenv("ADMIN_EMAIL") or "").strip()
            if admin_to:
                send_email("admin_new_subscriber", admin_to, ctx, user_id=user_id)
    return expires


def _ensure_user(
    payload: CheckoutAccountRequest,
    *,
    actor: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    # Renovação autenticada: conta da sessão — senha opcional (checkout direto).
    if payload.renew and actor:
        existing = fetch_user_by_id(int(actor["id"]))
        if not existing:
            raise HTTPException(status_code=404, detail="Conta não encontrada para renovação")
        # Senha opcional no fluxo logado; se enviada, valida
        if payload.password and not verify_password(payload.password, existing["password_hash"]):
            raise HTTPException(
                status_code=401,
                detail="Informe a senha correta da conta para renovar a assinatura.",
            )
        new_email = str(payload.email).strip().lower()
        if new_email != str(existing["email"]).strip().lower():
            taken = fetch_user_by_email(new_email)
            if taken and int(taken["id"]) != int(existing["id"]):
                raise HTTPException(
                    status_code=409,
                    detail="Este e-mail já está em uso por outra conta.",
                )
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE usuarios SET
                    email = %s,
                    nome = COALESCE(NULLIF(%s, ''), nome),
                    telefone = COALESCE(%s, telefone),
                    cpf = COALESCE(%s, cpf),
                    atualizado_em = NOW()
                WHERE id = %s
                RETURNING *
                """,
                (new_email, payload.nome.strip(), payload.telefone, payload.cpf, existing["id"]),
            )
            row = cur.fetchone()
            conn.commit()
        return dict(row)

    existing = fetch_user_by_email(str(payload.email))
    if payload.renew:
        if not existing:
            raise HTTPException(
                status_code=404,
                detail=(
                    "Não encontramos uma conta com este e-mail. "
                    "Confira o endereço ou abra /checkout sem renew=1 para criar uma conta nova."
                ),
            )
        password_ok = bool(
            payload.password and verify_password(payload.password, existing["password_hash"])
        )
        if not password_ok:
            raise HTTPException(
                status_code=401,
                detail="Informe a senha correta da conta para renovar a assinatura.",
            )
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE usuarios SET
                    nome = COALESCE(NULLIF(%s, ''), nome),
                    telefone = COALESCE(%s, telefone),
                    cpf = COALESCE(%s, cpf),
                    atualizado_em = NOW()
                WHERE id = %s
                RETURNING *
                """,
                (payload.nome.strip(), payload.telefone, payload.cpf, existing["id"]),
            )
            row = cur.fetchone()
            conn.commit()
        return dict(row)

    if existing:
        # reativação / pagamento com conta existente exige senha
        if not payload.password or not verify_password(payload.password, existing["password_hash"]):
            raise HTTPException(
                status_code=409,
                detail="E-mail já cadastrado. Entre ou use renovação com a senha correta.",
            )
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE usuarios SET
                    nome = %s,
                    telefone = %s,
                    cpf = COALESCE(%s, cpf),
                    atualizado_em = NOW()
                WHERE id = %s
                RETURNING *
                """,
                (payload.nome.strip(), payload.telefone, payload.cpf, existing["id"]),
            )
            row = cur.fetchone()
            conn.commit()
        return dict(row)

    if not payload.password:
        raise HTTPException(status_code=400, detail="Senha obrigatória para criar a conta")

    trial_h = mp.trial_hours()
    expires = datetime.now(timezone.utc) + timedelta(hours=trial_h)
    canal, detalhe = build_origem(
        payload.attribution,
        payload.meta_fbc,
        qualification=payload.qualification,
    )
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO usuarios (
                email, nome, password_hash, role, ativo, telefone, cpf,
                subscription_status, access_expires_at, plan_price_cents, origem, ultimo_login,
                origem_canal, origem_detalhe
            ) VALUES (
                %s, %s, %s, 'cliente', TRUE, %s, %s,
                'trialing', %s, %s, 'checkout', NOW(),
                %s, %s::jsonb
            )
            RETURNING *
            """,
            (
                str(payload.email),
                payload.nome.strip(),
                hash_password(payload.password),
                payload.telefone,
                payload.cpf,
                expires,
                mp.plan_price_cents(),
                canal,
                json.dumps(detalhe, ensure_ascii=False),
            ),
        )
        row = cur.fetchone()
        conn.commit()
    log_subscription_event(
        row["id"],
        "trial_started",
        f"Trial {trial}d até {_fmt_dt(expires)}",
    )
    return dict(row)


def register_checkout_account(
    payload: CheckoutAccountRequest,
    *,
    actor: Optional[dict[str, Any]] = None,
    client_ip: Optional[str] = None,
    user_agent: Optional[str] = None,
) -> dict[str, Any]:
    """Cria/atualiza a conta. Novos cadastros entram em trial de 15 dias."""
    created_new = not payload.renew and fetch_user_by_email(str(payload.email)) is None
    user = _ensure_user(payload, actor=actor)
    fresh = fetch_user_by_id(user["id"]) or user
    trial_started = bool(
        created_new and (fresh.get("subscription_status") or "") == "trialing"
    )
    meta_event_id: Optional[str] = None
    if created_new and trial_started:
        send_email(
            "welcome",
            fresh["email"],
            {
                "nome": fresh.get("nome") or "",
                "expires_at": _fmt_dt(fresh.get("access_expires_at")),
                "email": fresh["email"],
                "trial": True,
            },
            user_id=int(fresh["id"]),
        )
        meta_event_id = meta_capi.track_complete_registration(
            user_id=int(fresh["id"]),
            email=str(fresh.get("email") or payload.email),
            phone=str(fresh.get("telefone") or payload.telefone or ""),
            nome=str(fresh.get("nome") or payload.nome or ""),
            client_ip=client_ip,
            user_agent=user_agent,
            fbp=payload.meta_fbp,
            fbc=payload.meta_fbc,
            event_source_url=f"{app_base_url()}/checkout",
        )
    return {
        "user": row_to_public(fresh),
        "access_token": create_access_token(fresh),
        "trial_started": trial_started,
        "trial_hours": mp.trial_hours() if created_new else None,
        "trial_days": mp.trial_days() if created_new else None,
        "meta_event_id": meta_event_id,
    }


def signup_and_pay(
    payload: SignupPayRequest,
    *,
    actor: Optional[dict[str, Any]] = None,
    client_ip: Optional[str] = None,
    user_agent: Optional[str] = None,
) -> dict[str, Any]:
    if payload.method == "credit_card" and not payload.card_token:
        raise HTTPException(status_code=400, detail="Token do cartão obrigatório")

    # Revalida e-mail / documento / telefone antes de chamar Mercado Pago
    try:
        assert_payable_email(str(payload.email))
        assert_payable_document(payload.cpf)
        assert_payable_phone(payload.telefone)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    user = _ensure_user(payload, actor=actor)
    # Garante e-mail da conta (pós-update) também é cobrável
    try:
        payer_email = assert_payable_email(str(user.get("email") or payload.email))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        plan = mp.get_plan(payload.plan_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    cents = int(plan["price_cents"])
    amount = cents / 100.0
    plan_desc = f"Radar Symbius — {plan['label'].lower()} ({plan['days']} dias)"
    notify = f"{app_base_url()}/api/billing/webhook"
    doc_type = "CPF" if len(payload.cpf) == 11 else "CNPJ"
    identification = {"type": doc_type, "number": payload.cpf}
    external_ref = f"radar-user-{user['id']}"
    # Idempotência estável por usuário+método+plano+hora (mitiga double-click / retry)
    hour_bucket = datetime.now(timezone.utc).strftime("%Y%m%d%H")
    idem_key = hashlib.sha256(
        f"radar-pay:{user['id']}:{payload.method}:{plan['id']}:{hour_bucket}".encode()
    ).hexdigest()[:48]
    meta_base = {
        "user_id": user["id"],
        "plan_id": plan["id"],
        "plan_days": plan["days"],
    }
    if payload.meta_fbp:
        meta_base["meta_fbp"] = payload.meta_fbp
    if payload.meta_fbc:
        meta_base["meta_fbc"] = payload.meta_fbc

    try:
        if payload.method == "pix":
            payment = mp.create_payment(
                amount=amount,
                description=plan_desc,
                payer_email=payer_email,
                payer_identification=identification,
                payment_method_id="pix",
                external_reference=external_ref,
                notification_url=notify,
                metadata={**meta_base, "auto_renew": False},
                idempotency_key=idem_key,
            )
        else:
            payment = mp.create_payment(
                amount=amount,
                description=plan_desc,
                payer_email=payer_email,
                payer_identification=identification,
                token=payload.card_token,
                payment_method_id=payload.payment_method_id,
                issuer_id=payload.issuer_id,
                installments=payload.installments,
                external_reference=external_ref,
                notification_url=notify,
                metadata={
                    **meta_base,
                    "auto_renew": payload.auto_renew,
                },
                idempotency_key=idem_key,
            )
    except RuntimeError as exc:
        # 400 (não 502): proxies/CDN engolem body de 502 e a UI só mostra "Falha no pagamento".
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    status = payment.get("status") or "pending"
    mp_id = str(payment.get("id"))
    paid_at = None
    if status == "approved":
        paid_at = datetime.now(timezone.utc)

    upsert_payment(
        user_id=user["id"],
        mp_payment_id=mp_id,
        status=status,
        amount_cents=cents,
        method=payload.method,
        paid_at=paid_at,
        raw=_with_radar_meta(
            payment,
            fbp=payload.meta_fbp,
            fbc=payload.meta_fbc,
            client_ip=client_ip,
            user_agent=user_agent,
        ),
        description=plan_desc,
    )

    result: dict[str, Any] = {
        "payment_id": mp_id,
        "status": status,
        "method": payload.method,
        "amount_cents": cents,
        "plan_id": plan["id"],
        "currency": "BRL",
        "user": row_to_public(fetch_user_by_id(user["id"]) or user),
    }

    if payload.method == "pix":
        result["pix"] = mp.extract_pix_qr(payment)

    if status == "approved":
        had_paid = bool(user.get("last_payment_at"))
        granted = try_grant_access_for_payment(
            mp_payment_id=mp_id,
            user_id=user["id"],
            amount_cents=cents,
            method=payload.method,
            event="renewed" if had_paid else "activated",
            is_renewal=had_paid,
            plan_id=plan["id"],
        )
        fresh = fetch_user_by_id(user["id"]) or user
        if granted and fresh.get("access_expires_at"):
            result["access_expires_at"] = fresh["access_expires_at"].isoformat()
        result["access_token"] = create_access_token(fresh)
        result["user"] = row_to_public(fresh)

        if payload.method == "credit_card" and payload.auto_renew:
            # Token MP é single-use e já foi consumido no payment — não reutilizar.
            # Evita cobrança dupla no 1º mês; renovação manual/webhook cobre o ciclo.
            log_subscription_event(
                user["id"],
                "subscription_deferred",
                "Recorrência automática adiada: token do cartão já usado no pagamento.",
            )
    elif status in ("pending", "in_process"):
        # E-mail imediato: Pix (QR + copia-e-cola) ou cartão em análise + CTA checkout
        notify_payment_pending(
            fetch_user_by_id(user["id"]) or user,
            method=payload.method,
            amount_cents=cents,
            pix=result.get("pix") if payload.method == "pix" else None,
        )

    return result


def _start_subscription(
    user: dict[str, Any],
    card_token: str,
    cpf: str,
    *,
    start_date: Optional[datetime] = None,
) -> None:
    if not card_token:
        raise RuntimeError("Card token ausente para recorrência")
    doc_type = "CPF" if len(cpf) == 11 else "CNPJ"
    customer = mp.create_customer(
        email=user["email"],
        first_name=(user["nome"] or "Cliente").split()[0],
        identification={"type": doc_type, "number": cpf},
    )
    customer_id = str(customer.get("id") or "")
    pre = mp.create_preapproval(
        payer_email=user["email"],
        card_token_id=card_token,
        reason="Radar Symbius mensal",
        amount=mp.plan_price_cents() / 100.0,
        external_reference=f"radar-sub-{user['id']}",
        back_url=f"{app_base_url()}/app",
        start_date=start_date,
    )
    sub_id = str(pre.get("id") or "")
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE usuarios SET
                mp_customer_id = %s,
                mp_subscription_id = %s,
                atualizado_em = NOW()
            WHERE id = %s
            """,
            (customer_id or None, sub_id or None, user["id"]),
        )
        conn.commit()
    log_subscription_event(user["id"], "subscription_created", sub_id, raw=pre)


def sync_payment_and_maybe_activate(payment_id: str) -> dict[str, Any]:
    """Sincroniza payment com MP e concede acesso no máximo uma vez (uso interno/webhook)."""
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, user_id, mp_payment_id, status, amount_cents, method, paid_at, raw_json,
                   access_granted_at
            FROM payments WHERE mp_payment_id = %s
            """,
            (str(payment_id),),
        )
        row = cur.fetchone()

    try:
        remote = mp.get_payment(str(payment_id))
    except RuntimeError as exc:
        if row:
            return {
                "payment_id": row["mp_payment_id"],
                "status": row["status"],
                "method": row["method"],
                "amount_cents": row["amount_cents"],
                "currency": "BRL",
                "user_id": row.get("user_id"),
            }
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    status = remote.get("status") or (row["status"] if row else "unknown")
    user_id = row["user_id"] if row else None
    meta = remote.get("metadata") or {}
    if not user_id and meta.get("user_id"):
        try:
            user_id = int(meta["user_id"])
        except (TypeError, ValueError):
            pass
    if not user_id:
        ext = remote.get("external_reference") or ""
        m = re.match(r"radar-user-(\d+)", ext)
        if m:
            user_id = int(m.group(1))

    amount = remote.get("transaction_amount")
    cents = int(round(float(amount) * 100)) if amount is not None else (
        row["amount_cents"] if row else mp.plan_price_cents()
    )
    method = remote.get("payment_type_id") or (row["method"] if row else None)
    if method == "bank_transfer":
        method = "pix"
    elif method == "credit_card":
        method = "credit_card"

    paid_at = datetime.now(timezone.utc) if status == "approved" else None
    prev_raw = row.get("raw_json") if row else None
    upsert_payment(
        user_id=user_id,
        mp_payment_id=str(payment_id),
        status=status,
        amount_cents=cents,
        method=method,
        paid_at=paid_at,
        raw=_with_radar_meta(remote, previous_raw=prev_raw),
    )

    if status == "approved" and user_id:
        prev = row.get("status") if row else None
        meta_plan = None
        if isinstance(meta, dict):
            meta_plan = meta.get("plan_id")
        if not meta_plan and row and row.get("raw_json"):
            raw = row["raw_json"]
            if isinstance(raw, str):
                try:
                    raw = json.loads(raw)
                except Exception:
                    raw = {}
            if isinstance(raw, dict):
                meta_plan = (raw.get("metadata") or {}).get("plan_id")
        try_grant_access_for_payment(
            mp_payment_id=str(payment_id),
            user_id=int(user_id),
            amount_cents=cents,
            method=method,
            event="activated" if prev is None else "renewed",
            is_renewal=prev is not None and prev != "approved",
            plan_id=str(meta_plan) if meta_plan else None,
        )

    return {
        "payment_id": str(payment_id),
        "status": status,
        "method": method,
        "amount_cents": cents,
        "currency": "BRL",
        "user_id": user_id,
        "pix": mp.extract_pix_qr(remote)
        if (method == "pix" or remote.get("payment_method_id") == "pix")
        else None,
        "remote": remote,
    }


def get_payment_status(
    payment_id: str,
    *,
    actor: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Status do pagamento — exige autenticacao do dono (ou admin)."""
    if not actor:
        raise HTTPException(status_code=401, detail="Não autenticado")

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT user_id FROM payments WHERE mp_payment_id = %s",
            (str(payment_id),),
        )
        existing = cur.fetchone()

    # Resolve user_id via MP se ainda não estiver no DB
    synced = sync_payment_and_maybe_activate(str(payment_id))
    user_id = synced.get("user_id") or (existing["user_id"] if existing else None)

    is_admin = actor.get("role") == "admin"
    if not user_id or (not is_admin and int(actor["id"]) != int(user_id)):
        raise HTTPException(status_code=404, detail="Pagamento não encontrado")

    out = {
        "payment_id": synced["payment_id"],
        "status": synced["status"],
        "method": synced["method"],
        "amount_cents": synced["amount_cents"],
        "currency": "BRL",
        "pix": synced.get("pix"),
    }
    if synced.get("status") == "approved" and int(actor["id"]) == int(user_id):
        u = fetch_user_by_id(int(user_id))
        if u:
            out["user"] = row_to_public(u)
            out["access_token"] = create_access_token(u)
            if u.get("access_expires_at"):
                out["access_expires_at"] = u["access_expires_at"].isoformat()
    return out


def handle_webhook(payload: dict[str, Any], *, data_id: Optional[str] = None) -> dict[str, str]:
    topic = payload.get("type") or payload.get("topic") or payload.get("action") or ""
    data = payload.get("data") or {}
    pid = data_id or data.get("id") or payload.get("id")
    if not pid:
        return {"ok": "ignored"}

    topic_l = str(topic).lower()
    if "payment" in topic_l or topic_l in ("", "payment"):
        try:
            sync_payment_and_maybe_activate(str(pid))
        except Exception:
            logger.exception("Webhook payment sync failed")
        return {"ok": "payment"}

    if "subscription" in topic_l or "preapproval" in topic_l:
        try:
            _handle_subscription_webhook(str(pid), payload)
        except Exception:
            logger.exception("Webhook subscription failed")
        return {"ok": "subscription"}

    return {"ok": "ignored"}


def _handle_subscription_webhook(preapproval_id: str, payload: dict) -> None:
    try:
        pre = mp.get_preapproval(preapproval_id)
    except RuntimeError:
        logger.warning(
            "Webhook subscription: falha ao buscar preapproval %s — ignorando body",
            preapproval_id,
        )
        raise HTTPException(status_code=503, detail="Falha ao consultar Mercado Pago")
    status = (pre.get("status") or "").lower()
    ext = pre.get("external_reference") or ""
    m = re.match(r"radar-sub-(\d+)", ext)
    user_id = int(m.group(1)) if m else None
    if not user_id:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM usuarios WHERE mp_subscription_id = %s",
                (preapproval_id,),
            )
            row = cur.fetchone()
            if row:
                user_id = row["id"]
    if not user_id:
        return

    if status in ("authorized", "active"):
        # renovação típica chega também como payment; aqui só registra
        log_subscription_event(user_id, "subscription_updated", status, raw=pre)
    elif status in ("cancelled", "canceled"):
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE usuarios SET
                    cancel_at_period_end = TRUE,
                    canceled_at = NOW(),
                    subscription_status = CASE
                        WHEN access_expires_at IS NULL OR access_expires_at > NOW()
                        THEN subscription_status ELSE 'canceled' END,
                    atualizado_em = NOW()
                WHERE id = %s
                """,
                (user_id,),
            )
            conn.commit()
        log_subscription_event(user_id, "canceled", "Via webhook MP", raw=pre)
    elif status in ("paused",):
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "UPDATE usuarios SET subscription_status = 'past_due', atualizado_em = NOW() WHERE id = %s",
                (user_id,),
            )
            conn.commit()
        user = fetch_user_by_id(user_id)
        if user:
            send_email("payment_failed", user["email"], {"nome": user["nome"]}, user_id=user_id)
        log_subscription_event(user_id, "payment_failed", status, raw=pre)


def cancel_user_subscription(user_id: int) -> dict[str, Any]:
    user = fetch_user_by_id(user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Usuário não encontrado")
    sub_id = user.get("mp_subscription_id")
    if sub_id:
        try:
            mp.cancel_preapproval(str(sub_id))
        except RuntimeError as exc:
            logger.warning("Cancel MP: %s", exc)
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE usuarios SET
                cancel_at_period_end = TRUE,
                canceled_at = NOW(),
                atualizado_em = NOW()
            WHERE id = %s
            """,
            (user_id,),
        )
        conn.commit()
    log_subscription_event(user_id, "canceled", "Admin/usuário cancelou recorrência")
    return row_to_public(fetch_user_by_id(user_id) or user)
