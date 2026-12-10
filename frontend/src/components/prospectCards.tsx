import type { Prospecto, Socio } from '../api'
import {
  formatCep,
  formatCnpj,
  formatDate,
  formatIdade,
  formatMoney,
  formatPhone,
  formatPorte,
  googlePersonResearchUrl,
  googleResearchUrl,
  isNaturezaTitular,
  nomeDecisor,
  whatsappUrl,
} from '../api'

export type CardsLayout = 'a' | 'b'

const LAYOUT_KEY = 'symbius-cards-layout'

export function loadCardsLayout(): CardsLayout {
  try {
    const q = new URLSearchParams(window.location.search).get('cards')
    if (q === 'a' || q === 'b') return q
    const saved = localStorage.getItem(LAYOUT_KEY)
    if (saved === 'a' || saved === 'b') return saved
  } catch {
    /* ignore */
  }
  return 'b'
}

export function saveCardsLayout(layout: CardsLayout) {
  try {
    localStorage.setItem(LAYOUT_KEY, layout)
  } catch {
    /* ignore */
  }
}

function IconLupa({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path
        d="M16.2 16.2 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}

function PersonResearchLink({
  nome,
  municipio,
  uf,
  empresa,
  label = 'Pesquisar pessoa no Google',
}: {
  nome?: string | null
  municipio?: string | null
  uf?: string | null
  empresa?: string | null
  label?: string
}) {
  const href = nome ? googlePersonResearchUrl(nome, { municipio, uf, empresa }) : null
  if (!href) return null
  return (
    <a
      className="research-btn research-btn--inline"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
    >
      <IconLupa size={13} />
    </a>
  )
}

function CardHeader({ item }: { item: Prospecto }) {
  return (
    <div className="result-top">
      <div className="result-title">
        <h3>{item.razao_social || 'Sem razão social'}</h3>
        {item.nome_fantasia && <p className="fantasia">{item.nome_fantasia}</p>}
        <p className="cnpj mono">{formatCnpj(item.cnpj)}</p>
      </div>
      <div className="result-top-actions">
        <a
          className="research-btn"
          href={googleResearchUrl(item)}
          target="_blank"
          rel="noopener noreferrer"
          title="Pesquisar empresa no Google"
          aria-label="Pesquisar empresa no Google"
        >
          <IconLupa />
        </a>
        <div className="tags">
          {item.tipo_estabelecimento && (
            <span className="tag soft">{item.tipo_estabelecimento}</span>
          )}
          {item.opcao_simples === 'S' && <span className="tag">Simples</span>}
        </div>
      </div>
    </div>
  )
}

function ContactBlock({ item }: { item: Prospecto }) {
  return (
    <>
      {(() => {
        const label = formatPhone(item.telefone) || 'Sem telefone'
        const wpp = whatsappUrl(item.telefone)
        if (wpp) {
          return (
            <a
              className="phone-wpp"
              href={wpp}
              target="_blank"
              rel="noopener noreferrer"
              title="Abrir no WhatsApp"
            >
              {label}
            </a>
          )
        }
        return <strong>{label}</strong>
      })()}
      {item.telefone_2 &&
        (() => {
          const label2 = formatPhone(item.telefone_2)
          const wpp2 = whatsappUrl(item.telefone_2)
          if (wpp2) {
            return (
              <a
                className="phone-wpp secondary-phone"
                href={wpp2}
                target="_blank"
                rel="noopener noreferrer"
                title="2º telefone"
              >
                {label2}
              </a>
            )
          }
          return <span>2º: {label2}</span>
        })()}
      {item.email ? (
        <a className="email" href={`mailto:${item.email}`}>
          {item.email.toLowerCase()}
        </a>
      ) : (
        <span>Sem e-mail</span>
      )}
    </>
  )
}

function SociosBlock({
  item,
  open,
  loading,
  error,
  socios,
  onToggle,
}: {
  item: Prospecto
  open: boolean
  loading: boolean
  error?: string
  socios?: Socio[]
  onToggle: () => void
}) {
  return (
    <div className="socios-block">
      <button type="button" className="socios-toggle" aria-expanded={open} onClick={onToggle}>
        {open
          ? isNaturezaTitular(item.natureza_juridica) && (item.qtd_socios ?? 0) === 0
            ? 'Ocultar titular'
            : 'Ocultar sócios'
          : isNaturezaTitular(item.natureza_juridica) && (item.qtd_socios ?? 0) === 0
            ? 'Ver titular'
            : 'Ver sócios'}
      </button>

      {open && (
        <div className="socios-panel">
          {loading && <p className="socios-status">Carregando…</p>}
          {error && <p className="socios-status error">{error}</p>}
          {!loading &&
            !error &&
            socios &&
            socios.length === 0 &&
            isNaturezaTitular(item.natureza_juridica) &&
            item.razao_social && (
              <ul className="socios-list">
                <li className="socio-item admin">
                  <div className="socio-main">
                    <strong className="name-with-research">
                      <span>{item.razao_social}</span>
                      <PersonResearchLink
                        nome={item.razao_social}
                        municipio={item.municipio_nome}
                        uf={item.uf}
                        empresa={item.nome_fantasia || item.razao_social}
                        label="Pesquisar titular no Google"
                      />
                      <span className="admin-badge">Titular</span>
                    </strong>
                    <span className="socio-meta">
                      {item.natureza_descricao || 'Empresário individual'}
                    </span>
                  </div>
                </li>
              </ul>
            )}
          {!loading &&
            !error &&
            socios &&
            socios.length === 0 &&
            !(isNaturezaTitular(item.natureza_juridica) && item.razao_social) && (
              <p className="socios-status">Nenhum sócio encontrado.</p>
            )}
          {!loading && socios && socios.length > 0 && (
            <ul className="socios-list">
              {socios.map((socio, idx) => (
                <li
                  key={`${item.cnpj}-${socio.cnpj_cpf_socio || ''}-${idx}`}
                  className={`socio-item${socio.eh_admin ? ' admin' : ''}`}
                >
                  <div className="socio-main">
                    <strong className="name-with-research">
                      <span>{socio.nome_socio || 'Sem nome'}</span>
                      <PersonResearchLink
                        nome={socio.nome_socio}
                        municipio={item.municipio_nome}
                        uf={item.uf}
                        empresa={item.nome_fantasia || item.razao_social}
                        label={
                          socio.eh_admin
                            ? 'Pesquisar decisor no Google'
                            : 'Pesquisar sócio no Google'
                        }
                      />
                      {socio.eh_admin && <span className="admin-badge">Decisor</span>}
                    </strong>
                    <span className="socio-meta">
                      {[
                        socio.tipo_socio,
                        socio.qualificacao_descricao,
                        socio.cnpj_cpf_socio,
                        socio.faixa_etaria_descricao,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  <div className="socio-side">
                    <span>Entrada: {formatDate(socio.data_entrada_sociedade)}</span>
                    {socio.pais_nome && <span>{socio.pais_nome}</span>}
                    {socio.nome_representante && (
                      <span>
                        Rep.: {socio.nome_representante}
                        {socio.qualificacao_representante_descricao
                          ? ` (${socio.qualificacao_representante_descricao})`
                          : ''}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

type CardProps = {
  item: Prospecto
  sociosOpen: boolean
  sociosLoading: boolean
  sociosError?: string
  socios?: Socio[]
  onToggleSocios: () => void
  crmLeadId?: number | null
  crmSaving?: boolean
  onSaveCrm?: () => void
}

function CrmSaveButton({
  leadId,
  saving,
  onSave,
}: {
  leadId?: number | null
  saving?: boolean
  onSave?: () => void
}) {
  if (!onSave) return null
  if (leadId) {
    return (
      <a
        className="app-button app-button--ghost crm-save-btn is-saved"
        href={`/app/crm?lead=${leadId}`}
        onClick={(e) => e.stopPropagation()}
      >
        Já no CRM
      </a>
    )
  }
  return (
    <button
      type="button"
      className="app-button app-button--amber crm-save-btn"
      disabled={saving}
      onClick={(e) => {
        e.stopPropagation()
        onSave()
      }}
    >
      {saving ? 'Adicionando…' : 'Adicionar no CRM'}
    </button>
  )
}

export function ProspectResultCardA({
  item,
  sociosOpen,
  sociosLoading,
  sociosError,
  socios,
  onToggleSocios,
  crmLeadId,
  crmSaving,
  onSaveCrm,
}: CardProps) {
  return (
    <article className="result-card">
      <CardHeader item={item} />
      <div className="crm-save-row">
        <CrmSaveButton leadId={crmLeadId} saving={crmSaving} onSave={onSaveCrm} />
      </div>
      <div className="result-grid">
        <div className="field">
          <span className="field-label">Atividade</span>
          <strong>{item.cnae_descricao || 'Sem descrição'}</strong>
          <span className="mono">{item.cnae_fiscal_principal || '—'}</span>
          {item.cnae_fiscal_secundaria && (
            <span className="muted-extra">
              Secundários: {item.cnae_fiscal_secundaria.split(',').slice(0, 3).join(', ')}
              {item.cnae_fiscal_secundaria.split(',').length > 3 ? '…' : ''}
            </span>
          )}
        </div>
        <div className="field">
          <span className="field-label">Local</span>
          <strong>
            {item.municipio_nome || '—'}
            {item.uf ? ` · ${item.uf}` : ''}
          </strong>
          <span>
            {[item.logradouro, item.numero].filter(Boolean).join(', ') || 'Endereço não informado'}
            {item.bairro ? ` · ${item.bairro}` : ''}
            {item.cep ? ` · ${formatCep(item.cep)}` : ''}
          </span>
        </div>
        <div className="field">
          <span className="field-label">Porte / capital</span>
          <strong>{formatPorte(item.porte, item.porte_descricao)}</strong>
          <span>{formatMoney(item.capital_social)}</span>
          {(item.qtd_filiais ?? 0) > 0 && (
            <span>
              {item.qtd_filiais} filial{item.qtd_filiais === 1 ? '' : 'is'}
            </span>
          )}
        </div>
        <div className="field">
          <span className="field-label">Contato</span>
          <ContactBlock item={item} />
        </div>
        <div className="field">
          <span className="field-label">Natureza / idade</span>
          <strong>{item.natureza_descricao || '—'}</strong>
          <span>
            Início: {formatDate(item.data_inicio_atividade)}
            {item.idade_anos != null ? ` · ${formatIdade(item.idade_anos)}` : ''}
          </span>
        </div>
        <div className="field">
          <span className="field-label">Decisor</span>
          {(() => {
            const decisor = nomeDecisor(item)
            return (
              <>
                <strong className="name-with-research">
                  <span>{decisor.nome || 'Não identificado'}</span>
                  <PersonResearchLink
                    nome={decisor.nome}
                    municipio={item.municipio_nome}
                    uf={item.uf}
                    empresa={item.nome_fantasia || item.razao_social}
                    label="Pesquisar decisor no Google"
                  />
                </strong>
                <span>
                  {decisor.tipo === 'titular'
                    ? 'Titular da empresa'
                    : item.qtd_socios != null
                      ? `${item.qtd_socios} sócio${item.qtd_socios === 1 ? '' : 's'} no quadro`
                      : 'Quadro societário'}
                </span>
              </>
            )
          })()}
        </div>
      </div>
      <SociosBlock
        item={item}
        open={sociosOpen}
        loading={sociosLoading}
        error={sociosError}
        socios={socios}
        onToggle={onToggleSocios}
      />
    </article>
  )
}

export function ProspectResultCardB({
  item,
  sociosOpen,
  sociosLoading,
  sociosError,
  socios,
  onToggleSocios,
  crmLeadId,
  crmSaving,
  onSaveCrm,
}: CardProps) {
  const decisor = nomeDecisor(item)
  const researchHref = googleResearchUrl(item)
  const titulo = item.razao_social || item.nome_fantasia || '—'
  const fantasia =
    item.nome_fantasia && item.nome_fantasia !== item.razao_social ? item.nome_fantasia : null
  const cnaeSec = item.cnae_fiscal_secundaria
    ? item.cnae_fiscal_secundaria
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : []

  return (
    <article className="lead-card-clean">
      <header className="lead-card-clean__head">
        <div className="lead-card-clean__id">
          <div className="lead-card-clean__title-row">
            <h3>{titulo}</h3>
            {item.tipo_estabelecimento && (
              <span className="lead-pill">{item.tipo_estabelecimento}</span>
            )}
            {item.opcao_simples === 'S' && <span className="lead-pill">Simples</span>}
            {(item.qtd_filiais ?? 0) > 0 && (
              <span className="lead-pill">{item.qtd_filiais} filiais</span>
            )}
          </div>
          <div className="lead-card-clean__sub">
            <span className="mono">{formatCnpj(item.cnpj)}</span>
            {fantasia && (
              <>
                <span>·</span>
                <span>{fantasia}</span>
              </>
            )}
          </div>
        </div>

        <div className="lead-card-clean__actions">
          {researchHref && (
            <a
              className="lead-btn lead-btn--ghost"
              href={researchHref}
              target="_blank"
              rel="noopener noreferrer"
              title="Pesquisar empresa no Google"
            >
              <IconLupa size={14} />
              <span>Pesquisar</span>
            </a>
          )}
          <CrmSaveButton leadId={crmLeadId} saving={crmSaving} onSave={onSaveCrm} />
        </div>
      </header>

      <dl className="lead-card-clean__facts">
        <div>
          <dt>Abertura</dt>
          <dd>
            {formatDate(item.data_inicio_atividade)}
            {item.idade_anos != null ? ` (${formatIdade(item.idade_anos)})` : ''}
          </dd>
        </div>
        <div>
          <dt>Capital social</dt>
          <dd>{formatMoney(item.capital_social)}</dd>
        </div>
        <div>
          <dt>Porte</dt>
          <dd>{formatPorte(item.porte, item.porte_descricao)}</dd>
        </div>
        <div>
          <dt>Sócios</dt>
          <dd>{item.qtd_socios != null ? String(item.qtd_socios) : '—'}</dd>
        </div>
      </dl>

      <div className="lead-card-clean__grid">
        <div className="lead-card-clean__box">
          <span className="lead-card-clean__label">Contato</span>
          <div className="lead-card-clean__contact">
            <ContactBlock item={item} />
          </div>
        </div>

        <div className="lead-card-clean__box">
          <span className="lead-card-clean__label">Decisor</span>
          <strong className="name-with-research">
            <span>{decisor.nome || 'Não identificado'}</span>
            <PersonResearchLink
              nome={decisor.nome}
              municipio={item.municipio_nome}
              uf={item.uf}
              empresa={item.nome_fantasia || item.razao_social}
              label="Pesquisar decisor no Google"
            />
          </strong>
          <small>
            {decisor.tipo === 'titular'
              ? 'Titular da empresa'
              : item.natureza_descricao || 'Quadro societário'}
          </small>
        </div>

        <div className="lead-card-clean__box">
          <span className="lead-card-clean__label">Localização</span>
          <strong>
            {item.municipio_nome || '—'}
            {item.uf ? ` · ${item.uf}` : ''}
          </strong>
          <small>
            {[item.logradouro, item.numero].filter(Boolean).join(', ') || 'Endereço não informado'}
            {item.bairro ? ` · ${item.bairro}` : ''}
            {item.cep ? ` · ${formatCep(item.cep)}` : ''}
          </small>
        </div>

        <div className="lead-card-clean__box">
          <span className="lead-card-clean__label">Atividade principal</span>
          <strong>{item.cnae_descricao || 'Sem descrição'}</strong>
          <small className="mono">
            CNAE {item.cnae_fiscal_principal || '—'}
            {cnaeSec.length > 0
              ? ` · Secundários: ${cnaeSec.slice(0, 3).join(', ')}${cnaeSec.length > 3 ? '…' : ''}`
              : ''}
          </small>
        </div>
      </div>

      <SociosBlock
        item={item}
        open={sociosOpen}
        loading={sociosLoading}
        error={sociosError}
        socios={socios}
        onToggle={onToggleSocios}
      />
    </article>
  )
}

export function CardsLayoutToggle({
  layout,
  onChange,
}: {
  layout: CardsLayout
  onChange: (next: CardsLayout) => void
}) {
  return (
    <div className="cards-layout-toggle" role="group" aria-label="Layout dos cards">
      <span className="cards-layout-label">Layout</span>
      <button
        type="button"
        className={`cards-layout-btn${layout === 'a' ? ' is-active' : ''}`}
        aria-pressed={layout === 'a'}
        onClick={() => onChange('a')}
      >
        A
      </button>
      <button
        type="button"
        className={`cards-layout-btn${layout === 'b' ? ' is-active' : ''}`}
        aria-pressed={layout === 'b'}
        onClick={() => onChange('b')}
      >
        B
      </button>
    </div>
  )
}
