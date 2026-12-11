"""Estimador público de mercado (/estime-seu-mercado).

Retorna apenas contagens agregadas de empresas ativas (situacao_cadastral = '02')
por nicho, UF e porte, com cache curto e rate limit por IP.
"""

from __future__ import annotations

import time
from collections import deque
from typing import Any, Optional

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.auth import get_conn

VALID_UFS = {
    "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA",
    "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN",
    "RO", "RR", "RS", "SC", "SE", "SP", "TO",
}
VALID_PORTES = {"01", "03", "05"}

_RATE_WINDOW_SEC = 3600
_RATE_MAX_REQ = 30
_ip_hits: dict[str, deque[float]] = {}

_CACHE_TTL_SEC = 600
_estimate_cache: dict[tuple[str, str, str], tuple[float, dict[str, Any]]] = {}


SETORES_CNAE: dict[str, tuple[str, ...]] = {
    "agronegocio": ("01", "02", "03"),
    "mineracao": ("05", "06", "07", "08", "09"),
    "alimentos-bebidas": ("10", "11", "12"),
    "textil-calcados": ("13", "14", "15"),
    "madeira-papel-graficas": ("16", "17", "18"),
    "quimica-farmaceutica": ("19", "20", "21"),
    "borracha-plastico-vidro": ("22", "23"),
    "metalurgia": ("24", "25"),
    "eletronicos-eletricos": ("26", "27"),
    "maquinas-equipamentos": ("28",),
    "veiculos-pecas": ("29", "30"),
    "moveis-outras-industrias": ("31", "32"),
    "manutencao-industrial": ("33",),
    "energia-gas": ("35",),
    "agua-saneamento": ("36", "37", "38", "39"),
    "construcao-civil": ("41", "42", "43"),
    "concessionarias-oficinas": ("45",),
    "atacadistas-distribuidores": ("46",),
    "varejo-lojas": ("47",),
    "transporte": ("49", "50", "51"),
    "logistica-entregas": ("52", "53"),
    "hoteis-hospedagem": ("55",),
    "restaurantes-bares": ("56",),
    "editoras-audiovisual": ("58", "59", "60"),
    "telecom-internet": ("61",),
    "software-ti": ("62", "63"),
    "bancos-seguros": ("64", "65", "66"),
    "imobiliarias": ("68",),
    "contabilidade-advocacia": ("69",),
    "consultoria-gestao": ("70",),
    "engenharia-arquitetura": ("71",),
    "marketing-publicidade": ("73",),
    "design-servicos-tecnicos": ("74",),
    "clinicas-veterinarias": ("75",),
    "locacao-equipamentos": ("77",),
    "recrutamento-rh": ("78",),
    "viagem-turismo": ("79",),
    "seguranca-limpeza-facilities": ("80", "81"),
    "servicos-administrativos": ("82",),
    "escolas-educacao": ("85",),
    "clinicas-hospitais": ("86",),
    "assistencia-social": ("87", "88"),
    "cultura-eventos-esporte": ("90", "91", "92", "93"),
    "associacoes-sindicatos-igrejas": ("94",),
    "reparos-servicos-pessoais": ("95", "96"),
}


class MarketEstimateRequest(BaseModel):
    setor: Optional[str] = Field(default=None, max_length=64)
    nicho: Optional[str] = Field(default=None, max_length=120)
    uf: Optional[str] = Field(default=None, max_length=4)
    ufs: Optional[list[str]] = None
    porte: Optional[str] = Field(default=None, max_length=4)


def check_rate_limit(client_ip: str) -> None:
    now = time.monotonic()
    q = _ip_hits.setdefault(client_ip or "unknown", deque())
    cutoff = now - _RATE_WINDOW_SEC
    while q and q[0] < cutoff:
        q.popleft()
    if len(q) >= _RATE_MAX_REQ:
        raise HTTPException(
            status_code=429,
            detail="Muitas estimativas em pouco tempo. Aguarde alguns minutos.",
        )
    q.append(now)


