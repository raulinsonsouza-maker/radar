"""Envio de e-mails via Resend (templates Radar · identidade LP Bruno)."""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
from typing import Any, Optional

import httpx

from app.auth import get_auth_settings, get_conn

logger = logging.getLogger(__name__)

BRAND = {
    "bg": "#0b0c0b",
    "card": "#121411",
    "text": "#fafaf7",
    "muted": "#93978f",
    "accent": "#e7a957",
    "accent_text": "#17140f",
    "border": "rgba(255,255,255,0.10)",
    "logo": "https://radar.symbius.com.br/logotipo-branco.png",
}

# Lifecycle/marketing — respeitam email_lifecycle_opt_out
LIFECYCLE_TEMPLATES = frozenset(
    {
        "checkout_abandoned_d1",
        "checkout_abandoned_d2",
        "checkout_abandoned_d3",
        "checkout_abandoned_d4",
        "access_expiring",
        "access_expired",
        "winback",
        "trial_d1_activation",
        "trial_d3_next_client",
        "trial_d5_ads_pain",
        "trial_d8_crm_routine",
        "trial_d10_roi_math",
        "trial_d12_offer_anchor",
        "trial_d14_last_day",
        "trial_d15_paused_rescue",
    }
)


def email_from() -> str:
    return (os.getenv("EMAIL_FROM") or "contato@radar.symbius.com.br").strip()


def app_base_url() -> str:
    return (os.getenv("APP_BASE_URL") or "https://radar.symbius.com.br").rstrip("/")


def _resend_key() -> str:
    return (os.getenv("RESEND_API_KEY") or "").strip()


def _unsubscribe_secret() -> str:
    custom = (os.getenv("EMAIL_UNSUBSCRIBE_SECRET") or "").strip()
    if custom:
        return custom
    return get_auth_settings().secret_key


