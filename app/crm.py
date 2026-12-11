"""CRM interno privado por assinante (pipeline Kanban + leads)."""

from __future__ import annotations

import csv
import logging
from datetime import date, datetime
from decimal import Decimal
from io import StringIO
from typing import Any, Optional

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.auth import get_conn

logger = logging.getLogger(__name__)

CRM_MAX_LEADS = 2000
CRM_LOOKUP_MAX = 200
SOCIO_ADMIN_CODES = ("05", "10", "16", "49")

DEFAULT_STAGES: list[tuple[str, int, bool, bool, bool]] = [
    # nome, posicao, is_won, is_lost, is_system
    ("Novo", 0, False, False, False),
    ("Contatado", 1, False, False, False),
    ("Qualificado", 2, False, False, False),
    ("Proposta", 3, False, False, False),
    ("Ganho", 4, True, False, True),
    ("Perdido", 5, False, True, True),
]

DEFAULT_LOSS_REASONS = ("Preço", "Sem fit", "Concorrente", "Sem resposta")

SNAPSHOT_KEYS = (
    "razao_social",
    "nome_fantasia",
    "tipo_estabelecimento",
    "situacao_descricao",
    "porte_descricao",
    "capital_social",
    "natureza_descricao",
    "cnae_fiscal_principal",
    "cnae_descricao",
    "uf",
    "municipio_nome",
    "bairro",
    "logradouro",
    "numero",
    "cep",
    "telefone",
    "telefone_2",
    "email",
    "opcao_simples",
    "data_inicio_atividade",
    "idade_anos",
    "socio_admin_nome",
    "qtd_socios",
    "qtd_filiais",
)


class LeadCreate(BaseModel):
    origem: str = Field(default="radar", max_length=16)
    cnpj: Optional[str] = Field(default=None, max_length=18)
    razao_social: Optional[str] = Field(default=None, max_length=240)
    telefone: Optional[str] = Field(default=None, max_length=40)
    email: Optional[str] = Field(default=None, max_length=180)
    uf: Optional[str] = Field(default=None, max_length=2)
    municipio_nome: Optional[str] = Field(default=None, max_length=120)
    valor_negociado: Optional[float] = None


class LeadLookup(BaseModel):
    cnpjs: list[str] = Field(default_factory=list, max_length=CRM_LOOKUP_MAX)


class LeadPatch(BaseModel):
    notas: Optional[str] = None
    valor_negociado: Optional[float] = None
    clear_valor_negociado: bool = False
    stage_id: Optional[int] = None
    before_id: Optional[int] = None
    after_id: Optional[int] = None
    motivo_perda: Optional[str] = Field(default=None, max_length=120)
    clear_motivo_perda: bool = False
    # Edição de perfil (somente leads manuais)
    razao_social: Optional[str] = Field(default=None, max_length=240)
    nome_fantasia: Optional[str] = Field(default=None, max_length=240)
    telefone: Optional[str] = Field(default=None, max_length=40)
    email: Optional[str] = Field(default=None, max_length=180)
    uf: Optional[str] = Field(default=None, max_length=2)
    municipio_nome: Optional[str] = Field(default=None, max_length=120)
    cnpj: Optional[str] = Field(default=None, max_length=18)
    clear_cnpj: bool = False


class StageCreate(BaseModel):
    nome: str = Field(min_length=1, max_length=80)
    cor: Optional[str] = Field(default=None, max_length=32)


class StagePatch(BaseModel):
    nome: Optional[str] = Field(default=None, min_length=1, max_length=80)
    cor: Optional[str] = Field(default=None, max_length=32)
    posicao: Optional[int] = None
    before_id: Optional[int] = None
    after_id: Optional[int] = None


class StageBatchItem(BaseModel):
    id: Optional[int] = None
    nome: str = Field(min_length=1, max_length=80)
    cor: Optional[str] = Field(default=None, max_length=32)


class StagesReplace(BaseModel):
    stages: list[StageBatchItem] = Field(min_length=2, max_length=40)


class LossReasonItem(BaseModel):
    id: Optional[int] = None
    nome: str = Field(min_length=1, max_length=80)


class LossReasonsReplace(BaseModel):
    items: list[LossReasonItem] = Field(default_factory=list, max_length=40)


def _digits(value: str, *, size: Optional[int] = None) -> str:
    d = "".join(ch for ch in (value or "") if ch.isdigit())
    if size is not None:
        d = d.zfill(size)[-size:]
    return d


