"""Cria/atualiza a materialized view mv_market_estimate para consultas instantaneas (<5ms)."""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.auth import get_conn  # noqa: E402

DDL = """
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_market_estimate AS
SELECT
    LEFT(COALESCE(e.cnae_fiscal_principal, ''), 2) AS cnae2,
    e.uf AS uf,
    COALESCE(emp.porte, '') AS porte,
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
LEFT JOIN empresas emp ON emp.cnpj_basico = e.cnpj_basico
WHERE e.situacao_cadastral = '02'
GROUP BY 1, 2, 3;

CREATE UNIQUE INDEX IF NOT EXISTS ux_mv_market_estimate_key
    ON mv_market_estimate (cnae2, uf, porte);

CREATE INDEX IF NOT EXISTS ix_mv_market_estimate_uf_porte
    ON mv_market_estimate (uf, porte);
"""


def main() -> None:
    refresh = "--refresh" in sys.argv
    with get_conn() as conn:
        conn.autocommit = True
        with conn.cursor() as cur:
            if refresh:
                print("Refreshing mv_market_estimate concurrently...")
                cur.execute("REFRESH MATERIALIZED VIEW CONCURRENTLY mv_market_estimate;")
            else:
                print("Creating mv_market_estimate (if not exists)...")
                cur.execute(DDL)
            cur.execute("SELECT COUNT(*)::int AS n FROM mv_market_estimate;")
            n = (cur.fetchone() or {}).get("n", 0)
            print(f"mv_market_estimate ready: {n} rows.")


if __name__ == "__main__":
    main()