def unsubscribe_token(user_id: int) -> str:
    msg = f"unsubscribe:{int(user_id)}".encode("utf-8")
    return hmac.new(_unsubscribe_secret().encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_unsubscribe_token(user_id: int, token: str) -> bool:
    if not token or not str(token).strip():
        return False
    expected = unsubscribe_token(user_id)
    return hmac.compare_digest(expected, str(token).strip())


def unsubscribe_url(user_id: int) -> str:
    return f"{app_base_url()}/descadastrar?u={int(user_id)}&t={unsubscribe_token(user_id)}"


def _strong(text: str) -> str:
    return f"<strong style='color:{BRAND['text']}'>{text}</strong>"


def _btn(label: str, href: str) -> str:
    return (
        f'<p style="margin:28px 0 8px;"><a href="{href}" '
        f'style="display:inline-block;background:{BRAND["accent"]};color:{BRAND["accent_text"]};'
        f'text-decoration:none;font-weight:600;font-size:14px;padding:14px 22px;'
        f'border-radius:8px;letter-spacing:0.01em;">{label}</a></p>'
    )


def _pix_payload_block(ctx: dict[str, Any]) -> str:
    """Bloco visual do Pix (QR inline + copia-e-cola) para e-mail."""
    qr_cid = (ctx.get("pix_qr_cid") or "").strip()
    qr_code = (ctx.get("pix_qr_code") or "").strip()
    ticket = (ctx.get("pix_ticket_url") or "").strip()
    parts: list[str] = []
    if qr_cid:
        parts.append(
            '<p style="margin:22px 0 8px;text-align:center;">'
            f'<img src="cid:{qr_cid}" alt="QR Code Pix" width="220" height="220" '
            'style="display:inline-block;width:220px;height:220px;border-radius:12px;'
            f'background:#fff;padding:10px;border:1px solid {BRAND["border"]};"/>'
            "</p>"
            f'<p style="margin:0 0 16px;text-align:center;font-size:12px;color:{BRAND["muted"]};">'
            "Abra o app do banco e escaneie o QR Code</p>"
        )
    if qr_code:
        # Quebra visual do EMV para caber no mobile sem estourar layout
        safe = (
            qr_code.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
        )
        parts.append(
            f'<p style="margin:18px 0 6px;font-size:12px;letter-spacing:0.06em;'
            f'text-transform:uppercase;color:{BRAND["accent"]};">Pix copia e cola</p>'
            f'<div style="margin:0 0 8px;padding:14px 16px;background:#0e100e;'
            f'border:1px solid {BRAND["border"]};border-radius:10px;'
            f'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;'
            f'font-size:11px;line-height:1.55;color:{BRAND["text"]};word-break:break-all;">'
            f"{safe}</div>"
            f'<p style="margin:0 0 12px;font-size:12px;color:{BRAND["muted"]};">'
            "Copie o código no app do banco · Pix · pagamento na hora</p>"
        )
    if ticket:
        parts.append(
            f'<p style="margin:8px 0 0;font-size:13px;">'
            f'<a href="{ticket}" style="color:{BRAND["accent"]};text-decoration:underline;'
            f'text-underline-offset:2px;">Abrir página oficial do Pix (Mercado Pago)</a></p>'
        )
    return "".join(parts)


def _payment_pending_builder(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = str(ctx.get("nome") or "").strip() or "olá"
    amount = str(ctx.get("amount") or "197,00")
    method = str(ctx.get("method") or "pix").lower()
    checkout = str(ctx.get("checkout_url") or f"{app_base_url()}/checkout")
    greet = f"<p>Olá, {_strong(nome)}.</p>"

    if method == "pix":
        subject = "Seu Pix está pronto — falta só liberar o Radar"
        body = (
            greet
            + f"<p>Sua conta já está criada. O Pix de "
            f"<strong style='color:{BRAND['text']}'>R$ {amount}</strong> "
            f"está gerado e o acesso abre assim que o pagamento cair.</p>"
            + f"<p>Enquanto isso fica pendente, quem já está no Radar continua "
            f"filtrando CNAE, porte e território — e chegando primeiro nos "
            f"<strong style='color:{BRAND['text']}'>novos clientes</strong> "
            f"que o mercado solta todo dia.</p>"
            + f"<p style='color:{BRAND['text']};margin:18px 0 6px;'>"
            f"Cada hora sem ativar é uma janela de prospecção que não volta.</p>"
            + _pix_payload_block(ctx)
            + _btn("Concluir pagamento no checkout", checkout)
            + f"<p style='font-size:13px;margin-top:8px;'>Prefere pagar aí mesmo? "
            f"Use o QR ou o Pix copia e cola acima. Depois é só voltar ao Radar.</p>"
        )
        return subject, body

    subject = "Pagamento em análise — sua vaga no Radar está reservada"
    body = (
        greet
        + f"<p>Recebemos sua tentativa de pagamento de "
        f"<strong style='color:{BRAND['text']}'>R$ {amount}</strong>. "
        f"Ainda está em análise — assim que aprovar, o território comercial abre.</p>"
        + f"<p>Não deixe a fila esfriar: enquanto o cartão processa (ou se precisar "
        f"tentar de novo), quem já prospecta no Radar segue mapeando empresas e "
        f"<strong style='color:{BRAND['text']}'>fechando conversas</strong> "
        f"com quem você ainda não enxerga.</p>"
        + f"<p>Se algo travar, volte ao checkout e conclua com Pix ou outro cartão — "
        f"sua conta já está pronta.</p>"
        + _btn("Voltar ao checkout e liberar acesso", checkout)
    )
    return subject, body


def _wrap_html(
    title: str,
    body_html: str,
    *,
    eyebrow: str = "Radar Symbius",
    preheader: Optional[str] = None,
    unsubscribe_href: Optional[str] = None,
) -> str:
    unsub = ""
    if unsubscribe_href:
        unsub = (
            f'<p style="margin:14px 0 0;">'
            f'<a href="{unsubscribe_href}" style="color:{BRAND["muted"]};text-decoration:underline;'
            f'text-underline-offset:2px;">Não quero mais lembretes comerciais</a></p>'
        )
    preheader_html = ""
    if preheader:
        safe_pre = (
            preheader.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
        )
        preheader_html = (
            f'<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;'
            f'font-size:1px;line-height:1px;color:{BRAND["bg"]};">{safe_pre}'
            f'&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>'
        )
    logo = BRAND["logo"]
    return f"""<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:{BRAND['bg']};font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
  {preheader_html}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:{BRAND['bg']};padding:36px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;background:{BRAND['card']};border:1px solid {BRAND['border']};border-radius:16px;overflow:hidden;">
        <tr><td style="padding:28px 28px 8px;">
          <img src="{logo}" alt="Symbius Radar" width="140" height="auto" style="display:block;max-width:140px;height:auto;border:0;"/>
          <div style="margin-top:22px;font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:{BRAND['accent']};font-weight:500;">{eyebrow}</div>
          <h1 style="margin:10px 0 0;font-size:26px;line-height:1.2;color:{BRAND['text']};font-weight:400;letter-spacing:-0.03em;">{title}</h1>
        </td></tr>
        <tr><td style="padding:12px 28px 28px;color:{BRAND['muted']};font-size:15px;line-height:1.6;">
          {body_html}
        </td></tr>
        <tr><td style="padding:18px 28px 26px;border-top:1px solid {BRAND['border']};color:{BRAND['muted']};font-size:12px;line-height:1.5;">
          Radar Symbius · inteligência comercial B2B<br/>
          <a href="{app_base_url()}" style="color:{BRAND['accent']};text-decoration:none;">{app_base_url()}</a>
          {unsub}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>"""


def _expiring_copy(days_left: int, nome: str, *, is_trial: bool = False) -> tuple[str, str]:
    name = nome or "olá"
    cta = "Assinar agora" if is_trial else "Renovar agora"
    period = "período de teste" if is_trial else "acesso"
    if days_left >= 4:
        return (
            "Em 4 dias seu teste no Radar acaba" if is_trial else "Em 4 dias o Radar fecha o ciclo",
            f"<p>Olá, {_strong(name)}.</p>"
            f"<p>Em <strong style='color:{BRAND['text']}'>4 dias</strong> seu {period} encerra. "
            f"{'Assine' if is_trial else 'Renove'} antes de perder o ritmo de prospecção — CNAE, porte, território e contato no mesmo lugar.</p>"
            + _btn(cta, f"{app_base_url()}/checkout?renew=1"),
        )
    if days_left == 3:
        return (
            "Faltam 3 dias no seu teste do Radar" if is_trial else "Faltam 3 dias no seu ciclo do Radar",
            f"<p>Olá, {_strong(name)}.</p>"
            f"<p>O mercado não pausa. Com 3 dias restantes, {'assine' if is_trial else 'renove'} e continue filtrando quem abordar com método.</p>"
            + _btn("Assinar" if is_trial else "Renovar assinatura", f"{app_base_url()}/checkout?renew=1"),
        )
    if days_left == 2:
        return (
            "Só 2 dias de teste" if is_trial else "Só 2 dias de acesso ativo",
            f"<p>Olá, {_strong(name)}.</p>"
            f"<p>Em 48 horas o Radar fecha este {'teste' if is_trial else 'ciclo'}. "
            f"{'Assine' if is_trial else 'Garanta a renovação'} e mantenha o território sob controle.</p>"
            + _btn(cta, f"{app_base_url()}/checkout?renew=1"),
        )
    return (
        "Último dia do seu teste" if is_trial else "Último dia com acesso ativo",
        f"<p>Olá, {_strong(name)}.</p>"
        f"<p>Hoje é o último dia do seu {'teste' if is_trial else 'ciclo'}. "
        f"{'Assine' if is_trial else 'Renove'} agora para não interromper a prospecção.</p>"
        + _btn("Assinar hoje" if is_trial else "Renovar hoje", f"{app_base_url()}/checkout?renew=1"),
    )


def _abandoned_builder(day: int):
    copies = {
        1: (
            "Sua conta no Radar está pronta",
            "Sua conta está pronta. Falta só liberar o acesso com Pix ou cartão — e o território comercial abre na hora.",
            "Finalizar pagamento",
        ),
        2: (
            "O mercado não espera",
            "O mercado não espera — finalize o Pix ou cartão e entre no Radar com filtros, localização e contato.",
            "Ativar meu acesso",
        ),
        3: (
            "Ainda dá tempo de ativar",
            "Ainda dá tempo de ativar: CNAE, porte, UF e contato no mesmo Radar. Sua conta já está criada.",
            "Concluir assinatura",
        ),
        4: (
            "Último lembrete desta sequência",
            "Último lembrete desta sequência — sua vaga no Radar continua aberta hoje. Liberte o acesso e comece a prospectar.",
            "Liberar acesso agora",
        ),
    }

    def builder(ctx: dict[str, Any]) -> tuple[str, str]:
        subject, lead, cta = copies[day]
        nome = ctx.get("nome") or ""
        greet = f"<p>Olá, {_strong(nome)}.</p>" if nome else ""
        return (
            subject,
            greet + f"<p>{lead}</p>" + _btn(cta, f"{app_base_url()}/checkout"),
        )

    return builder


TEMPLATES: dict[str, Any] = {
    "welcome": lambda ctx: (
        (
            "Suas 24 horas de teste no Radar começaram"
            if ctx.get("trial")
            else "Seu território comercial já está no Radar"
        ),
        f"<p>Olá, {_strong(ctx.get('nome') or '')}.</p>"
        + (
            f"<p>Bem-vindo ao Radar Symbius. Seu período de teste está ativo até "
            f"{_strong(ctx.get('expires_at') or '—')} — explore à vontade, sem custo.</p>"
            if ctx.get("trial")
            else (
                f"<p>Bem-vindo ao Radar Symbius. Seu acesso está ativo até "
                f"{_strong(ctx.get('expires_at') or '—')}.</p>"
            )
        )
        + f"<p>Transforme dados públicos em visão clara de quem abordar, onde encontrar e por que cada empresa importa.</p>"
        + _btn("Abrir o Radar", f"{app_base_url()}/app"),
    ),
    "payment_received": lambda ctx: (
        "Pagamento confirmado · Radar",
        f"<p>Recebemos R$ {_strong(ctx.get('amount') or '47,00')}.</p>"
        f"<p>Acesso válido até {_strong(ctx.get('expires_at') or '—')}. Bom hunting.</p>"
        + _btn("Ver acesso", f"{app_base_url()}/app"),
    ),
    "access_expiring": lambda ctx: (
        (
            f"Faltam {int(ctx['hours_left'])}h para seu teste no Radar encerrar",
            f"<p>Olá, {_strong(str(ctx.get('nome') or ''))}.</p>"
            f"<p>Seu teste gratuito de 24 horas no Radar Symbius termina em cerca de "
            f"{_strong(str(int(ctx['hours_left'])) + ' horas')}.</p>"
            f"<p>Escolha um plano agora para manter suas buscas, listas e CRM ativos sem interrupção.</p>"
            + _btn("Assinar o Radar", f"{app_base_url()}/checkout?renew=1"),
        )
        if ctx.get("hours_left") is not None
        else _expiring_copy(
            int(ctx.get("days_left") or 1),
            str(ctx.get("nome") or ""),
            is_trial=bool(ctx.get("is_trial")),
        )
    ),
    "access_expired": lambda ctx: (
        (
            "Seu período de teste no Radar acabou"
            if ctx.get("is_trial")
            else "Seu acesso ao Radar expirou"
        ),
        f"<p>Olá, {_strong(ctx.get('nome') or '')}.</p>"
        + (
            f"<p>Seu período de teste no Radar encerrou. Escolha um plano para continuar filtrando o mercado B2B com método.</p>"
            if ctx.get("is_trial")
            else f"<p>O ciclo encerrou. Renove para voltar a filtrar o mercado B2B com método — sem recomeçar do zero.</p>"
        )
        + _btn(
            "Escolher plano" if ctx.get("is_trial") else "Assinar novamente",
            f"{app_base_url()}/checkout?renew=1",
        ),
    ),
    "renewal_success": lambda ctx: (
        "Renovação confirmada",
        f"<p>Olá, {_strong(ctx.get('nome') or '')}.</p>"
        f"<p>Cobrança aprovada. Novo ciclo até {_strong(ctx.get('expires_at') or '—')}.</p>"
        + _btn("Abrir o Radar", f"{app_base_url()}/app"),
    ),
    "payment_failed": lambda ctx: (
        "Não conseguimos renovar sua assinatura",
        f"<p>Olá, {_strong(ctx.get('nome') or '')}.</p>"
        f"<p>A cobrança automática não foi aprovada. Regularize o pagamento para manter o acesso ao Radar.</p>"
        + _btn("Regularizar", f"{app_base_url()}/checkout?renew=1"),
    ),
    "password_reset": lambda ctx: (
        "Redefinir senha · Radar",
        f"<p>Olá, {_strong(ctx.get('nome') or '')}.</p>"
        f"<p>Recebemos um pedido para redefinir sua senha. O link abaixo expira em 1 hora.</p>"
        f"<p>Se você não pediu isso, ignore este e-mail — sua conta permanece segura.</p>"
        + _btn(
            "Criar nova senha",
            ctx.get("reset_url") or f"{app_base_url()}/redefinir-senha",
        ),
    ),
    "winback": lambda ctx: (
        "O mercado continua se movendo",
        f"<p>Olá, {_strong(ctx.get('nome') or '')}.</p>"
        f"<p>Faz três dias que o Radar fechou o seu ciclo. O território não parou — volte quando quiser e retome a prospecção com método.</p>"
        + _btn("Voltar ao Radar", f"{app_base_url()}/checkout?renew=1"),
    ),
    "admin_new_subscriber": lambda ctx: (
        "Novo assinante no Radar",
        f"<p>{_strong(ctx.get('nome') or '')} · {ctx.get('email') or ''}</p>"
        f"<p>Método: {ctx.get('method') or '—'} · R$ {ctx.get('amount') or '197,00'}</p>"
        f"<p>Expira: {ctx.get('expires_at') or '—'}</p>",
    ),
    "admin_abuse_alert": lambda ctx: (
        "Alerta de volume anômalo — Radar",
        f"<p>Possível scraping / abuso na API.</p>"
        f"<p>user_id={_strong(ctx.get('user_id') or '')}</p>"
        f"<p>{ctx.get('detail') or ''}</p>"
        f"<p>Throttle automático aplicado. Revise a conta no painel admin.</p>",
    ),
    "test": lambda ctx: (
        "E-mail de teste — Radar",
        f"<p>Configuração Resend OK. Enviado para {ctx.get('to') or ''}.</p>"
        f"<p>Identidade visual LP Bruno ativa neste template.</p>",
    ),
    "checkout_abandoned_d1": _abandoned_builder(1),
    "checkout_abandoned_d2": _abandoned_builder(2),
    "checkout_abandoned_d3": _abandoned_builder(3),
    "checkout_abandoned_d4": _abandoned_builder(4),
    # Transacional (não entra em LIFECYCLE): Pix/cartão gerado e ainda pendente
    "payment_pending": _payment_pending_builder,
}


def _first_name(ctx: dict[str, Any]) -> str:
    raw = str(ctx.get("nome") or "").strip()
    if not raw:
        return "olá"
    return raw.split()[0]


def _callout(label: str, text_html: str) -> str:
    return (
        f'<div style="margin:22px 0;padding:16px 18px;background:#161915;'
        f'border:1px solid {BRAND["border"]};border-left:3px solid {BRAND["accent"]};'
        f'border-radius:10px;">'
        f'<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;'
        f'color:{BRAND["accent"]};font-weight:600;margin-bottom:6px;">{label}</div>'
        f'<div style="color:{BRAND["text"]};font-size:14px;line-height:1.6;">{text_html}</div>'
        f"</div>"
    )


def _steps_block(items: list[tuple[str, str]]) -> str:
    rows = []
    for idx, (head, desc) in enumerate(items, start=1):
        rows.append(
            f'<tr>'
            f'<td valign="top" style="width:28px;padding:6px 0;font-weight:700;'
            f'font-size:13px;color:{BRAND["accent"]};">{idx:02d}</td>'
            f'<td style="padding:6px 0;font-size:14px;line-height:1.55;color:{BRAND["muted"]};">'
            f'<strong style="color:{BRAND["text"]};">{head}</strong> — {desc}</td>'
            f"</tr>"
        )
    return (
        f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
        f'style="margin:18px 0 22px;padding:12px 16px;background:#151814;'
        f'border:1px solid {BRAND["border"]};border-radius:12px;">'
        + "".join(rows)
        + "</table>"
    )


def _plans_compare_block() -> str:
    return (
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
        'style="margin:22px 0;">'
        "<tr>"
        f'<td valign="top" width="50%" style="padding:0 6px 0 0;">'
        f'<div style="padding:16px;background:#151814;border:1px solid {BRAND["border"]};border-radius:12px;">'
        f'<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:{BRAND["muted"]};">Mensal</div>'
        f'<div style="margin:6px 0 4px;font-size:24px;font-weight:700;color:{BRAND["text"]};">R$ 47<span style="font-size:13px;font-weight:400;color:{BRAND["muted"]};">/mês</span></div>'
        f'<div style="font-size:12px;color:{BRAND["muted"]};line-height:1.5;">Flexibilidade total, sem fidelidade.</div>'
        "</div></td>"
        f'<td valign="top" width="50%" style="padding:0 0 0 6px;">'
        f'<div style="padding:16px;background:#181611;border:1px solid {BRAND["accent"]};border-radius:12px;">'
        f'<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:{BRAND["accent"]};font-weight:600;">Semestral · Mais escolhido</div>'
        f'<div style="margin:6px 0 4px;font-size:24px;font-weight:700;color:{BRAND["text"]};">6x R$ 32,83</div>'
        f'<div style="font-size:12px;color:{BRAND["muted"]};line-height:1.5;">Sem juros (R$ 197 no semestre). Economia de 30%.</div>'
        "</div></td>"
        "</tr></table>"
    )


RADAR_PRODUCT_URL = "https://radar.symbius.com.br/"


def _trial_d1_activation(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = _first_name(ctx)
    searches = int(ctx.get("total_searches") or 0)
    if searches <= 0:
        ctx["_preheader"] = "Sua conta no Radar está liberada — 50 empresas do seu ramo em 2 minutos."
        subject = "Você precisa de clientes, tem a ferramenta e não está usando?"
        body = (
            f"<p>{_strong(nome)}, vou ser direto com você.</p>"
            f"<p>Você criou sua conta no Radar porque precisa de novos clientes — não para colecionar mais um login parado.</p>"
            f"<p>Neste exato momento existem {_strong('10,9 milhões de empresas ativas')} liberadas na sua tela, "
            f"prontas para você filtrar por segmento, cidade, porte e contato disponível.</p>"
            + _steps_block(
                [
                    ("Escolha seu nicho ou CNAE", "defina o tipo de empresa que compra de você."),
                    ("Filtre por cidade e contato", "marque empresas com telefone ou e-mail disponível."),
                    ("Comece a abordar hoje", "em menos de 2 minutos você tem sua primeira lista real."),
                ]
            )
            + _callout(
                "Regra simples",
                "Não espere a semana virar. 10 minutos hoje no Radar valem mais do que um mês esperando indicação.",
            )
            + _btn("Fazer minha 1ª busca agora", RADAR_PRODUCT_URL)
        )
        return subject, body

    ctx["_preheader"] = "Filtre por telefone e salve os melhores no CRM para abordar hoje."
    subject = "Seu próximo cliente pode estar na busca que você fez ontem"
    body = (
        f"<p>Boa, {_strong(nome)} — você já deu o primeiro passo no Radar.</p>"
        f"<p>Agora é onde a maioria trava: olhar a lista e não partir para a abordagem. "
        f"Empresas na tela não pagam boleto — {_strong('conversas comerciais pagam')}.</p>"
        + _callout(
            "Faça isso nos próximos 10 minutos",
            "Volte na sua busca, filtre por empresas com telefone disponível e salve as 10 melhores no CRM interno do Radar para ligar ainda hoje.",
        )
        + _btn("Voltar para minha busca", RADAR_PRODUCT_URL)
    )
    return subject, body


def _trial_d3_next_client(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = _first_name(ctx)
    ctx["_preheader"] = "Pare de esperar indicação. Escolha quem você quer abordar em 3 minutos."
    subject = "O Radar pode trazer seu próximo cliente ainda hoje"
    body = (
        f"<p>{_strong(nome)}, quantos clientes novos entraram esta semana só esperando indicação?</p>"
        f"<p>Indicação é ótima, mas não tem previsibilidade. Quando o telefone não toca, o caixa sente.</p>"
        f"<p>Com o Radar aberto na sua frente, você inverte o jogo: em vez de torcer para alguém lembrar de você, "
        f"você {_strong('escolhe exatamente quais empresas quer abordar hoje')}.</p>"
        + _steps_block(
            [
                ("Segmente por mercado", "filtre por CNAE ou palavra-chave do setor que mais fecha com você."),
                ("Recorte sua região", "escolha estado e cidade onde você atende ou quer expandir."),
                ("Fale com 10 empresas hoje", "puxe os contatos disponíveis e dê o primeiro passo antes do almoço."),
            ]
        )
        + _btn("Montar minha lista hoje", RADAR_PRODUCT_URL)
    )
    return subject, body


def _trial_d5_ads_pain(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = _first_name(ctx)
    ctx["_preheader"] = "Pare de pagar por clique curioso e vá direto nas empresas certas."
    subject = "Gastando muito com campanhas sem resultado?"
    body = (
        f"<p>{_strong(nome)}, quem vende B2B conhece essa frustração:</p>"
        f"<p>Você coloca dinheiro em anúncio, paga por clique de curioso, responde gente fora do perfil — "
        f"e no fim do mês a conta não fecha.</p>"
        + _callout(
            "A diferença da prospecção ativa",
            "No Radar você não paga por clique nem espera o algoritmo adivinhar seu cliente. "
            "Você filtra empresas ativas pelo porte, segmento e cidade certos e vai falar direto com quem tem perfil de compra.",
        )
        + f"<p>Você ainda está nos seus {_strong('15 dias grátis')}. Aproveite para montar uma lista limpa e testar a abordagem ativa nesta semana.</p>"
        + _btn("Escolher minhas empresas-alvo", RADAR_PRODUCT_URL)
    )
    return subject, body


def _trial_d8_crm_routine(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = _first_name(ctx)
    crm_leads = int(ctx.get("crm_leads_count") or 0)
    ctx["_preheader"] = "Restam 7 dias grátis. Veja como transformar busca em rotina comercial."
    subject = "Lista parada não fecha venda (metade do seu teste já foi)"
    if crm_leads <= 0:
        middle = (
            f"<p>A maioria das vendas B2B não fecha na primeira ligação — fecha no {_strong('follow-up')}.</p>"
            + _callout(
                "Use o CRM que já está incluso",
                "Você não precisa de planilha solta. Salve cada empresa promissora no CRM interno do Radar, "
                "mova pelo funil e saiba todo dia exatamente para quem retornar.",
            )
        )
    else:
        middle = (
            f"<p>Você já começou a salvar oportunidades no CRM ({_strong(str(crm_leads))} no funil) — excelente sinal.</p>"
            + _callout(
                "Meta para os próximos 7 dias",
                "Coloque 15 empresas novas por dia no seu funil. Até o fim do teste você terá mais de 100 oportunidades reais em andamento.",
            )
        )
    body = (
        f"<p>{_strong(nome)}, metade do seu período gratuito já passou — ainda restam {_strong('7 dias')}.</p>"
        + middle
        + _btn("Abrir meu Radar agora", RADAR_PRODUCT_URL)
    )
    return subject, body


def _trial_d10_roi_math(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = _first_name(ctx)
    ctx["_preheader"] = "A conta simples que ninguém faz na hora de prospectar."
    subject = "Quanto vale 1 único cliente novo para o seu negócio?"
    body = (
        f"<p>{_strong(nome)}, faça uma conta rápida:</p>"
        f"<p>Quanto entra no seu caixa quando você fecha {_strong('1 único cliente novo')}? "
        f"R$ 500? R$ 2.000? R$ 10.000?</p>"
        + _callout(
            "A conta do Radar",
            "Um único cliente fechado com uma lista do Radar paga anos de assinatura — e o resto é lucro recorrente na sua operação.",
        )
        + f"<p>Você ainda tem {_strong('5 dias gratuitos')}. Use essa reta final para puxar novas empresas do seu mercado e validar na prática.</p>"
        + _btn("Ver oportunidades no meu mercado", RADAR_PRODUCT_URL)
    )
    return subject, body


def _trial_d12_offer_anchor(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = _first_name(ctx)
    ctx["_preheader"] = "Faltam 3 dias de teste — compare o mensal e o semestral sem juros."
    subject = "R$ 32,83 por mês para nunca mais ficar sem quem ligar"
    body = (
        f"<p>{_strong(nome)}, faltam {_strong('3 dias')} para o seu período gratuito encerrar.</p>"
        f"<p>Se o Radar já te mostrou empresas que você não encontrava antes, não deixe sua prospecção esfriar agora.</p>"
        + _plans_compare_block()
        + f"<p>Sua conta, suas buscas e tudo o que você salvou no CRM continuam intactos — sem interrupção.</p>"
        + _btn("Garantir meu acesso agora", RADAR_PRODUCT_URL)
    )
    return subject, body


def _trial_d14_last_day(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = _first_name(ctx)
    ctx["_preheader"] = "Sua conta e seu CRM ficam salvos, mas as buscas pausam em 24h."
    subject = "Amanhã seu acesso ao Radar pausa"
    body = (
        f"<p>{_strong(nome)}, seu teste gratuito de 15 dias termina {_strong('amanhã')}.</p>"
        f"<p>Fique tranquilo: sua conta e os dados que você salvou no CRM não são apagados. "
        f"Mas as buscas de novas empresas pausam até você escolher um plano.</p>"
        + _callout(
            "Mantenha o ritmo comercial",
            "Ative o Mensal (R$ 47) ou o Semestral (6x de R$ 32,83 sem juros) em menos de 1 minuto e continue prospectando sem parar.",
        )
        + _btn("Ativar meu plano antes de pausar", RADAR_PRODUCT_URL)
    )
    return subject, body


def _trial_d15_paused_rescue(ctx: dict[str, Any]) -> tuple[str, str]:
    nome = _first_name(ctx)
    ctx["_preheader"] = "Seu acesso pausou hoje, mas você pode voltar em 1 minuto."
    subject = "Seu teste acabou — o que faltou para você fechar?"
    body = (
        f"<p>{_strong(nome)}, seus 15 dias gratuitos no Radar terminaram hoje e o acesso às buscas foi pausado.</p>"
        f"<p>Se faltou tempo para testar direito ou se você já decidiu continuar, sua conta continua pronta — "
        f"basta escolher o plano Mensal (R$ 47) ou Semestral (6x R$ 32,83 sem juros) para liberar na hora.</p>"
        + _btn("Reativar meu Radar", RADAR_PRODUCT_URL)
    )
    return subject, body


TEMPLATES.update(
    {
        "trial_d1_activation": _trial_d1_activation,
        "trial_d3_next_client": _trial_d3_next_client,
        "trial_d5_ads_pain": _trial_d5_ads_pain,
        "trial_d8_crm_routine": _trial_d8_crm_routine,
        "trial_d10_roi_math": _trial_d10_roi_math,
        "trial_d12_offer_anchor": _trial_d12_offer_anchor,
        "trial_d14_last_day": _trial_d14_last_day,
        "trial_d15_paused_rescue": _trial_d15_paused_rescue,
    }
)


def _log_email(
    *,
    to_email: str,
    template: str,
    status: str,
    user_id: Optional[int] = None,
    provider_id: Optional[str] = None,
    error: Optional[str] = None,
) -> None:
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO email_log (user_id, to_email, template, status, provider_id, error)
                VALUES (%s, %s, %s, %s, %s, %s)
                """,
                (user_id, to_email, template, status, provider_id, error),
            )
            conn.commit()
    except Exception:
        logger.exception("Falha ao gravar email_log")


def _user_lifecycle_opted_out(user_id: int) -> bool:
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT COALESCE(email_lifecycle_opt_out, FALSE) AS opted
                FROM usuarios WHERE id = %s
                """,
                (user_id,),
            )
            row = cur.fetchone()
            return bool(row and row.get("opted"))
    except Exception:
        # Coluna ainda não migrada → não bloquear envio
        logger.warning("Falha ao ler email_lifecycle_opt_out (migration pendente?)")
        return False


def set_lifecycle_opt_out(user_id: int, opted_out: bool) -> bool:
    with get_conn() as conn, conn.cursor() as cur:
        if opted_out:
            cur.execute(
                """
                UPDATE usuarios SET
                    email_lifecycle_opt_out = TRUE,
                    email_lifecycle_opt_out_at = NOW(),
                    atualizado_em = NOW()
                WHERE id = %s
                RETURNING id
                """,
                (user_id,),
            )
        else:
            cur.execute(
                """
                UPDATE usuarios SET
                    email_lifecycle_opt_out = FALSE,
                    email_lifecycle_opt_out_at = NULL,
                    atualizado_em = NOW()
                WHERE id = %s
                RETURNING id
                """,
                (user_id,),
            )
        row = cur.fetchone()
        conn.commit()
    return bool(row)


def send_email(
    template: str,
    to_email: str,
    ctx: Optional[dict[str, Any]] = None,
    *,
    user_id: Optional[int] = None,
    attachments: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    ctx = dict(ctx or {})
    ctx.setdefault("to", to_email)
    builder = TEMPLATES.get(template)
    if not builder:
        raise ValueError(f"Template desconhecido: {template}")

    if template in LIFECYCLE_TEMPLATES and user_id is not None:
        if _user_lifecycle_opted_out(int(user_id)):
            _log_email(
                to_email=to_email,
                template=template,
                status="skipped",
                user_id=user_id,
                error="opt_out",
            )
            return {"ok": False, "skipped": True, "reason": "opt_out"}

    title, body = builder(ctx)
    unsub_href = None
    if template in LIFECYCLE_TEMPLATES and user_id is not None:
        unsub_href = unsubscribe_url(int(user_id))
    html = _wrap_html(
        title,
        body,
        eyebrow=str(ctx.get("_eyebrow") or "Radar Symbius"),
        preheader=str(ctx.get("_preheader") or "") or None,
        unsubscribe_href=unsub_href,
    )
    key = _resend_key()
    if not key:
        _log_email(
            to_email=to_email,
            template=template,
            status="skipped",
            user_id=user_id,
            error="RESEND_API_KEY ausente",
        )
        return {"ok": False, "skipped": True, "reason": "RESEND_API_KEY ausente"}

    payload: dict[str, Any] = {
        "from": f"Radar Symbius <{email_from()}>",
        "to": [to_email],
        "subject": title,
        "html": html,
    }
    if attachments:
        payload["attachments"] = attachments

    try:
        with httpx.Client(timeout=20.0) as client:
            res = client.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
        if res.status_code >= 400:
            err = res.text[:500]
            _log_email(
                to_email=to_email,
                template=template,
                status="error",
                user_id=user_id,
                error=err,
            )
            return {"ok": False, "error": err}
        data = res.json()
        provider_id = data.get("id")
        _log_email(
            to_email=to_email,
            template=template,
            status="sent",
            user_id=user_id,
            provider_id=provider_id,
        )
        return {"ok": True, "id": provider_id}
    except Exception as exc:
        logger.exception("Resend falhou")
        _log_email(
            to_email=to_email,
            template=template,
            status="error",
            user_id=user_id,
            error=str(exc)[:500],
        )
        return {"ok": False, "error": str(exc)}