def _jsonable(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    return value


def _stage_public(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "pipeline_id": row["pipeline_id"],
        "nome": row["nome"],
        "posicao": row["posicao"],
        "cor": row.get("cor"),
        "is_won": bool(row.get("is_won")),
        "is_lost": bool(row.get("is_lost")),
        "is_system": bool(row.get("is_system")),
    }


def _lead_light(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "cnpj": row.get("cnpj"),
        "razao_social": row.get("razao_social"),
        "nome_fantasia": row.get("nome_fantasia"),
        "uf": row.get("uf"),
        "municipio_nome": row.get("municipio_nome"),
        "telefone": row.get("telefone"),
        "stage_id": row["stage_id"],
        "posicao": row["posicao"],
        "valor_negociado": _jsonable(row.get("valor_negociado")),
        "origem": row.get("origem") or "radar",
        "motivo_perda": row.get("motivo_perda") or None,
        "ultimo_contato_em": _jsonable(row.get("ultimo_contato_em")),
        "proximo_contato_em": _jsonable(row.get("proximo_contato_em")),
        "atualizado_em": _jsonable(row.get("atualizado_em")),
    }


def _lead_full(row: dict[str, Any]) -> dict[str, Any]:
    out = _lead_light(row)
    for key in SNAPSHOT_KEYS:
        out[key] = _jsonable(row.get(key))
    out["cnpj_basico"] = row.get("cnpj_basico")
    out["pipeline_id"] = row["pipeline_id"]
    out["notas"] = row.get("notas") or ""
    out["criado_em"] = _jsonable(row.get("criado_em"))
    return out


def _seed_loss_reasons(cur, user_id: int) -> None:
    cur.execute(
        "SELECT COUNT(*)::int AS n FROM crm_loss_reasons WHERE user_id = %s",
        (user_id,),
    )
    if int(cur.fetchone()["n"] or 0) > 0:
        return
    for pos, nome in enumerate(DEFAULT_LOSS_REASONS):
        cur.execute(
            """
            INSERT INTO crm_loss_reasons (user_id, nome, posicao)
            VALUES (%s, %s, %s)
            """,
            (user_id, nome, pos),
        )


def _entry_stage_id(stages: list[dict[str, Any]]) -> Optional[int]:
    for s in stages:
        if not s.get("is_won") and not s.get("is_lost"):
            return int(s["id"])
    return None


def ensure_pipeline(user_id: int) -> dict[str, Any]:
    """Garante 1 pipeline + stages padrão + motivos default por usuário (idempotente)."""
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO crm_pipelines (user_id, nome)
            VALUES (%s, 'Pipeline')
            ON CONFLICT (user_id) DO UPDATE SET nome = crm_pipelines.nome
            RETURNING id, user_id, nome, criado_em
            """,
            (user_id,),
        )
        pipeline = cur.fetchone()
        cur.execute(
            "SELECT COUNT(*)::int AS n FROM crm_stages WHERE pipeline_id = %s",
            (pipeline["id"],),
        )
        if int(cur.fetchone()["n"] or 0) == 0:
            for nome, pos, is_won, is_lost, is_system in DEFAULT_STAGES:
                cur.execute(
                    """
                    INSERT INTO crm_stages
                        (pipeline_id, user_id, nome, posicao, is_won, is_lost, is_system)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    """,
                    (pipeline["id"], user_id, nome, pos, is_won, is_lost, is_system),
                )
        _seed_loss_reasons(cur, user_id)
        conn.commit()
        return dict(pipeline)


def _list_stages(cur, user_id: int, pipeline_id: int) -> list[dict[str, Any]]:
    cur.execute(
        """
        SELECT id, pipeline_id, user_id, nome, posicao, cor, is_won, is_lost, is_system
        FROM crm_stages
        WHERE user_id = %s AND pipeline_id = %s
        ORDER BY posicao, id
        """,
        (user_id, pipeline_id),
    )
    return list(cur.fetchall())


def get_board(user_id: int) -> dict[str, Any]:
    pipeline = ensure_pipeline(user_id)
    with get_conn() as conn, conn.cursor() as cur:
        stages = _list_stages(cur, user_id, pipeline["id"])
        cur.execute(
            """
            SELECT id, cnpj, razao_social, nome_fantasia, uf, municipio_nome,
                   telefone, stage_id, posicao, valor_negociado, origem, motivo_perda,
                   ultimo_contato_em, proximo_contato_em, atualizado_em
            FROM crm_leads
            WHERE user_id = %s AND pipeline_id = %s
            ORDER BY stage_id, posicao, id
            """,
            (user_id, pipeline["id"]),
        )
        leads = [_lead_light(r) for r in cur.fetchall()]
        cur.execute(
            """
            SELECT stage_id, COUNT(*)::int AS n
            FROM crm_leads
            WHERE user_id = %s AND pipeline_id = %s
            GROUP BY stage_id
            """,
            (user_id, pipeline["id"]),
        )
        counts = {int(r["stage_id"]): int(r["n"]) for r in cur.fetchall()}
    return {
        "pipeline": {
            "id": pipeline["id"],
            "nome": pipeline["nome"],
            "criado_em": _jsonable(pipeline.get("criado_em")),
        },
        "stages": [_stage_public(s) for s in stages],
        "leads": leads,
        "counts": counts,
        "total": len(leads),
        "max_leads": CRM_MAX_LEADS,
    }


def _fetch_snapshot(cnpj14: str) -> dict[str, Any]:
    admin_ph = ", ".join(["%s"] * len(SOCIO_ADMIN_CODES))
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            f"""
            SELECT
                v.cnpj, v.cnpj_basico, v.razao_social, v.nome_fantasia, v.tipo_estabelecimento,
                v.situacao_descricao, v.porte_descricao, v.capital_social, v.natureza_descricao,
                v.cnae_fiscal_principal, v.cnae_descricao, v.uf, v.municipio_nome, v.bairro,
                v.logradouro, v.numero, v.cep, v.telefone, v.telefone_2, v.email, v.opcao_simples,
                v.data_inicio_atividade,
                CASE
                    WHEN v.data_inicio_atividade IS NULL THEN NULL
                    ELSE EXTRACT(YEAR FROM AGE(CURRENT_DATE, v.data_inicio_atividade))::int
                END AS idade_anos,
                adm.socio_admin_nome,
                COALESCE(soc.qtd_socios, 0) AS qtd_socios,
                COALESCE(fil.qtd_filiais, 0) AS qtd_filiais
            FROM v_prospectos v
            LEFT JOIN LATERAL (
                SELECT COUNT(*)::int AS qtd_socios
                FROM socios s WHERE s.cnpj_basico = v.cnpj_basico
            ) soc ON TRUE
            LEFT JOIN LATERAL (
                SELECT GREATEST(COUNT(*)::int - 1, 0) AS qtd_filiais
                FROM estabelecimentos e2 WHERE e2.cnpj_basico = v.cnpj_basico
            ) fil ON TRUE
            LEFT JOIN LATERAL (
                SELECT s.nome_socio AS socio_admin_nome
                FROM socios s
                WHERE s.cnpj_basico = v.cnpj_basico
                  AND s.qualificacao_socio IN ({admin_ph})
                ORDER BY CASE s.qualificacao_socio
                    WHEN '49' THEN 0 WHEN '05' THEN 1 WHEN '16' THEN 2 ELSE 3
                END, s.nome_socio
                LIMIT 1
            ) adm ON TRUE
            WHERE v.cnpj_basico = %s AND v.cnpj = %s
            LIMIT 1
            """,
            [*SOCIO_ADMIN_CODES, cnpj14[:8], cnpj14],
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Empresa não encontrada na base")
    return dict(row)


def _first_stage_id(cur, user_id: int, pipeline_id: int) -> int:
    cur.execute(
        """
        SELECT id FROM crm_stages
        WHERE user_id = %s AND pipeline_id = %s
        ORDER BY posicao, id LIMIT 1
        """,
        (user_id, pipeline_id),
    )
    stage = cur.fetchone()
    if not stage:
        raise HTTPException(status_code=500, detail="Pipeline sem colunas")
    return int(stage["id"])


def _assert_lead_capacity(cur, user_id: int) -> None:
    cur.execute(
        "SELECT COUNT(*)::int AS n FROM crm_leads WHERE user_id = %s",
        (user_id,),
    )
    if int(cur.fetchone()["n"] or 0) >= CRM_MAX_LEADS:
        raise HTTPException(
            status_code=400,
            detail=f"Limite de {CRM_MAX_LEADS} leads no CRM atingido",
        )


def create_lead(user_id: int, payload: LeadCreate) -> dict[str, Any]:
    origem = (payload.origem or "radar").strip().lower()
    if origem not in {"radar", "manual"}:
        raise HTTPException(status_code=400, detail="origem inválida")

    valor = payload.valor_negociado
    if valor is not None and valor < 0:
        raise HTTPException(status_code=400, detail="valor_negociado inválido")

    pipeline = ensure_pipeline(user_id)

    if origem == "radar":
        cnpj14 = _digits(payload.cnpj or "", size=14)
        if len(cnpj14) != 14:
            raise HTTPException(status_code=400, detail="CNPJ inválido")
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM crm_leads WHERE user_id = %s AND cnpj = %s",
                (user_id, cnpj14),
            )
            existing = cur.fetchone()
            if existing:
                raise HTTPException(
                    status_code=409,
                    detail={"message": "Lead já está no CRM", "lead_id": existing["id"]},
                )
            _assert_lead_capacity(cur, user_id)
            stage_id = _first_stage_id(cur, user_id, pipeline["id"])

        snap = _fetch_snapshot(cnpj14)
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT COALESCE(MIN(posicao), 0) - 1 AS p
                FROM crm_leads
                WHERE user_id = %s AND stage_id = %s
                """,
                (user_id, stage_id),
            )
            pos = int(cur.fetchone()["p"] or 0)
            cur.execute(
                """
                INSERT INTO crm_leads (
                    user_id, pipeline_id, stage_id, posicao, cnpj, cnpj_basico, origem,
                    valor_negociado,
                    razao_social, nome_fantasia, tipo_estabelecimento, situacao_descricao,
                    porte_descricao, capital_social, natureza_descricao, cnae_fiscal_principal,
                    cnae_descricao, uf, municipio_nome, bairro, logradouro, numero, cep,
                    telefone, telefone_2, email, opcao_simples, data_inicio_atividade,
                    idade_anos, socio_admin_nome, qtd_socios, qtd_filiais
                ) VALUES (
                    %s, %s, %s, %s, %s, %s, 'radar',
                    %s,
                    %s, %s, %s, %s,
                    %s, %s, %s, %s,
                    %s, %s, %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s,
                    %s, %s, %s, %s
                )
                RETURNING *
                """,
                (
                    user_id,
                    pipeline["id"],
                    stage_id,
                    pos,
                    cnpj14,
                    snap.get("cnpj_basico") or cnpj14[:8],
                    valor,
                    snap.get("razao_social"),
                    snap.get("nome_fantasia"),
                    snap.get("tipo_estabelecimento"),
                    snap.get("situacao_descricao"),
                    snap.get("porte_descricao"),
                    snap.get("capital_social"),
                    snap.get("natureza_descricao"),
                    snap.get("cnae_fiscal_principal"),
                    snap.get("cnae_descricao"),
                    snap.get("uf"),
                    snap.get("municipio_nome"),
                    snap.get("bairro"),
                    snap.get("logradouro"),
                    snap.get("numero"),
                    snap.get("cep"),
                    snap.get("telefone"),
                    snap.get("telefone_2"),
                    snap.get("email"),
                    snap.get("opcao_simples"),
                    snap.get("data_inicio_atividade"),
                    snap.get("idade_anos"),
                    snap.get("socio_admin_nome"),
                    int(snap.get("qtd_socios") or 0),
                    int(snap.get("qtd_filiais") or 0),
                ),
            )
            row = cur.fetchone()
            _log_activity(cur, user_id, int(row["id"]), "created", "Empresa adicionada ao CRM · Origem: Radar")
            conn.commit()
        return _lead_full(row)

    # Manual
    razao = (payload.razao_social or "").strip()
    if len(razao) < 2:
        raise HTTPException(status_code=400, detail="Informe a razão social")

    cnpj14: Optional[str] = None
    cnpj_basico: Optional[str] = None
    snap: dict[str, Any] = {}
    raw_cnpj = (payload.cnpj or "").strip()
    if raw_cnpj:
        digits = _digits(raw_cnpj, size=14)
        if len(digits) != 14:
            raise HTTPException(status_code=400, detail="CNPJ inválido")
        cnpj14 = digits
        try:
            snap = _fetch_snapshot(digits)
            cnpj_basico = snap.get("cnpj_basico") or digits[:8]
        except HTTPException:
            snap = {}
            cnpj_basico = digits[:8]

    with get_conn() as conn, conn.cursor() as cur:
        if cnpj14:
            cur.execute(
                "SELECT id FROM crm_leads WHERE user_id = %s AND cnpj = %s",
                (user_id, cnpj14),
            )
            existing = cur.fetchone()
            if existing:
                raise HTTPException(
                    status_code=409,
                    detail={"message": "Lead já está no CRM", "lead_id": existing["id"]},
                )
        _assert_lead_capacity(cur, user_id)
        stage_id = _first_stage_id(cur, user_id, pipeline["id"])
        cur.execute(
            """
            SELECT COALESCE(MIN(posicao), 0) - 1 AS p
            FROM crm_leads
            WHERE user_id = %s AND stage_id = %s
            """,
            (user_id, stage_id),
        )
        pos = int(cur.fetchone()["p"] or 0)
        uf = (payload.uf or snap.get("uf") or "").strip().upper()[:2] or None
        cur.execute(
            """
            INSERT INTO crm_leads (
                user_id, pipeline_id, stage_id, posicao, cnpj, cnpj_basico, origem,
                valor_negociado, razao_social, nome_fantasia, telefone, email, uf,
                municipio_nome, situacao_descricao, porte_descricao, capital_social,
                natureza_descricao, cnae_fiscal_principal, cnae_descricao, bairro,
                logradouro, numero, cep, telefone_2, opcao_simples,
                data_inicio_atividade, idade_anos, socio_admin_nome, qtd_socios, qtd_filiais
            ) VALUES (
                %s, %s, %s, %s, %s, %s, 'manual',
                %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s,
                %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s
            )
            RETURNING *
            """,
            (
                user_id,
                pipeline["id"],
                stage_id,
                pos,
                cnpj14,
                cnpj_basico,
                valor,
                snap.get("razao_social") or razao,
                snap.get("nome_fantasia"),
                (payload.telefone or snap.get("telefone") or "").strip() or None,
                (payload.email or snap.get("email") or "").strip() or None,
                uf,
                (payload.municipio_nome or snap.get("municipio_nome") or "").strip() or None,
                snap.get("situacao_descricao"),
                snap.get("porte_descricao"),
                snap.get("capital_social"),
                snap.get("natureza_descricao"),
                snap.get("cnae_fiscal_principal"),
                snap.get("cnae_descricao"),
                snap.get("bairro"),
                snap.get("logradouro"),
                snap.get("numero"),
                snap.get("cep"),
                snap.get("telefone_2"),
                snap.get("opcao_simples"),
                snap.get("data_inicio_atividade"),
                snap.get("idade_anos"),
                snap.get("socio_admin_nome"),
                int(snap.get("qtd_socios") or 0),
                int(snap.get("qtd_filiais") or 0),
            ),
        )
        row = cur.fetchone()
        _log_activity(cur, user_id, int(row["id"]), "created", "Empresa adicionada ao CRM · Origem: Manual")
        conn.commit()
    return _lead_full(row)


