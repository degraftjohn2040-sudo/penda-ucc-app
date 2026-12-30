import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, getToken, setToken } from './api';

export interface User {
  id: number; role: 'student' | 'manager' | 'admin' | 'verification_officer' | 'chief_admin';
  full_name: string; phone: string; email: string | null; status: string;
  is_chief?: number; two_factor_enabled?: number; permissions: string[];
  student_status?: string; student_index?: string | null;
}

interface AuthState {
  user: User | null; loading: boolean; config: any;
  refresh: () => Promise<void>; logout: () => Promise<void>;
  loginWith: (token: string, user: User) => void;
}
const Ctx = createContext<AuthState>(null as any);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<any>(null);

  const refresh = useCallback(async () => {
    try {
      const me = await api('/api/auth/me');
      setUser(me.user);
    } catch { setUser(null); setToken(null); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    (async () => {
      try { setConfig(await api('/api/config', { auth: false })); } catch {}
      if (getToken()) await refresh(); else setLoading(false);
    })();
  }, [refresh]);

  const loginWith = (token: string, u: User) => { setToken(token); setUser(u); };
  const logout = async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    setToken(null); setUser(null);
  };

  return <Ctx.Provider value={{ user, loading, config, refresh, logout, loginWith }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
