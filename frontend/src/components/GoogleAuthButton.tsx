import { useEffect, useRef, useState } from 'react'
import { fetchGoogleConfig } from '../api'

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string
            callback: (res: { credential?: string }) => void
            ux_mode?: 'popup' | 'redirect'
          }) => void
          renderButton: (
            parent: HTMLElement,
            options: {
              type?: 'standard' | 'icon'
              theme?: 'outline' | 'filled_blue' | 'filled_black'
              size?: 'large' | 'medium' | 'small'
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
              shape?: 'rectangular' | 'pill' | 'circle' | 'square'
              width?: number
              locale?: string
            },
          ) => void
        }
      }
    }
  }
}

let gsiScriptPromise: Promise<void> | null = null

function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if (window.google?.accounts?.id) return Promise.resolve()
  if (!gsiScriptPromise) {
    gsiScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://accounts.google.com/gsi/client"]',
      )
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true })
        existing.addEventListener('error', () => reject(new Error('Falha ao carregar Google')), {
          once: true,
        })
        return
      }
      const script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.defer = true
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('Falha ao carregar Google'))
      document.head.appendChild(script)
    })
  }
  return gsiScriptPromise
}

export function GoogleAuthButton({
  onCredential,
  text = 'continue_with',
  theme = 'outline',
  disabled = false,
}: {
  onCredential: (credential: string) => void
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
  theme?: 'outline' | 'filled_blue' | 'filled_black'
  disabled?: boolean
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const callbackRef = useRef(onCredential)
  callbackRef.current = onCredential
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    void fetchGoogleConfig().then(async (cfg) => {
      if (cancelled || !cfg.enabled || !cfg.client_id) return
      try {
        await loadGsiScript()
        if (cancelled || !window.google?.accounts?.id || !containerRef.current) return
        setReady(true)
        const measured = Math.floor(
          containerRef.current.offsetWidth ||
            containerRef.current.parentElement?.clientWidth ||
            400,
        )
        const width = Math.min(400, Math.max(240, measured))
        window.google.accounts.id.initialize({
          client_id: cfg.client_id,
          ux_mode: 'popup',
          callback: (res) => {
            if (res.credential) callbackRef.current(res.credential)
          },
        })
        containerRef.current.innerHTML = ''
        window.google.accounts.id.renderButton(containerRef.current, {
          type: 'standard',
          theme,
          size: 'large',
          text,
          shape: 'rectangular',
          width,
          locale: 'pt-BR',
        })
      } catch {
        /* silencia se bloqueado por adblock */
      }
    })
    return () => {
      cancelled = true
    }
  }, [text, theme])

  return (
    <div
      className={`google-auth-slot ${ready ? 'is-ready' : ''}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        width: '100%',
        minHeight: ready ? 44 : 0,
        height: ready ? 'auto' : 0,
        overflow: 'hidden',
        colorScheme: 'light',
        opacity: disabled ? 0.6 : 1,
        pointerEvents: disabled ? 'none' : 'auto',
      }}
    >
      <div ref={containerRef} style={{ width: '100%', display: 'flex', justifyContent: 'center' }} />
    </div>
  )
}