def lookup_leads(user_id: int, cnpjs: list[str]) -> dict[str, int]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in cnpjs[:CRM_LOOKUP_MAX]:
        d = _digits(raw, size=14)
        if len(d) == 14 and d not in seen:
            seen.add(d)
            cleaned.append(d)
    if not cleaned:
        return {}
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT cnpj, id FROM crm_leads
            WHERE user_id = %s AND cnpj = ANY(%s)
            """,
            (user_id, cleaned),
        )
        return {r["cnpj"]: int(r["id"]) for r in cur.fetchall()}


def get_lead(user_id: int, lead_id: int) -> dict[str, Any]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM crm_leads WHERE id = %s AND user_id = %s",
            (lead_id, user_id),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Lead não encontrado")
    return _lead_full(row)


def _compute_pos(
    cur,
    *,
    user_id: int,
    stage_id: int,
    before_id: Optional[int],
    after_id: Optional[int],
    exclude_id: Optional[int] = None,
) -> int:
    if before_id is not None:
        cur.execute(
            """
            SELECT posicao FROM crm_leads
            WHERE id = %s AND user_id = %s AND stage_id = %s
            """,
            (before_id, user_id, stage_id),
        )
        before = cur.fetchone()
        if not before:
            raise HTTPException(status_code=400, detail="before_id inválido")
        cur.execute(
            """
            SELECT posicao FROM crm_leads
            WHERE user_id = %s AND stage_id = %s AND posicao < %s
              AND (%s::bigint IS NULL OR id <> %s)
            ORDER BY posicao DESC LIMIT 1
            """,
            (user_id, stage_id, before["posicao"], exclude_id, exclude_id),
        )
        prev = cur.fetchone()
        if prev:
            return (int(prev["posicao"]) + int(before["posicao"])) // 2
        return int(before["posicao"]) - 1
    if after_id is not None:
        cur.execute(
            """
            SELECT posicao FROM crm_leads
            WHERE id = %s AND user_id = %s AND stage_id = %s
            """,
            (after_id, user_id, stage_id),
        )
        after = cur.fetchone()
        if not after:
            raise HTTPException(status_code=400, detail="after_id inválido")
        cur.execute(
            """
            SELECT posicao FROM crm_leads
            WHERE user_id = %s AND stage_id = %s AND posicao > %s
              AND (%s::bigint IS NULL OR id <> %s)
            ORDER BY posicao ASC LIMIT 1
            """,
            (user_id, stage_id, after["posicao"], exclude_id, exclude_id),
        )
        nxt = cur.fetchone()
        if nxt:
            return (int(after["posicao"]) + int(nxt["posicao"])) // 2
        return int(after["posicao"]) + 1
    cur.execute(
        """
        SELECT COALESCE(MIN(posicao), 0) - 1 AS p
        FROM crm_leads
        WHERE user_id = %s AND stage_id = %s
          AND (%s::bigint IS NULL OR id <> %s)
        """,
        (user_id, stage_id, exclude_id, exclude_id),
    )
    return int(cur.fetchone()["p"] or 0)


def patch_lead(user_id: int, lead_id: int, payload: LeadPatch) -> dict[str, Any]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM crm_leads WHERE id = %s AND user_id = %s FOR UPDATE",
            (lead_id, user_id),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Lead não encontrado")

        notes = payload.notas if payload.notas is not None else row.get("notas")
        if payload.clear_valor_negociado:
            valor = None
        elif payload.valor_negociado is not None:
            if payload.valor_negociado < 0:
                raise HTTPException(status_code=400, detail="valor_negociado inválido")
            valor = payload.valor_negociado
        else:
            valor = row.get("valor_negociado")
        stage_id = int(payload.stage_id) if payload.stage_id is not None else int(row["stage_id"])
        moving = (
            payload.stage_id is not None
            or payload.before_id is not None
            or payload.after_id is not None
        )
        pos = int(row["posicao"])
        cur.execute(
            """
            SELECT id, is_won, is_lost FROM crm_stages
            WHERE id = %s AND user_id = %s
            """,
            (stage_id, user_id),
        )
        target_stage = cur.fetchone()
        if not target_stage:
            raise HTTPException(status_code=400, detail="Coluna inválida")
        if moving:
            pos = _compute_pos(
                cur,
                user_id=user_id,
                stage_id=stage_id,
                before_id=payload.before_id,
                after_id=payload.after_id,
                exclude_id=lead_id,
            )

        motivo = row.get("motivo_perda")
        if payload.clear_motivo_perda:
            motivo = None
        elif payload.motivo_perda is not None:
            motivo = payload.motivo_perda.strip() or None

        if target_stage.get("is_lost"):
            cur.execute(
                "SELECT COUNT(*)::int AS n FROM crm_loss_reasons WHERE user_id = %s",
                (user_id,),
            )
            has_reasons = int(cur.fetchone()["n"] or 0) > 0
            if has_reasons and not motivo:
                raise HTTPException(status_code=400, detail="Informe o motivo da perda")
        else:
            # Saindo de perdido (ou permanecendo em etapa aberta/ganho)
            if payload.stage_id is not None or payload.clear_motivo_perda:
                motivo = None if not target_stage.get("is_lost") else motivo
            if not target_stage.get("is_lost"):
                motivo = None

        origem = (row.get("origem") or "radar").strip().lower()
        profile_keys = (
            "razao_social",
            "nome_fantasia",
            "telefone",
            "email",
            "uf",
            "municipio_nome",
            "cnpj",
            "clear_cnpj",
        )
        wants_profile = any(getattr(payload, k) is not None for k in profile_keys[:-1]) or payload.clear_cnpj
        if wants_profile and origem != "manual":
            raise HTTPException(status_code=400, detail="Só leads manuais podem editar esses campos")

        razao = row.get("razao_social")
        fantasia = row.get("nome_fantasia")
        telefone = row.get("telefone")
        email = row.get("email")
        uf = row.get("uf")
        municipio = row.get("municipio_nome")
        cnpj = row.get("cnpj")
        cnpj_basico = row.get("cnpj_basico")

        if origem == "manual" and wants_profile:
            if payload.razao_social is not None:
                razao = payload.razao_social.strip() or None
                if not razao:
                    raise HTTPException(status_code=400, detail="Informe a razão social / nome")
            if payload.nome_fantasia is not None:
                fantasia = payload.nome_fantasia.strip() or None
            if payload.telefone is not None:
                telefone = payload.telefone.strip() or None
            if payload.email is not None:
                email = payload.email.strip() or None
            if payload.uf is not None:
                uf_raw = payload.uf.strip().upper()
                uf = uf_raw[:2] if uf_raw else None
            if payload.municipio_nome is not None:
                municipio = payload.municipio_nome.strip() or None
            if payload.clear_cnpj:
                cnpj = None
                cnpj_basico = None
            elif payload.cnpj is not None:
                digits = _digits(payload.cnpj)
                if not digits:
                    cnpj = None
                    cnpj_basico = None
                elif len(digits) != 14:
                    raise HTTPException(status_code=400, detail="CNPJ inválido")
                else:
                    cur.execute(
                        """
                        SELECT id FROM crm_leads
                        WHERE user_id = %s AND cnpj = %s AND id <> %s
                        """,
                        (user_id, digits, lead_id),
                    )
                    if cur.fetchone():
                        raise HTTPException(status_code=409, detail="CNPJ já está em outro lead")
                    cnpj = digits
                    cnpj_basico = digits[:8]

        cur.execute(
            """
            UPDATE crm_leads SET
                notas = %s,
                valor_negociado = %s,
                stage_id = %s,
                posicao = %s,
                razao_social = %s,
                nome_fantasia = %s,
                telefone = %s,
                email = %s,
                uf = %s,
                municipio_nome = %s,
                cnpj = %s,
                cnpj_basico = %s,
                motivo_perda = %s,
                atualizado_em = NOW()
            WHERE id = %s AND user_id = %s
            RETURNING *
            """,
            (
                notes,
                valor,
                stage_id,
                pos,
                razao,
                fantasia,
                telefone,
                email,
                uf,
                municipio,
                cnpj,
                cnpj_basico,
                motivo,
                lead_id,
                user_id,
            ),
        )
        updated = cur.fetchone()
        if int(stage_id) != int(row["stage_id"]):
            cur.execute(
                "SELECT id, nome FROM crm_stages WHERE id IN (%s, %s) AND user_id = %s",
                (int(row["stage_id"]), int(stage_id), user_id),
            )
            names = {int(r["id"]): str(r["nome"]) for r in cur.fetchall()}
            old_name = names.get(int(row["stage_id"]), "etapa anterior")
            new_name = names.get(int(stage_id), "nova etapa")
            stage_desc = f"Movido de {old_name} para {new_name}"
            if motivo:
                stage_desc += f" · Motivo: {motivo}"
            _log_activity(cur, user_id, lead_id, "stage_change", stage_desc)
        conn.commit()
    return _lead_full(updated)


def delete_lead(user_id: int, lead_id: int) -> dict[str, str]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM crm_leads WHERE id = %s AND user_id = %s RETURNING id",
            (lead_id, user_id),
        )
        row = cur.fetchone()
        conn.commit()
    if not row:
        raise HTTPException(status_code=404, detail="Lead não encontrado")
    return {"ok": "deleted"}


def refresh_lead(user_id: int, lead_id: int) -> dict[str, Any]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, cnpj FROM crm_leads WHERE id = %s AND user_id = %s",
            (lead_id, user_id),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Lead não encontrado")
    if not row.get("cnpj"):
        raise HTTPException(status_code=400, detail="Lead manual sem CNPJ para atualizar")
    snap = _fetch_snapshot(row["cnpj"])
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE crm_leads SET
                razao_social = %s, nome_fantasia = %s, tipo_estabelecimento = %s,
                situacao_descricao = %s, porte_descricao = %s, capital_social = %s,
                natureza_descricao = %s, cnae_fiscal_principal = %s, cnae_descricao = %s,
                uf = %s, municipio_nome = %s, bairro = %s, logradouro = %s, numero = %s,
                cep = %s, telefone = %s, telefone_2 = %s, email = %s, opcao_simples = %s,
                data_inicio_atividade = %s, idade_anos = %s, socio_admin_nome = %s,
                qtd_socios = %s, qtd_filiais = %s, atualizado_em = NOW()
            WHERE id = %s AND user_id = %s
            RETURNING *
            """,
            (
                snap.get("razao_social"),
                snap.get("nome_fantasia"),
                snap.get("tipo_estabelecimento"),
                snap.get("situacao_descricao"),
                snap.get("porte_descricao"),
                snap.get("capital_social"),
                snap.get("natureza_descricao"),
                snap.get("cnae_fiscal_principal"),
                snap.get("cnae_descricao"),
                snap.get("uf"),
                snap.get("municipio_nome"),
                snap.get("bairro"),
                snap.get("logradouro"),
                snap.get("numero"),
                snap.get("cep"),
                snap.get("telefone"),
                snap.get("telefone_2"),
                snap.get("email"),
                snap.get("opcao_simples"),
                snap.get("data_inicio_atividade"),
                snap.get("idade_anos"),
                snap.get("socio_admin_nome"),
                int(snap.get("qtd_socios") or 0),
                int(snap.get("qtd_filiais") or 0),
                lead_id,
                user_id,
            ),
        )
        updated = cur.fetchone()
        conn.commit()
    return _lead_full(updated)


