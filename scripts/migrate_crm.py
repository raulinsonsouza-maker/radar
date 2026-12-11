"""Aplica schema do CRM interno (pipelines / stages / leads).

Uso:
  python scripts/migrate_crm.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://prospeccao:prospeccao@localhost:5433/prospeccao",
)

DDL = """
CREATE TABLE IF NOT EXISTS crm_pipelines (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
    nome            TEXT NOT NULL DEFAULT 'Pipeline',
    criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS crm_stages (
    id              BIGSERIAL PRIMARY KEY,
    pipeline_id     BIGINT NOT NULL REFERENCES crm_pipelines(id) ON DELETE CASCADE,
    user_id         BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    nome            TEXT NOT NULL,
    posicao         INTEGER NOT NULL DEFAULT 0,
    cor             TEXT,
    is_won          BOOLEAN NOT NULL DEFAULT FALSE,
    is_lost         BOOLEAN NOT NULL DEFAULT FALSE,
    is_system       BOOLEAN NOT NULL DEFAULT FALSE,
    criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_crm_stages_pipeline_pos
    ON crm_stages (pipeline_id, posicao);
CREATE INDEX IF NOT EXISTS ix_crm_stages_user
    ON crm_stages (user_id);

CREATE TABLE IF NOT EXISTS crm_leads (
    id                  BIGSERIAL PRIMARY KEY,
    user_id             BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    pipeline_id         BIGINT NOT NULL REFERENCES crm_pipelines(id) ON DELETE CASCADE,
    stage_id            BIGINT NOT NULL REFERENCES crm_stages(id) ON DELETE RESTRICT,
    posicao             INTEGER NOT NULL DEFAULT 0,
    cnpj                CHAR(14) NOT NULL,
    cnpj_basico         CHAR(8) NOT NULL,
    razao_social        TEXT,
    nome_fantasia       TEXT,
    tipo_estabelecimento TEXT,
    situacao_descricao  TEXT,
    porte_descricao     TEXT,
    capital_social      NUMERIC,
    natureza_descricao  TEXT,
    cnae_fiscal_principal TEXT,
    cnae_descricao      TEXT,
    uf                  TEXT,
    municipio_nome      TEXT,
    bairro              TEXT,
    logradouro          TEXT,
    numero              TEXT,
    cep                 TEXT,
    telefone            TEXT,
    telefone_2          TEXT,
    email               TEXT,
    opcao_simples       TEXT,
    data_inicio_atividade DATE,
    idade_anos          INTEGER,
    socio_admin_nome    TEXT,
    qtd_socios          INTEGER NOT NULL DEFAULT 0,
    qtd_filiais         INTEGER NOT NULL DEFAULT 0,
    notas               TEXT,
    criado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, cnpj)
);

CREATE INDEX IF NOT EXISTS ix_crm_leads_user_stage_pos
    ON crm_leads (user_id, stage_id, posicao);
CREATE INDEX IF NOT EXISTS ix_crm_leads_user_updated
    ON crm_leads (user_id, atualizado_em DESC);
CREATE INDEX IF NOT EXISTS ix_crm_leads_cnpj
    ON crm_leads (user_id, cnpj);
"""

ALTERS = """
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS valor_negociado NUMERIC;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'radar';
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS motivo_perda TEXT;
ALTER TABLE crm_leads ALTER COLUMN cnpj DROP NOT NULL;
ALTER TABLE crm_leads ALTER COLUMN cnpj_basico DROP NOT NULL;
UPDATE crm_leads SET origem = 'radar' WHERE origem IS NULL OR origem = '';

CREATE TABLE IF NOT EXISTS crm_loss_reasons (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    nome            TEXT NOT NULL,
    posicao         INTEGER NOT NULL DEFAULT 0,
    criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_crm_loss_reasons_user_pos
    ON crm_loss_reasons (user_id, posicao);

ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS ultimo_contato_em TIMESTAMPTZ;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS proximo_contato_em TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS crm_activities (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    lead_id         BIGINT NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
    tipo            TEXT NOT NULL,
    descricao       TEXT NOT NULL DEFAULT '',
    agendado_para   TIMESTAMPTZ,
    criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_crm_activities_lead_created
    ON crm_activities (lead_id, criado_em DESC);
"""


def main() -> int:
    print(f"Conectando em {DATABASE_URL.split('@')[-1]} …")
    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute(DDL)
        conn.execute(ALTERS)
        # Troca UNIQUE rígido por índice parcial (permite vários manuais sem CNPJ)
        conn.execute(
            """
            DO $$
            BEGIN
              IF EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'crm_leads_user_id_cnpj_key'
              ) THEN
                ALTER TABLE crm_leads DROP CONSTRAINT crm_leads_user_id_cnpj_key;
              END IF;
            END $$;
            """
        )
        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_leads_user_cnpj
            ON crm_leads (user_id, cnpj)
            WHERE cnpj IS NOT NULL
            """
        )
        conn.commit()
    print("Schema CRM OK.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
