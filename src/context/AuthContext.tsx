import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { hexToSoft } from '../lib/format';

export type RoleName = 'ADMIN' | 'COORDINATOR' | 'TEACHER' | 'PARENT' | 'CHECKIN_STAFF';

export interface ChurchBranding {
  id?: string;
  app_name: string;
  church_name: string;
  logo_monogram: string;
  primary_color: string;
  accent_color: string;
  timezone: string;
  service_hours: string;
  response_estimate: string;
  urgent_contact_name: string;
  urgent_contact_phone: string;
  absence_followup_threshold?: number;
  retention_days?: number;
  data_policy_summary?: string;
}

export interface SessionUser {
  id: string;
  churchId: string;
  fullName: string;
  email: string;
  phone: string;
  roleNames: RoleName[];
  assignedLocationIds: string[];
  assignedClassIds: string[];
}

interface ToastItem {
  id: number;
  message: string;
  kind: 'info' | 'success' | 'error' | 'warning';
}

interface AuthContextValue {
  user: SessionUser | null;
  church: ChurchBranding;
  unreadNotifications: number;
  loading: boolean;
  isOnline: boolean;
  activePortal: 'PARENT' | 'TEACHER' | 'ADMIN' | 'CHECKIN_STAFF';
  setActivePortal: (p: 'PARENT' | 'TEACHER' | 'ADMIN' | 'CHECKIN_STAFF') => void;
  refreshSession: () => Promise<void>;
  refreshBranding: () => Promise<void>;
  logout: () => Promise<void>;
  notify: (message: string, kind?: ToastItem['kind']) => void;
}

const DEFAULT_CHURCH: ChurchBranding = {
  app_name: 'Bertumbuh',
  church_name: 'Sekolah Minggu',
  logo_monogram: 'B',
  primary_color: '#235D52',
  accent_color: '#C86D3B',
  timezone: 'Asia/Jakarta',
  service_hours: 'Selasa–Jumat, 09.00–17.00 WIB',
  response_estimate: '1–2 hari kerja',
  urgent_contact_name: 'Sekretariat Gereja',
  urgent_contact_phone: '-',
};

const AuthContext = createContext<AuthContextValue | null>(null);

function applyBrandingTheme(church: ChurchBranding) {
  const root = document.documentElement;
  if (church.primary_color) {
    root.style.setProperty('--color-primary', church.primary_color);
    root.style.setProperty('--color-primary-soft', hexToSoft(church.primary_color, 0.12));
  }
  if (church.accent_color) {
    root.style.setProperty('--color-accent', church.accent_color);
    root.style.setProperty('--color-accent-soft', hexToSoft(church.accent_color, 0.14));
  }
  document.title = `${church.app_name || 'Bertumbuh'} — ${church.church_name || 'Sekolah Minggu'}`;
}

function defaultPortalFor(roles: RoleName[]): 'PARENT' | 'TEACHER' | 'ADMIN' | 'CHECKIN_STAFF' {
  if (roles.includes('ADMIN') || roles.includes('COORDINATOR')) return 'ADMIN';
  if (roles.includes('TEACHER')) return 'TEACHER';
  if (roles.includes('CHECKIN_STAFF')) return 'CHECKIN_STAFF';
  return 'PARENT';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [church, setChurch] = useState<ChurchBranding>(DEFAULT_CHURCH);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [activePortal, setActivePortal] = useState<'PARENT' | 'TEACHER' | 'ADMIN' | 'CHECKIN_STAFF'>('PARENT');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, kind: ToastItem['kind'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const refreshBranding = useCallback(async () => {
    try {
      const data = await api<{ branding: ChurchBranding | null }>('/api/public/branding');
      if (data.branding) {
        setChurch(data.branding);
        applyBrandingTheme(data.branding);
      }
    } catch {
      // Keep current branding gracefully
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const data = await api<{ user: SessionUser; church: ChurchBranding; unreadNotifications: number }>('/api/auth/me');
      setUser(data.user);
      if (data.church) {
        setChurch(data.church);
        applyBrandingTheme(data.church);
      }
      setUnreadNotifications(data.unreadNotifications || 0);
      setActivePortal(defaultPortalFor(data.user.roleNames));
    } catch {
      setUser(null);
      await refreshBranding();
    } finally {
      setLoading(false);
    }
  }, [refreshBranding]);

  useEffect(() => {
    refreshSession();
    const onOnline = () => {
      setIsOnline(true);
      notify('Koneksi kembali tersambung.', 'success');
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshSession, notify]);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on logout
    }
    setUser(null);
    setUnreadNotifications(0);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        church,
        unreadNotifications,
        loading,
        isOnline,
        activePortal,
        setActivePortal,
        refreshSession,
        refreshBranding,
        logout,
        notify,
      }}
    >
      {!isOnline && (
        <div className="offline-banner" role="alert">
          Koneksi internet terputus. Perubahan belum akan tersimpan sebelum server mengonfirmasi.
        </div>
      )}
      {children}
      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <span>{t.message}</span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontWeight: 700 }}
              aria-label="Tutup pemberitahuan"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth harus dipakai di dalam AuthProvider');
  return ctx;
}