def create_stage(user_id: int, payload: StageCreate) -> dict[str, Any]:
    pipeline = ensure_pipeline(user_id)
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT COALESCE(MAX(posicao), -1) + 1 AS p
            FROM crm_stages
            WHERE pipeline_id = %s AND user_id = %s AND is_system = FALSE
            """,
            (pipeline["id"], user_id),
        )
        # Insert before system stages (won/lost): place at max non-system + 1, then bump system
        pos = int(cur.fetchone()["p"] or 0)
        cur.execute(
            """
            UPDATE crm_stages SET posicao = posicao + 1
            WHERE pipeline_id = %s AND user_id = %s AND is_system = TRUE AND posicao >= %s
            """,
            (pipeline["id"], user_id, pos),
        )
        cur.execute(
            """
            INSERT INTO crm_stages (pipeline_id, user_id, nome, posicao, cor)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING *
            """,
            (pipeline["id"], user_id, payload.nome.strip(), pos, payload.cor),
        )
        row = cur.fetchone()
        conn.commit()
    return _stage_public(row)


def patch_stage(user_id: int, stage_id: int, payload: StagePatch) -> dict[str, Any]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM crm_stages WHERE id = %s AND user_id = %s FOR UPDATE",
            (stage_id, user_id),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Coluna não encontrada")

        nome = payload.nome.strip() if payload.nome is not None else row["nome"]
        cor = payload.cor if payload.cor is not None else row.get("cor")
        pos = int(row["posicao"])

        if payload.posicao is not None or payload.before_id is not None or payload.after_id is not None:
            stages = _list_stages(cur, user_id, row["pipeline_id"])
            ids = [int(s["id"]) for s in stages]
            if stage_id not in ids:
                raise HTTPException(status_code=404, detail="Coluna não encontrada")
            ids.remove(stage_id)
            if payload.before_id is not None:
                if payload.before_id not in ids and payload.before_id != stage_id:
                    # before may still be in original list
                    pass
                target = [i for i in [int(s["id"]) for s in stages] if i != stage_id]
                if payload.before_id not in [int(s["id"]) for s in stages]:
                    raise HTTPException(status_code=400, detail="before_id inválido")
                insert_at = target.index(payload.before_id) if payload.before_id in target else 0
                target.insert(insert_at, stage_id)
            elif payload.after_id is not None:
                target = [i for i in [int(s["id"]) for s in stages] if i != stage_id]
                if payload.after_id not in [int(s["id"]) for s in stages]:
                    raise HTTPException(status_code=400, detail="after_id inválido")
                insert_at = target.index(payload.after_id) + 1
                target.insert(insert_at, stage_id)
            elif payload.posicao is not None:
                target = [i for i in [int(s["id"]) for s in stages] if i != stage_id]
                insert_at = max(0, min(int(payload.posicao), len(target)))
                target.insert(insert_at, stage_id)
            else:
                target = [int(s["id"]) for s in stages]
            for idx, sid in enumerate(target):
                cur.execute(
                    "UPDATE crm_stages SET posicao = %s WHERE id = %s AND user_id = %s",
                    (idx, sid, user_id),
                )
            pos = target.index(stage_id)

        cur.execute(
            """
            UPDATE crm_stages SET nome = %s, cor = %s, posicao = %s
            WHERE id = %s AND user_id = %s
            RETURNING *
            """,
            (nome, cor, pos, stage_id, user_id),
        )
        updated = cur.fetchone()
        conn.commit()
    return _stage_public(updated)


def delete_stage(user_id: int, stage_id: int, move_to: Optional[int]) -> dict[str, str]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM crm_stages WHERE id = %s AND user_id = %s FOR UPDATE",
            (stage_id, user_id),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Coluna não encontrada")
        if row.get("is_system"):
            raise HTTPException(status_code=400, detail="Coluna de sistema não pode ser excluída")

        stages = _list_stages(cur, user_id, int(row["pipeline_id"]))
        entry_id = _entry_stage_id(stages)
        if entry_id is not None and int(stage_id) == int(entry_id):
            raise HTTPException(status_code=400, detail="A etapa de entrada não pode ser excluída")

        cur.execute(
            """
            SELECT COUNT(*)::int AS n FROM crm_stages
            WHERE user_id = %s AND pipeline_id = %s AND id <> %s
            """,
            (user_id, row["pipeline_id"], stage_id),
        )
        if int(cur.fetchone()["n"] or 0) < 1:
            raise HTTPException(status_code=400, detail="É necessário manter ao menos uma coluna")

        cur.execute(
            "SELECT COUNT(*)::int AS n FROM crm_leads WHERE user_id = %s AND stage_id = %s",
            (user_id, stage_id),
        )
        n_leads = int(cur.fetchone()["n"] or 0)
        if n_leads > 0:
            if not move_to:
                raise HTTPException(
                    status_code=400,
                    detail="Informe move_to para realocar os leads desta coluna",
                )
            if int(move_to) == int(stage_id):
                raise HTTPException(status_code=400, detail="move_to inválido")
            cur.execute(
                """
                SELECT id FROM crm_stages
                WHERE id = %s AND user_id = %s AND pipeline_id = %s
                """,
                (move_to, user_id, row["pipeline_id"]),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=400, detail="Coluna de destino inválida")
            cur.execute(
                """
                UPDATE crm_leads SET stage_id = %s, atualizado_em = NOW()
                WHERE user_id = %s AND stage_id = %s
                """,
                (move_to, user_id, stage_id),
            )

        cur.execute(
            "DELETE FROM crm_stages WHERE id = %s AND user_id = %s RETURNING id",
            (stage_id, user_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Coluna não encontrada")
        conn.commit()
    return {"ok": "deleted"}


def replace_stages(user_id: int, payload: StagesReplace) -> list[dict[str, Any]]:
    """Substitui o funil de forma atômica: Entrada → meio → Ganho → Perdido."""
    pipeline = ensure_pipeline(user_id)
    items = payload.stages
    if len(items) < 2:
        raise HTTPException(status_code=400, detail="Informe ao menos Entrada e fechamento")

    with get_conn() as conn, conn.cursor() as cur:
        existing = _list_stages(cur, user_id, pipeline["id"])
        won = [s for s in existing if s.get("is_won")]
        lost = [s for s in existing if s.get("is_lost")]
        if len(won) != 1 or len(lost) != 1:
            raise HTTPException(status_code=400, detail="Pipeline precisa de Ganho e Perdido")
        won_id = int(won[0]["id"])
        lost_id = int(lost[0]["id"])

        open_existing_ids = {
            int(s["id"]) for s in existing if not s.get("is_won") and not s.get("is_lost")
        }
        entry_id = _entry_stage_id(existing)
        if entry_id is None:
            raise HTTPException(status_code=400, detail="Pipeline sem etapa de entrada")

        # Separar payload: entrada, meio, won, lost (ordem forçada no final)
        first = items[0]
        if first.id is None or int(first.id) != int(entry_id):
            raise HTTPException(status_code=400, detail="A primeira etapa deve ser a Entrada atual")
        if int(first.id) not in open_existing_ids:
            raise HTTPException(status_code=400, detail="Entrada inválida")

        middle_items: list[StageBatchItem] = []
        won_item: Optional[StageBatchItem] = None
        lost_item: Optional[StageBatchItem] = None
        for item in items[1:]:
            if item.id is not None and int(item.id) == won_id:
                won_item = item
                continue
            if item.id is not None and int(item.id) == lost_id:
                lost_item = item
                continue
            if item.id is not None:
                sid = int(item.id)
                if sid not in open_existing_ids:
                    raise HTTPException(status_code=400, detail=f"Etapa inválida: {sid}")
                if sid == entry_id:
                    raise HTTPException(status_code=400, detail="Entrada duplicada no payload")
            middle_items.append(item)

        if won_item is None:
            won_item = StageBatchItem(id=won_id, nome=won[0]["nome"], cor=won[0].get("cor"))
        if lost_item is None:
            lost_item = StageBatchItem(id=lost_id, nome=lost[0]["nome"], cor=lost[0].get("cor"))

        keep_open_ids = {entry_id}
        for m in middle_items:
            if m.id is not None:
                keep_open_ids.add(int(m.id))
        to_delete = open_existing_ids - keep_open_ids

        for del_id in to_delete:
            cur.execute(
                """
                UPDATE crm_leads SET stage_id = %s, atualizado_em = NOW()
                WHERE user_id = %s AND stage_id = %s
                """,
                (entry_id, user_id, del_id),
            )
            cur.execute(
                "DELETE FROM crm_stages WHERE id = %s AND user_id = %s RETURNING id",
                (del_id, user_id),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=400, detail=f"Falha ao remover etapa {del_id}")

        ordered: list[tuple[int, str, Optional[str]]] = []
        # Entrada
        cur.execute(
            """
            UPDATE crm_stages SET nome = %s, cor = %s
            WHERE id = %s AND user_id = %s
            RETURNING id
            """,
            (first.nome.strip(), first.cor, entry_id, user_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=400, detail="Falha ao atualizar Entrada")
        ordered.append((entry_id, first.nome.strip(), first.cor))

        for m in middle_items:
            nome = m.nome.strip()
            if not nome:
                raise HTTPException(status_code=400, detail="Nome da etapa obrigatório")
            if m.id is None:
                cur.execute(
                    """
                    INSERT INTO crm_stages (pipeline_id, user_id, nome, posicao, cor)
                    VALUES (%s, %s, %s, %s, %s)
                    RETURNING id
                    """,
                    (pipeline["id"], user_id, nome, 0, m.cor),
                )
                new_id = int(cur.fetchone()["id"])
                ordered.append((new_id, nome, m.cor))
            else:
                sid = int(m.id)
                cur.execute(
                    """
                    UPDATE crm_stages SET nome = %s, cor = %s
                    WHERE id = %s AND user_id = %s AND is_won = FALSE AND is_lost = FALSE
                    RETURNING id
                    """,
                    (nome, m.cor, sid, user_id),
                )
                if not cur.fetchone():
                    raise HTTPException(status_code=400, detail=f"Falha ao atualizar etapa {sid}")
                ordered.append((sid, nome, m.cor))

        for sid, item, flag in (
            (won_id, won_item, "won"),
            (lost_id, lost_item, "lost"),
        ):
            nome = item.nome.strip()
            cur.execute(
                """
                UPDATE crm_stages SET nome = %s, cor = %s
                WHERE id = %s AND user_id = %s
                RETURNING id
                """,
                (nome, item.cor, sid, user_id),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=400, detail=f"Falha ao atualizar {flag}")
            ordered.append((sid, nome, item.cor))

        for idx, (sid, _nome, _cor) in enumerate(ordered):
            cur.execute(
                "UPDATE crm_stages SET posicao = %s WHERE id = %s AND user_id = %s",
                (idx, sid, user_id),
            )

        stages = _list_stages(cur, user_id, pipeline["id"])
        conn.commit()
    return [_stage_public(s) for s in stages]


def list_loss_reasons(user_id: int) -> list[dict[str, Any]]:
    ensure_pipeline(user_id)
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, nome, posicao, criado_em
            FROM crm_loss_reasons
            WHERE user_id = %s
            ORDER BY posicao, id
            """,
            (user_id,),
        )
        rows = cur.fetchall()
    return [
        {
            "id": int(r["id"]),
            "nome": r["nome"],
            "posicao": int(r["posicao"]),
            "criado_em": _jsonable(r.get("criado_em")),
        }
        for r in rows
    ]


