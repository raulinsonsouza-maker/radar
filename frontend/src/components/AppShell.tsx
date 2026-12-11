import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { Seo } from './Seo'
import { ThemeToggle } from './ThemeToggle'
import { WhatsAppSupport } from './WhatsAppSupport'
import '../bruno.css'
import '../pages/admin-billing.css'

export function AppShell() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [trialDismissed, setTrialDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('radar.trialBannerDismissed') === '1'
    } catch {
      return false
    }
  })
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  const menuRef = useRef<HTMLDivElement>(null)
  const daysLeft = user?.subscription?.days_left
  const expiresAtIso = user?.subscription?.expires_at
  const subStatus = user?.subscription?.status
  const isTrialing = subStatus === 'trialing'
  const msLeft = expiresAtIso ? new Date(expiresAtIso).getTime() - nowMs : null
  const isShortTrial = isTrialing && msLeft != null && msLeft > 0 && msLeft < 48 * 3600 * 1000

  useEffect(() => {
    if (!isShortTrial) return
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [isShortTrial])

  const trialBannerText = (() => {
    if (isShortTrial && msLeft != null) {
      const totalMin = Math.max(1, Math.floor(msLeft / 60_000))
      const h = Math.floor(totalMin / 60)
      const m = totalMin % 60
      if (h <= 0) return `Última hora do seu teste grátis (${m}min restantes).`
      return `Seu teste de 24h termina em ${h}h ${String(m).padStart(2, '0')}min.`
    }
    if (isTrialing) return `Restam ${daysLeft} dia(s) de teste.`
    return `Seu acesso expira em ${daysLeft} dia(s).`
  })()
  const showExpiryBanner =
    !trialDismissed &&
    user != null &&
    user.role !== 'admin' &&
    typeof daysLeft === 'number' &&
    !user.subscription?.expired &&
    (isTrialing || daysLeft <= 4)

  function dismissTrialBanner() {
    setTrialDismissed(true)
    try {
      sessionStorage.setItem('radar.trialBannerDismissed', '1')
    } catch {}
  }

  const initials = (user?.nome || 'U')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'U'

  useEffect(() => {
    if (!menuOpen) return
    const onDoc = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  function handleLogout() {
    setMenuOpen(false)
    void logout().then(() => navigate('/login', { replace: true }))
  }

  return (
    <div className="app-shell ui-bruno">
      <Seo
        title="Radar Symbius — área logada"
        description="Área autenticada do Radar Symbius."
        path="/app"
        noindex
      />
      <header className="bruno-topbar">
        <div className="bruno-topbar__left">
          <Link to="/app" className="bruno-brand" aria-label="Radar Symbius">
            <svg className="bruno-brand__mark" viewBox="0 0 40 40" aria-hidden="true">
              <path d="M20 5.5a14.5 14.5 0 1 1-10.25 4.25" />
              <path d="M20 11a9 9 0 1 1-6.36 2.64" />
              <path d="M20 16.25A3.75 3.75 0 1 1 16.25 20" />
              <path d="M20 20 7 7" />
            </svg>
            <span className="bruno-brand__name">Symbius</span>
          </Link>
          <span className="bruno-topbar__context">Encontre empresas para prospectar no Radar</span>
        </div>

        <div className="bruno-topbar__actions">
          <ThemeToggle />
          <div className={`bruno-account ${menuOpen ? 'is-open' : ''}`} ref={menuRef}>
            <button
              type="button"
              className="bruno-profile"
              aria-label="Menu da conta"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <span>{initials}</span>
              <div>
                <b>{(user?.nome || 'Usuário').trim().split(/\s+/)[0]}</b>
              </div>
              <svg className="bruno-profile__caret" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            </button>
            {menuOpen && (
              <div className="bruno-account-menu" role="menu">
                <div className="bruno-account-menu__meta">
                  <strong>{user?.nome || 'Usuário'}</strong>
                  <span>{user?.email}</span>
                </div>
                <button
                  type="button"
                  className="bruno-account-menu__item"
                  role="menuitem"
                  onClick={handleLogout}
                >
                  Sair da conta
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <aside className="bruno-rail" aria-label="Navegação">
        <nav>
          <NavLink
            to="/app"
            end
            className={({ isActive }) => (isActive ? 'bruno-rail__active' : undefined)}
            title="Radar"
            aria-label="Radar"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="8" />
              <circle cx="12" cy="12" r="3" />
              <path d="M12 4V2M12 22v-2M4 12H2M22 12h-2" />
            </svg>
            <span className="bruno-rail__label">Radar</span>
          </NavLink>
          <NavLink
            to="/app/crm"
            className={({ isActive }) => (isActive ? 'bruno-rail__active' : undefined)}
            title="CRM"
            aria-label="CRM"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="3.5" width="18" height="17" rx="2" />
              <path d="M9 3.5v17M15 3.5v17" />
              <path d="M5.2 7.2h2.6M5.2 10.2h2.6" />
              <path d="M11.2 7.2h2.6M11.2 10.2h2.6M11.2 13.2h2.6" />
              <path d="M17.2 7.2h2.6" />
            </svg>
            <span className="bruno-rail__label">CRM</span>
          </NavLink>
          {user?.role === 'admin' && (
            <NavLink
              to="/admin"
              className={({ isActive }) => (isActive ? 'bruno-rail__active' : undefined)}
              title="Admin"
              aria-label="Admin"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.09A1.7 1.7 0 0 0 9 19.36a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.63 15a1.7 1.7 0 0 0-1.56-1.03H3v-4h.09A1.7 1.7 0 0 0 4.64 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.63h.01A1.7 1.7 0 0 0 10.03 3H14v.09A1.7 1.7 0 0 0 15 4.64a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.37 9v.01A1.7 1.7 0 0 0 21 10.03V14h-.09A1.7 1.7 0 0 0 19.4 15Z" />
              </svg>
              <span className="bruno-rail__label">Admin</span>
            </NavLink>
          )}
        </nav>
      </aside>

      <div className="bruno-outlet">
        {showExpiryBanner && (
          <div className="banner bruno-trial-banner" role="status">
            <span className="bruno-trial-banner__text">
              {trialBannerText}
            </span>
            <div className="bruno-trial-banner__actions">
              <Link to="/checkout?renew=1">
                {isTrialing ? 'Assinar agora' : 'Renovar agora'}
              </Link>
              <button
                type="button"
                className="bruno-trial-banner__close"
                onClick={dismissTrialBanner}
                aria-label="Fechar aviso"
                title="Fechar aviso"
              >
                ×
              </button>
            </div>
          </div>
        )}
        {user?.role === 'admin' && locationAdminNav()}
        <Outlet />
      </div>
      <WhatsAppSupport context="app" />
    </div>
  )
}

function locationAdminNav() {
  return (
    <nav className="admin-nav" aria-label="Admin">
      <NavLink to="/admin" end>
        Dashboard
      </NavLink>
      <NavLink to="/admin/usuarios">Usuários</NavLink>
      <NavLink to="/admin/pagamentos">Pagamentos</NavLink>
      <NavLink to="/admin/configuracoes">Configurações</NavLink>
    </nav>
  )
}
