import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { getMetaClickIds } from '../analytics'
import {
  clearSession,
  fetchMe,
  getStoredUser,
  getToken,
  googleAuthRequest,
  loginRequest,
  logoutRequest,
  setSession,
  verifyMfaRequest,
  type AuthUser,
  type GoogleAuthPayload,
  type GoogleAuthResult,
} from '../api'

type AuthContextValue = {
  user: AuthUser | null
  loading: boolean
  login: (email: string, password: string) => Promise<AuthUser | { mfa_required: true; mfa_token: string }>
  loginWithGoogle: (payload: GoogleAuthPayload) => Promise<GoogleAuthResult>
  verifyMfa: (mfaToken: string, code: string) => Promise<AuthUser>
  logout: () => Promise<void>
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser())
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    const token = getToken()
    if (!token) {
      setUser(null)
      setLoading(false)
      return
    }
    try {
      const me = await fetchMe()
      setUser(me)
      setSession(token, me)
    } catch {
      clearSession()
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const login = useCallback(async (email: string, password: string) => {
    const data = await loginRequest(email, password)
    if ('mfa_required' in data && data.mfa_required) {
      return { mfa_required: true as const, mfa_token: data.mfa_token }
    }
    setSession(data.access_token, data.user)
    try { sessionStorage.removeItem('radar.trialBannerDismissed') } catch {}
    setUser(data.user)
    return data.user
  }, [])

  const loginWithGoogle = useCallback(async (payload: GoogleAuthPayload) => {
    const data = await googleAuthRequest({
      ...getMetaClickIds(),
      meta_source_url: window.location.href,
      ...payload,
    })
    if ('access_token' in data && data.access_token) {
      setSession(data.access_token, data.user)
      try { sessionStorage.removeItem('radar.trialBannerDismissed') } catch {}
      setUser(data.user)
    }
    return data
  }, [])

  const verifyMfa = useCallback(async (mfaToken: string, code: string) => {
    const data = await verifyMfaRequest(mfaToken, code)
    setSession(data.access_token, data.user)
    try { sessionStorage.removeItem('radar.trialBannerDismissed') } catch {}
    setUser(data.user)
    return data.user
  }, [])

  const logout = useCallback(async () => {
    await logoutRequest()
    clearSession()
    try { sessionStorage.removeItem('radar.trialBannerDismissed') } catch {}
    setUser(null)
  }, [])

  const value = useMemo(
    () => ({ user, loading, login, loginWithGoogle, verifyMfa, logout, refresh }),
    [user, loading, login, loginWithGoogle, verifyMfa, logout, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth fora de AuthProvider')
  return ctx
}