def replace_loss_reasons(user_id: int, payload: LossReasonsReplace) -> list[dict[str, Any]]:
    ensure_pipeline(user_id)
    items = payload.items
    names = [i.nome.strip() for i in items]
    if any(not n for n in names):
        raise HTTPException(status_code=400, detail="Motivo não pode ser vazio")
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id FROM crm_loss_reasons WHERE user_id = %s",
            (user_id,),
        )
        existing_ids = {int(r["id"]) for r in cur.fetchall()}
        keep_ids: set[int] = set()
        for pos, item in enumerate(items):
            nome = item.nome.strip()
            if item.id is not None:
                sid = int(item.id)
                if sid not in existing_ids:
                    raise HTTPException(status_code=400, detail=f"Motivo inválido: {sid}")
                cur.execute(
                    """
                    UPDATE crm_loss_reasons SET nome = %s, posicao = %s
                    WHERE id = %s AND user_id = %s
                    """,
                    (nome, pos, sid, user_id),
                )
                keep_ids.add(sid)
            else:
                cur.execute(
                    """
                    INSERT INTO crm_loss_reasons (user_id, nome, posicao)
                    VALUES (%s, %s, %s)
                    RETURNING id
                    """,
                    (user_id, nome, pos),
                )
                keep_ids.add(int(cur.fetchone()["id"]))
        for del_id in existing_ids - keep_ids:
            cur.execute(
                "DELETE FROM crm_loss_reasons WHERE id = %s AND user_id = %s",
                (del_id, user_id),
            )
        conn.commit()
    return list_loss_reasons(user_id)