def list_public_nichos() -> list[dict[str, Any]]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT slug, nome_amigavel, parent_slug, ordem
            FROM nichos
            ORDER BY ordem, nome_amigavel
            """
        )
        rows = cur.fetchall()
    by_parent: dict[str | None, list[dict[str, Any]]] = {}
    for r in rows:
        by_parent.setdefault(r["parent_slug"], []).append(r)

    out: list[dict[str, Any]] = []
    for parent in by_parent.get(None, []):
        filhos = [
            {"slug": f["slug"], "nome": f["nome_amigavel"]}
            for f in by_parent.get(parent["slug"], [])
        ]
        out.append(
            {
                "slug": parent["slug"],
                "nome": parent["nome_amigavel"],
                "filhos": filhos,
            }
        )
    return out


def _nicho_clause(cur: Any, nicho_slug: str) -> tuple[str, list[Any]]:
    cur.execute(
        """
        SELECT tipo, valor FROM nicho_cnaes
        WHERE nicho_slug = %s
           OR nicho_slug IN (SELECT slug FROM nichos WHERE parent_slug = %s)
        """,
        (nicho_slug, nicho_slug),
    )
    rows = cur.fetchall()
    if not rows:
        return "FALSE", []
    prefixes = sorted({r["valor"] for r in rows if r["tipo"] == "prefixo"})
    codes = sorted({r["valor"] for r in rows if r["tipo"] == "codigo"})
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


def estimate_market(
    *,
    setor: Optional[str] = None,
    nicho: Optional[str] = None,
    uf: Optional[str] = None,
    ufs: Optional[list[str]] = None,
    porte: Optional[str] = None,
) -> dict[str, Any]:
    setor_clean = (setor or "").strip().lower()
    nicho_clean = (nicho or "").strip()
    raw_ufs: list[str] = []
    if ufs:
        raw_ufs.extend(ufs)
    elif uf:
        raw_ufs.append(uf)
    ufs_clean = sorted({u.strip().upper() for u in raw_ufs if u and u.strip()})
    porte_clean = (porte or "").strip()

    if setor_clean and setor_clean not in SETORES_CNAE:
        raise HTTPException(status_code=400, detail="Setor inválido")
    for u in ufs_clean:
        if u not in VALID_UFS:
            raise HTTPException(status_code=400, detail=f"UF inválida: {u}")
    if porte_clean and porte_clean not in VALID_PORTES:
        raise HTTPException(status_code=400, detail="Porte inválido")

    ufs_key = ",".join(ufs_clean)
    cache_key = (f"{setor_clean}|{nicho_clean}", ufs_key, porte_clean)
    now = time.monotonic()
    cached = _estimate_cache.get(cache_key)
    if cached and cached[0] > now:
        return cached[1]

    with get_conn() as conn, conn.cursor() as cur:
        # Caminho rapido (<5ms): usa a materialized view pre-agregada quando nao ha nicho legado
        if not nicho_clean:
            try:
                mv_clauses: list[str] = ["TRUE"]
                mv_params: list[Any] = []
                if setor_clean:
                    prefixes = list(SETORES_CNAE[setor_clean])
                    placeholders = ", ".join(["%s"] * len(prefixes))
                    mv_clauses.append(f"cnae2 IN ({placeholders})")
                    mv_params.extend(prefixes)
                if len(ufs_clean) == 1:
                    mv_clauses.append("uf = %s")
                    mv_params.append(ufs_clean[0])
                elif len(ufs_clean) > 1:
                    placeholders = ", ".join(["%s"] * len(ufs_clean))
                    mv_clauses.append(f"uf IN ({placeholders})")
                    mv_params.extend(ufs_clean)
                if porte_clean:
                    mv_clauses.append("porte = %s")
                    mv_params.append(porte_clean)

                cur.execute(
                    f"""
                    SELECT
                        COALESCE(SUM(total_ativas), 0)::bigint AS total_ativas,
                        COALESCE(SUM(com_telefone), 0)::bigint AS com_telefone,
                        COALESCE(SUM(com_email), 0)::bigint AS com_email,
                        COALESCE(SUM(abertas_12m), 0)::bigint AS abertas_12m
                    FROM mv_market_estimate
                    WHERE {" AND ".join(mv_clauses)}
                    """,
                    mv_params,
                )
                row = cur.fetchone() or {}
                result = {
                    "total_ativas": int(row.get("total_ativas") or 0),
                    "com_telefone": int(row.get("com_telefone") or 0),
                    "com_email": int(row.get("com_email") or 0),
                    "abertas_12m": int(row.get("abertas_12m") or 0),
                    "nicho": None,
                    "uf": ufs_clean[0] if len(ufs_clean) == 1 else None,
                    "ufs": ufs_clean,
                    "porte": porte_clean or None,
                }
                _estimate_cache[cache_key] = (now + _CACHE_TTL_SEC, result)
                return result
            except Exception:
                conn.rollback()

        clauses = ["e.situacao_cadastral = '02'"]
        params: list[Any] = []
        join_emp = ""

        if setor_clean:
            prefixes = SETORES_CNAE[setor_clean]
            parts = ["e.cnae_fiscal_principal LIKE %s" for _ in prefixes]
            clauses.append("(" + " OR ".join(parts) + ")")
            params.extend(f"{p}%" for p in prefixes)
        elif nicho_clean:
            n_sql, n_params = _nicho_clause(cur, nicho_clean)
            clauses.append(n_sql)
            params.extend(n_params)
        if len(ufs_clean) == 1:
            clauses.append("e.uf = %s")
            params.append(ufs_clean[0])
        elif len(ufs_clean) > 1:
            placeholders = ", ".join(["%s"] * len(ufs_clean))
            clauses.append(f"e.uf IN ({placeholders})")
            params.extend(ufs_clean)
        if porte_clean:
            join_emp = "INNER JOIN empresas emp ON emp.cnpj_basico = e.cnpj_basico"
            clauses.append("emp.porte = %s")
            params.append(porte_clean)

        where = " AND ".join(clauses)
        cur.execute(
            f"""
            SELECT
                COUNT(*)::bigint AS total_ativas,
                COUNT(*) FILTER (
                    WHERE NULLIF(TRIM(COALESCE(e.telefone_1, '')), '') IS NOT NULL
                )::bigint AS com_telefone,
                COUNT(*) FILTER (
                    WHERE NULLIF(TRIM(COALESCE(e.correio_eletronico, '')), '') IS NOT NULL
                )::bigint AS com_email,
                COUNT(*) FILTER (
                    WHERE e.data_inicio_atividade >= (CURRENT_DATE - INTERVAL '12 months')
                )::bigint AS abertas_12m
            FROM estabelecimentos e
            {join_emp}
            WHERE {where}
            """,
            params,
        )
        row = cur.fetchone() or {}

    result = {
        "total_ativas": int(row.get("total_ativas") or 0),
        "com_telefone": int(row.get("com_telefone") or 0),
        "com_email": int(row.get("com_email") or 0),
        "abertas_12m": int(row.get("abertas_12m") or 0),
        "nicho": nicho_clean or None,
        "uf": ufs_clean[0] if len(ufs_clean) == 1 else None,
        "ufs": ufs_clean,
        "porte": porte_clean or None,
    }
    _estimate_cache[cache_key] = (now + _CACHE_TTL_SEC, result)
    return result
