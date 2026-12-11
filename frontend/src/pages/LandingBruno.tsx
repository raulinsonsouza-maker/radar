import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { trackEvent } from '../analytics'
import { Seo, SEO_DEFAULT, SEO_LANDING_JSON_LD } from '../components/Seo'
import { WhatsAppSupport } from '../components/WhatsAppSupport'
import '../landing-radar.css'

const CTA = 'Teste grátis · 24h'

function trackCta(location: string) {
  trackEvent('cta_click', { location })
}

export default function LandingBruno() {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      video.pause()
    }
  }, [])

  return (
    <div className="lp-radar">
      <Seo
        title="Radar Symbius — mais direção para sua prospecção B2B"
        description={
          SEO_DEFAULT.description ||
          'Encontre empresas com perfil para sua venda e dê mais direção à prospecção B2B com o Radar Symbius.'
        }
        path="/"
        jsonLd={SEO_LANDING_JSON_LD}
      />

      <header>
        <div className="wrap nav">
          <a className="logo" href="#inicio" aria-label="Radar Symbius, início">
            <img className="brand-icon" src="/favicon.svg" alt="" /> Symbius
            <span className="brand-product">Radar</span>
          </a>
          <nav className="nav-right" aria-label="Navegação principal">
            <Link className="nav-login" to="/login">
              Entrar
            </Link>
            <Link className="button small" to="/checkout" onClick={() => trackCta('nav')}>
              {CTA}
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero" id="inicio">
          <div className="wrap hero-grid">
            <div>
              <div className="eyebrow">Prospecção B2B</div>
              <h1>
                Encontre as empresas certas para <span>vender</span>.
              </h1>
              <p className="lead">
                Filtre 10,9 milhões de empresas ativas por segmento, cidade e porte, e
                monte sua lista de prospecção em minutos.
              </p>
              <div className="actions">
                <Link className="button" to="/checkout" onClick={() => trackCta('hero')}>
                  {CTA}
                </Link>
                <span className="action-note">24 horas grátis · sem cartão</span>
              </div>
            </div>
            <div className="visual">
              <div className="orb" aria-hidden="true" />
              <div
                className="hero-card"
                role="img"
                aria-label="Exemplo de busca no Radar: 19.100 empresas encontradas para suplementos, com 88% de cobertura de contato"
              >
                <div className="hero-card__top">
                  <span className="hero-card__dot" aria-hidden="true" />
                  <span>Exemplo de busca</span>
                </div>
                <div className="hero-card__search">
                  <span className="hero-card__q">suplementos</span>
                  <span className="hero-card__go">Buscar</span>
                </div>
                <div className="hero-card__chips">
                  <span>Empresas em operação</span>
                  <span>Com telefone</span>
                  <span>Com e-mail</span>
                </div>
                <div className="hero-card__kpis">
                  <div>
                    <small>Empresas encontradas</small>
                    <strong>19.100</strong>
                    <em>Estimativa da base ativa</em>
                  </div>
                  <div>
                    <small>Cobertura de contato</small>
                    <strong>88%</strong>
                    <i aria-hidden="true">
                      <b style={{ width: '88%' }} />
                    </i>
                  </div>
                </div>
                <div className="hero-card__bars">
                  <small>Concentração por estado</small>
                  <p>
                    <span>SP</span>
                    <i aria-hidden="true">
                      <b style={{ width: '100%' }} />
                    </i>
                  </p>
                  <p>
                    <span>MG</span>
                    <i aria-hidden="true">
                      <b style={{ width: '58%' }} />
                    </i>
                  </p>
                  <p>
                    <span>GO</span>
                    <i aria-hidden="true">
                      <b style={{ width: '41%' }} />
                    </i>
                  </p>
                  <p>
                    <span>RS</span>
                    <i aria-hidden="true">
                      <b style={{ width: '33%' }} />
                    </i>
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <div className="ticker">
          <div className="wrap ticker-inner">
            <span>
              <b>✳</b> Encontre empresas
            </span>
            <span>
              <b>✳</b> Defina seu público
            </span>
            <span>
              <b>✳</b> Comece conversas melhores
            </span>
          </div>
        </div>

        <section className="product-demo" id="veja-em-acao">
          <div className="wrap">
            <div className="demo-intro">
              <div>
                <div className="eyebrow">Veja o Radar em ação</div>
                <h2>Do mercado ao próximo contato, com mais clareza.</h2>
              </div>
              <p>
                Encontre empresas, refine sua busca e acompanhe oportunidades em
                uma visão feita para a rotina comercial.
              </p>
            </div>
            <div className="demo-frame">
              <div className="demo-bar">
                <span>RADAR SYMBIUS</span>
                <span>PROSPECÇÃO EM AÇÃO</span>
              </div>
              <video
                ref={videoRef}
                className="demo-video"
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                poster="/radar-poster.jpg"
                aria-label="Demonstração do Radar Symbius: busca de empresas, filtros de prospecção e organização de oportunidades."
              >
                <source src="/radar-em-acao.webm" type="video/webm" />
                <source src="/radar-em-acao.mp4" type="video/mp4" />
              </video>
            </div>
            <div className="demo-foot">
              <span>Encontre empresas</span>
              <span>Refine seu público</span>
              <span>Organize oportunidades</span>
              <Link className="button" to="/checkout" onClick={() => trackCta('demo')}>
                {CTA}
              </Link>
            </div>
          </div>
        </section>

        <section className="benefits" id="beneficios">
          <div className="wrap">
            <div className="section-head">
              <div>
                <div className="eyebrow">Prospecção com método</div>
                <h2>Seu time tem mais o que fazer do que procurar empresas.</h2>
              </div>
              <p>
                Quando a busca tem direção, sua equipe pode dedicar mais atenção
                ao que importa: conversar com empresas que fazem sentido para o
                negócio.
              </p>
            </div>
            <div className="cards">
              <article className="card">
                <div className="icon">⌕</div>
                <h3>Chegue às empresas certas</h3>
                <p>
                  Defina o perfil que procura e use filtros comerciais para
                  encontrar empresas alinhadas à sua estratégia.
                </p>
              </article>
              <article className="card">
                <div className="icon">◎</div>
                <h3>Ganhe foco na prospecção</h3>
                <p>
                  Veja onde estão as oportunidades e direcione o esforço
                  comercial para um mercado mais relevante.
                </p>
              </article>
              <article className="card">
                <div className="icon">✳</div>
                <h3>Comece conversas melhores</h3>
                <p>
                  Consulte informações públicas de CNPJ antes da abordagem e
                  entenda melhor com quem sua equipe vai falar.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="how" id="como-funciona">
          <div className="wrap">
            <div className="eyebrow">Como funciona</div>
            <h2>Da busca à abordagem em três passos.</h2>
            <div className="how-grid">
              <article>
                <span>01</span>
                <h3>Defina seu público</h3>
                <p>
                  Escolha critérios como segmento ou CNAE, estado, cidade e porte
                  para buscar empresas com o perfil que você procura.
                </p>
              </article>
              <article>
                <span>02</span>
                <h3>Explore as empresas</h3>
                <p>
                  Veja os resultados e consulte dados cadastrais, atividade,
                  localização e contatos disponíveis para conhecer cada empresa.
                </p>
              </article>
              <article>
                <span>03</span>
                <h3>Leve para a prospecção</h3>
                <p>
                  Salve as oportunidades no CRM interno e acompanhe cada empresa
                  ao longo do funil comercial.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="details">
          <div className="wrap details-grid">
            <div>
              <div className="eyebrow">O que você encontra</div>
              <h2>Mais informação para decidir quem abordar.</h2>
              <p>
                O Radar organiza dados públicos de CNPJ da Receita Federal em uma
                busca comercial. As informações e contatos disponíveis variam
                conforme o cadastro de cada empresa.
              </p>
            </div>
            <div className="data-card">
              <div className="data-top">
                <strong>Dados da empresa</strong>
                <span>CONFORME DISPONIBILIDADE</span>
              </div>
              <div className="data-list">
                <span>Razão social e CNPJ</span>
                <span>Atividade econômica / CNAE</span>
                <span>Localização e endereço</span>
                <span>Porte e capital social</span>
                <span>Telefone e e-mail disponíveis</span>
              </div>
              <p>
                Consulte informações e organize oportunidades no CRM interno para
                apoiar sua prospecção.
              </p>
            </div>
          </div>
        </section>

        <section className="audience" id="para-quem-e">
          <div className="wrap">
            <div className="eyebrow">Para quem é</div>
            <h2>Feito para quem precisa de mais conversas comerciais.</h2>
            <div className="audience-grid">
              <article>
                <h3>Donos de negócio</h3>
                <p>
                  Que precisam de novos clientes e querem saber para quais empresas
                  vale a pena ligar primeiro.
                </p>
              </article>
              <article>
                <h3>Representantes comerciais</h3>
                <p>
                  Que prospectam por região ou segmento e precisam de listas prontas
                  para abordar.
                </p>
              </article>
              <article>
                <h3>Equipes de vendas B2B</h3>
                <p>
                  Que organizam a prospecção e levam para o CRM apenas empresas com o
                  perfil certo.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="faq">
          <div className="wrap">
            <div className="eyebrow">Dúvidas frequentes</div>
            <h2>Entenda o que você recebe.</h2>
            <div className="faq-list">
              <details>
                <summary>De onde vêm os dados das empresas?</summary>
                <p>
                  O Radar organiza dados públicos de CNPJ da Receita Federal, com
                  foco em estabelecimentos ativos.
                </p>
              </details>
              <details>
                <summary>Quais filtros posso usar?</summary>
                <p>
                  É possível pesquisar por CNAE ou segmento, estado, cidade,
                  porte, capital social e disponibilidade de telefone ou e-mail,
                  entre outros critérios.
                </p>
              </details>
              <details>
                <summary>Consigo ver telefone e e-mail?</summary>
                <p>
                  Você pode consultar os contatos disponíveis no cadastro. A
                  presença e a atualização de telefone e e-mail variam de uma
                  empresa para outra.
                </p>
              </details>
              <details>
                <summary>Como organizo as empresas encontradas?</summary>
                <p>
                  Você pode salvar oportunidades no CRM interno e acompanhá-las
                  no funil comercial.
                </p>
              </details>
              <details>
                <summary>Quanto tempo dura o teste grátis?</summary>
                <p>
                  Você tem 24 horas de teste gratuito ao criar a conta — sem
                  cartão agora. Depois, pode seguir no plano mensal (R$&nbsp;47)
                  ou semestral (R$&nbsp;197).
                </p>
              </details>
              <details>
                <summary>Preciso colocar cartão para testar?</summary>
                <p>
                  Não. Você cria a conta e usa o Radar por 24 horas sem cartão.
                  O pagamento só acontece se você quiser continuar depois do teste.
                </p>
              </details>
              <details>
                <summary>O que acontece depois das 24 horas?</summary>
                <p>
                  Sem plano escolhido, o acesso fica pausado. Sua conta e seus dados
                  continuam salvos, e você volta a usar assim que escolher o mensal ou
                  o semestral.
                </p>
              </details>
              <details>
                <summary>O que estou contratando?</summary>
                <p>
                  Você contrata acesso à plataforma Radar Symbius para pesquisar
                  empresas, consultar informações e apoiar sua prospecção.
                  Confira planos, preços e condições atualizados no checkout.
                </p>
              </details>
            </div>
          </div>
        </section>

        <section className="closing">
          <div className="wrap closing-inner">
            <div>
              <div className="eyebrow">Sua próxima oportunidade está no radar</div>
              <h2>Sua próxima venda começa pela empresa certa.</h2>
              <p>
                Comece com 24 horas grátis. Encontre seu público e dê ao seu time
                um caminho mais claro para prospectar.
              </p>
            </div>
            <div className="closing-cta">
              <Link className="button" to="/checkout" onClick={() => trackCta('closing')}>
                {CTA}
              </Link>
              <span className="action-note">Sem cartão para começar.</span>
            </div>
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap foot">
          <a className="logo" href="#inicio">
            <img className="brand-icon" src="/favicon.svg" alt="" /> Symbius
            <span className="brand-product">Radar</span>
          </a>
          <span>Menos tempo procurando. Mais foco em vender.</span>
          <span>
            <Link to="/termos">Termos</Link>
            {' · '}
            <Link to="/privacidade">Privacidade</Link>
            {' · '}
            <a href="mailto:contato@radar.symbius.com.br">Contato</a>
            {' · '}© Symbius
          </span>
        </div>
      </footer>
      <WhatsAppSupport context="lp" />
    </div>
  )
}