def export_csv(
    user_id: int,
    *,
    q: Optional[str] = None,
    stage_id: Optional[int] = None,
) -> str:
    ensure_pipeline(user_id)
    clauses = ["user_id = %s"]
    params: list[Any] = [user_id]
    if stage_id is not None:
        clauses.append("stage_id = %s")
        params.append(stage_id)
    if q and q.strip():
        term = f"%{q.strip()}%"
        clauses.append(
            "(razao_social ILIKE %s OR nome_fantasia ILIKE %s OR cnpj ILIKE %s OR uf ILIKE %s)"
        )
        params.extend([term, term, term, term])

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            f"""
            SELECT l.*, s.nome AS stage_nome
            FROM crm_leads l
            JOIN crm_stages s ON s.id = l.stage_id
            WHERE {' AND '.join(clauses)}
            ORDER BY s.posicao, l.posicao, l.id
            LIMIT %s
            """,
            [*params, CRM_MAX_LEADS],
        )
        rows = cur.fetchall()

    headers = [
        "CNPJ",
        "Razão social",
        "Nome fantasia",
        "Estágio",
        "UF",
        "Município",
        "Telefone",
        "Telefone 2",
        "E-mail",
        "CNAE",
        "Segmento",
        "Porte",
        "Capital social",
        "Sócio administrador",
        "Motivo da perda",
        "Notas",
        "Atualizado em",
    ]
    buf = StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    writer.writerow(headers)
    for r in rows:
        capital = r.get("capital_social")
        if capital is not None:
            try:
                capital = f"{float(capital):.2f}".replace(".", ",")
            except (TypeError, ValueError):
                capital = str(capital)
        writer.writerow(
            [
                f'="{r.get("cnpj") or ""}"',
                r.get("razao_social") or "",
                r.get("nome_fantasia") or "",
                r.get("stage_nome") or "",
                r.get("uf") or "",
                r.get("municipio_nome") or "",
                f'="{r.get("telefone") or ""}"' if r.get("telefone") else "",
                f'="{r.get("telefone_2") or ""}"' if r.get("telefone_2") else "",
                r.get("email") or "",
                f'="{r.get("cnae_fiscal_principal") or ""}"' if r.get("cnae_fiscal_principal") else "",
                r.get("cnae_descricao") or "",
                r.get("porte_descricao") or "",
                capital or "",
                r.get("socio_admin_nome") or "",
                r.get("motivo_perda") or "",
                r.get("notas") or "",
                _jsonable(r.get("atualizado_em")) or "",
            ]
        )
    return buf.getvalue()


