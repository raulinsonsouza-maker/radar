"""Jobs diários de billing (expiração, abandono de checkout, win-back, OAuth MP)."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from app.auth import get_conn
from app.email import send_email
from app import mercadopago as mp
from app.settings_store import get_mp_oauth_app, get_setting, set_setting

logger = logging.getLogger(__name__)


def _refresh_mp_oauth() -> dict[str, Any]:
    refresh = (get_setting("mp_refresh_token") or "").strip()
    if not refresh:
        return {"ok": False, "skipped": True, "reason": "no_refresh_token"}
    app_creds = get_mp_oauth_app()
    if not app_creds.get("client_id") or not app_creds.get("client_secret"):
        return {"ok": False, "skipped": True, "reason": "no_oauth_app"}
    try:
        tokens = mp.refresh_oauth_token(
            client_id=app_creds["client_id"],
            client_secret=app_creds["client_secret"],
            refresh_token=refresh,
        )
    except RuntimeError as exc:
        logger.warning("MP OAuth refresh failed: %s", exc)
        return {"ok": False, "error": str(exc)}
    access = (tokens.get("access_token") or "").strip()
    new_refresh = (tokens.get("refresh_token") or "").strip()
    public_key = (tokens.get("public_key") or "").strip()
    if access:
        set_setting("mp_access_token", secret=access)
    if new_refresh:
        set_setting("mp_refresh_token", secret=new_refresh)
    if public_key:
        set_setting("mp_public_key", plain=public_key)
    return {"ok": True, "refreshed": True}


def _already_sent_today(cur, user_id: int, template: str) -> bool:
    cur.execute(
        """
        SELECT 1 FROM email_log
        WHERE user_id = %s AND template = %s
          AND status IN ('sent', 'skipped')
          AND criado_em::date = CURRENT_DATE
        LIMIT 1
        """,
        (user_id, template),
    )
    return bool(cur.fetchone())


def _already_sent_template(cur, user_id: int, template: str) -> bool:
    cur.execute(
        """
        SELECT 1 FROM email_log
        WHERE user_id = %s AND template = %s AND status = 'sent'
        LIMIT 1
        """,
        (user_id, template),
    )
    return bool(cur.fetchone())


def _send_lifecycle(
    stats: dict[str, Any],
    template: str,
    user: dict[str, Any],
    ctx: dict[str, Any],
    counter: str,
) -> None:
    result = send_email(template, user["email"], ctx, user_id=user["id"])
    stats["emails"] += 1
    if result.get("ok"):
        stats[counter] = int(stats.get(counter) or 0) + 1
    elif result.get("skipped"):
        stats["skipped"] = int(stats.get("skipped") or 0) + 1


TRIAL_CADENCE_STEPS: list[tuple[int, str]] = [
    (1, "trial_d1_activation"),
    (3, "trial_d3_next_client"),
    (5, "trial_d5_ads_pain"),
    (8, "trial_d8_crm_routine"),
    (10, "trial_d10_roi_math"),
    (12, "trial_d12_offer_anchor"),
    (14, "trial_d14_last_day"),
    (15, "trial_d15_paused_rescue"),
]
TRIAL_CADENCE_NAMES = tuple(tpl for _, tpl in TRIAL_CADENCE_STEPS)


def _trial_cadence_cutoff(cur):
    """Data de corte: a partir do cadastro de Clayton Donizette (início das campanhas)."""
    cur.execute(
        """
        SELECT MIN(criado_em) AS cutoff
        FROM usuarios
        WHERE nome ILIKE %s
        """,
        ("%Clayton Donizette%",),
    )
    row = cur.fetchone()
    return row["cutoff"] if row and row.get("cutoff") else None


def _sent_cadence_templates(cur, user_id: int) -> tuple[set[str], bool]:
    """Retorna (templates já enviados, se já enviou algum hoje)."""
    cur.execute(
        """
        SELECT template, (criado_em::date = CURRENT_DATE) AS is_today
        FROM email_log
        WHERE user_id = %s
          AND template = ANY(%s)
          AND status IN ('sent', 'skipped')
        """,
        (user_id, list(TRIAL_CADENCE_NAMES)),
    )
    sent: set[str] = set()
    sent_today = False
    for r in cur.fetchall():
        sent.add(str(r["template"]))
        if r.get("is_today"):
            sent_today = True
    return sent, sent_today


def _run_trial_cadence(cur, stats: dict[str, Any]) -> Any:
    """Executa a cadência comportamental de 15 dias para trials a partir de Clayton Donizette."""
    cutoff = _trial_cadence_cutoff(cur)
    if not cutoff:
        return None

    cur.execute(
        """
        SELECT
            u.id,
            u.email,
            u.nome,
            u.subscription_status,
            u.criado_em,
            (CURRENT_DATE - u.criado_em::date)::int AS days_since,
            COALESCE(al.total_searches, 0)::int AS total_searches,
            COALESCE(cl.crm_leads_count, 0)::int AS crm_leads_count
        FROM usuarios u
        LEFT JOIN (
            SELECT user_id, COUNT(*)::int AS total_searches
            FROM api_access_log
            WHERE user_id IS NOT NULL
            GROUP BY user_id
        ) al ON al.user_id = u.id
        LEFT JOIN (
            SELECT user_id, COUNT(*)::int AS crm_leads_count
            FROM crm_leads
            GROUP BY user_id
        ) cl ON cl.user_id = u.id
        WHERE u.role = 'cliente'
          AND u.ativo = TRUE
          AND u.last_payment_at IS NULL
          AND u.subscription_status IN ('trialing', 'expired')
          AND COALESCE(u.email_lifecycle_opt_out, FALSE) = FALSE
          AND u.criado_em >= %s
          AND u.access_expires_at IS NOT NULL
          AND (u.access_expires_at - u.criado_em) > INTERVAL '48 hours'
        ORDER BY u.criado_em ASC, u.id ASC
        """,
        (cutoff,),
    )
    rows = cur.fetchall()
    for u in rows:
        sent, sent_today = _sent_cadence_templates(cur, int(u["id"]))
        if sent_today:
            continue

        status = str(u.get("subscription_status") or "")
        days_since = int(u.get("days_since") or 0)
        chosen: str | None = None

        if status == "trialing" and not sent:
            # Início imediato no Dia 1 para todos os trials a partir do corte
            chosen = "trial_d1_activation"
        elif status == "expired":
            if "trial_d15_paused_rescue" not in sent and days_since >= 15:
                chosen = "trial_d15_paused_rescue"
        else:
            # Próximo passo elegível pela idade do trial (1 por dia, sem rajada)
            for min_day, tpl in TRIAL_CADENCE_STEPS:
                if tpl == "trial_d15_paused_rescue":
                    continue
                if tpl not in sent and days_since >= min_day:
                    chosen = tpl
                    break

        if not chosen:
            continue

        _send_lifecycle(
            stats,
            chosen,
            u,
            {
                "nome": u["nome"],
                "total_searches": int(u.get("total_searches") or 0),
                "crm_leads_count": int(u.get("crm_leads_count") or 0),
                "days_since": days_since,
            },
            "trial_cadence",
        )
    return cutoff


def run_billing_jobs() -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    stats: dict[str, Any] = {
        "expiring": 0,
        "expired": 0,
        "abandoned": 0,
        "winback": 0,
        "trial_cadence": 0,
        "emails": 0,
        "skipped": 0,
        "mp_oauth": {},
    }

    stats["mp_oauth"] = _refresh_mp_oauth()

    with get_conn() as conn, conn.cursor() as cur:
        # --- Expirados hoje ---
        cur.execute(
            """
            UPDATE usuarios SET
                subscription_status = 'expired',
                atualizado_em = NOW()
            WHERE role = 'cliente'
              AND access_expires_at IS NOT NULL
              AND access_expires_at <= NOW()
              AND subscription_status <> 'expired'
            RETURNING id, email, nome, last_payment_at
            """
        )
        expired_rows = cur.fetchall()
        conn.commit()
        stats["expired"] = len(expired_rows)
        for u in expired_rows:
            # Sem pagamento registrado = ciclo de trial (não assinatura paga)
            was_trial = u.get("last_payment_at") is None
            _send_lifecycle(
                stats,
                "access_expired",
                u,
                {"nome": u["nome"], "is_trial": was_trial},
                "expired_emails",
            )

        # --- Cadência comportamental 15 dias (trials com duração original > 48h) ---
        cadence_cutoff = _run_trial_cadence(cur, stats)

        # --- Lembrete de urgência para novos trials de 24h (faltando <= 4h) ---
        cur.execute(
            """
            SELECT id, email, nome, access_expires_at,
                   GREATEST(1, CEIL(EXTRACT(EPOCH FROM (access_expires_at - NOW())) / 3600.0))::int AS hours_left
            FROM usuarios
            WHERE role = 'cliente'
              AND subscription_status = 'trialing'
              AND last_payment_at IS NULL
              AND COALESCE(email_lifecycle_opt_out, FALSE) = FALSE
              AND access_expires_at IS NOT NULL
              AND (access_expires_at - criado_em) <= INTERVAL '48 hours'
              AND access_expires_at > NOW()
              AND access_expires_at <= NOW() + INTERVAL '4 hours'
            """
        )
        for u in cur.fetchall():
            if _already_sent_today(cur, u["id"], "access_expiring"):
                continue
            _send_lifecycle(
                stats,
                "access_expiring",
                u,
                {
                    "nome": u["nome"],
                    "hours_left": int(u.get("hours_left") or 4),
                    "is_trial": True,
                },
                "expiring",
            )

        # --- Lembretes D-4 .. D-1 (ignora trials já cobertos pela cadência de 15 dias) ---
        for days in (4, 3, 2, 1):
            cur.execute(
                """
                SELECT id, email, nome, access_expires_at, subscription_status, criado_em
                FROM usuarios
                WHERE role = 'cliente'
                  AND subscription_status IN ('active', 'trialing')
                  AND COALESCE(email_lifecycle_opt_out, FALSE) = FALSE
                  AND access_expires_at IS NOT NULL
                  AND access_expires_at::date = (CURRENT_DATE + %s::int)
                """,
                (days,),
            )
            rows = cur.fetchall()
            for u in rows:
                is_trial = (u.get("subscription_status") or "") == "trialing"
                if is_trial and cadence_cutoff and u.get("criado_em") and u["criado_em"] >= cadence_cutoff:
                    continue
                if _already_sent_today(cur, u["id"], "access_expiring"):
                    continue
                _send_lifecycle(
                    stats,
                    "access_expiring",
                    u,
                    {
                        "nome": u["nome"],
                        "days_left": days,
                        "is_trial": is_trial,
                    },
                    "expiring",
                )

        # --- Abandono checkout: D1..D4 após criar conta sem pagar ---
        for day in (1, 2, 3, 4):
            template = f"checkout_abandoned_d{day}"
            cur.execute(
                """
                SELECT id, email, nome
                FROM usuarios
                WHERE role = 'cliente'
                  AND origem = 'checkout'
                  AND last_payment_at IS NULL
                  AND subscription_status NOT IN ('active', 'trialing')
                  AND COALESCE(email_lifecycle_opt_out, FALSE) = FALSE
                  AND criado_em::date = (CURRENT_DATE - %s::int)
                """,
                (day,),
            )
            rows = cur.fetchall()
            for u in rows:
                if _already_sent_template(cur, u["id"], template):
                    continue
                if _already_sent_today(cur, u["id"], template):
                    continue
                _send_lifecycle(
                    stats,
                    template,
                    u,
                    {"nome": u["nome"], "day": day},
                    "abandoned",
                )

        # --- Win-back D+3 após expirar ---
        cur.execute(
            """
            SELECT id, email, nome
            FROM usuarios
            WHERE role = 'cliente'
              AND subscription_status = 'expired'
              AND COALESCE(email_lifecycle_opt_out, FALSE) = FALSE
              AND access_expires_at IS NOT NULL
              AND access_expires_at::date = (CURRENT_DATE - 3)
            """
        )
        win_rows = cur.fetchall()
        for u in win_rows:
            cur.execute(
                """
                SELECT 1 FROM email_log
                WHERE user_id = %s AND template = 'winback' AND status = 'sent'
                  AND criado_em >= NOW() - INTERVAL '30 days'
                LIMIT 1
                """,
                (u["id"],),
            )
            if cur.fetchone():
                continue
            _send_lifecycle(
                stats,
                "winback",
                u,
                {"nome": u["nome"]},
                "winback",
            )

    stats["ran_at"] = now.isoformat()
    return stats