ACTIVITY_TYPES = {"ligacao", "whatsapp", "email", "reuniao", "outro"}


class ActivityCreate(BaseModel):
    tipo: str = "ligacao"
    descricao: str = ""
    agendado_para: Optional[str] = None


def _activity_public(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "lead_id": row["lead_id"],
        "tipo": row["tipo"],
        "descricao": row.get("descricao") or "",
        "agendado_para": _jsonable(row.get("agendado_para")),
        "criado_em": _jsonable(row.get("criado_em")),
    }


def _log_activity(cur, user_id: int, lead_id: int, tipo: str, descricao: str) -> None:
    cur.execute(
        """
        INSERT INTO crm_activities (user_id, lead_id, tipo, descricao)
        VALUES (%s, %s, %s, %s)
        """,
        (user_id, lead_id, tipo, descricao[:1000]),
    )


def list_activities(user_id: int, lead_id: int) -> list[dict[str, Any]]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id FROM crm_leads WHERE id = %s AND user_id = %s",
            (lead_id, user_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Lead não encontrado")
        cur.execute(
            """
            SELECT id, lead_id, tipo, descricao, agendado_para, criado_em
            FROM crm_activities
            WHERE user_id = %s AND lead_id = %s
            ORDER BY criado_em DESC, id DESC
            LIMIT 100
            """,
            (user_id, lead_id),
        )
        return [_activity_public(r) for r in cur.fetchall()]


def create_activity(user_id: int, lead_id: int, payload: ActivityCreate) -> dict[str, Any]:
    tipo = (payload.tipo or "outro").strip().lower()
    if tipo not in ACTIVITY_TYPES:
        raise HTTPException(status_code=400, detail="Tipo de atividade inválido")
    desc = (payload.descricao or "").strip()[:1000]
    if not desc:
        raise HTTPException(status_code=400, detail="Descreva o que aconteceu na atividade")
    agendado = (payload.agendado_para or "").strip() or None

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id FROM crm_leads WHERE id = %s AND user_id = %s",
            (lead_id, user_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Lead não encontrado")
        cur.execute(
            """
            INSERT INTO crm_activities (user_id, lead_id, tipo, descricao, agendado_para)
            VALUES (%s, %s, %s, %s, %s::timestamptz)
            RETURNING id, lead_id, tipo, descricao, agendado_para, criado_em
            """,
            (user_id, lead_id, tipo, desc, agendado),
        )
        act = cur.fetchone()
        if agendado:
            cur.execute(
                """
                UPDATE crm_leads
                SET ultimo_contato_em = NOW(),
                    proximo_contato_em = %s::timestamptz,
                    atualizado_em = NOW()
                WHERE id = %s AND user_id = %s
                RETURNING *
                """,
                (agendado, lead_id, user_id),
            )
        else:
            cur.execute(
                """
                UPDATE crm_leads
                SET ultimo_contato_em = NOW(),
                    atualizado_em = NOW()
                WHERE id = %s AND user_id = %s
                RETURNING *
                """,
                (lead_id, user_id),
            )
        lead_row = cur.fetchone()
        conn.commit()
    return {"activity": _activity_public(act), "lead": _lead_full(lead_row)}


def delete_activity(user_id: int, lead_id: int, activity_id: int) -> dict[str, str]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            DELETE FROM crm_activities
            WHERE id = %s AND lead_id = %s AND user_id = %s
            RETURNING id
            """,
            (activity_id, lead_id, user_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Atividade não encontrada")
        conn.commit()
    return {"status": "ok"}

