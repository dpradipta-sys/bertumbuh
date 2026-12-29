import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Bell,
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  HeartHandshake,
  Home,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  QrCode,
  Settings,
  User,
  Users,
  BarChart3,
  NotebookPen,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS } from '../lib/format';

interface NavItem {
  to: string;
  label: string;
  icon: React.FC<{ size?: number }>;
  end?: boolean;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, church, unreadNotifications, activePortal, logout } = useAuth();
  const navigate = useNavigate();

  const parentNav: NavItem[] = [
    { to: '/parent', label: 'Beranda', icon: Home, end: true },
    { to: '/parent/children', label: 'Anak Saya', icon: Users },
    { to: '/parent/home-devotion', label: 'Bertumbuh di Rumah', icon: HeartHandshake },
    { to: '/messages', label: 'Pesan', icon: MessageCircle },
    { to: '/account', label: 'Akun', icon: User },
  ];

  const teacherNav: NavItem[] = [
    { to: '/teacher', label: 'Hari Ini', icon: CalendarDays, end: true },
    { to: '/teacher/classes', label: 'Kelas', icon: Users },
    { to: '/teacher/journals', label: 'Jurnal', icon: NotebookPen },
    { to: '/messages', label: 'Pesan', icon: MessageCircle },
    { to: '/account', label: 'Akun', icon: User },
  ];

  const adminNav: NavItem[] = [
    { to: '/admin', label: 'Ringkasan', icon: LayoutDashboard, end: true },
    { to: '/admin/children', label: 'Anak & Keluarga', icon: Users },
    { to: '/admin/classes', label: 'Kelas & Jadwal', icon: CalendarDays },
    { to: '/admin/materials', label: 'Materi', icon: BookOpen },
    { to: '/admin/reports', label: 'Laporan', icon: BarChart3 },
    { to: '/admin/settings', label: 'Pengaturan', icon: Settings },
  ];

  const checkinNav: NavItem[] = [
    { to: '/checkin', label: 'Check-in', icon: QrCode, end: true },
    { to: '/account', label: 'Akun', icon: User },
  ];

  const navItems =
    activePortal === 'ADMIN'
      ? adminNav
      : activePortal === 'TEACHER'
        ? teacherNav
        : activePortal === 'CHECKIN_STAFF'
          ? checkinNav
          : parentNav;

  const primaryRole = user?.roleNames[0] ? ROLE_LABELS[user.roleNames[0]] : 'Pengguna';

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="desktop-sidebar">
        <div className="brand-mark">
          <div className="brand-icon">{church.logo_monogram || 'B'}</div>
          <div>
            <div className="brand-title">{church.app_name}</div>
            <div className="brand-subtitle">{church.church_name}</div>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Navigasi utama">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}

          {activePortal === 'ADMIN' && (
            <>
              <div className="divider" />
              <NavLink to="/checkin" className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                <ClipboardCheck size={18} />
                <span>Meja Check-in</span>
              </NavLink>
              <NavLink to="/messages" className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                <MessageCircle size={18} />
                <span>Pesan Keluarga</span>
              </NavLink>
              <NavLink to="/teacher/journals" className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                <NotebookPen size={18} />
                <span>Jurnal Kelas</span>
              </NavLink>
              <NavLink to="/account" className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                <User size={18} />
                <span>Akun & Notifikasi</span>
              </NavLink>
            </>
          )}

          {activePortal === 'TEACHER' && (
            <NavLink to="/checkin" className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
              <ClipboardCheck size={18} />
              <span>Absensi / QR</span>
            </NavLink>
          )}
        </nav>

        <div className="sidebar-footer">
          <div style={{ padding: '0 6px' }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--color-text)' }}>{user?.fullName}</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{primaryRole}</div>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ flex: 1 }}
              onClick={() => navigate('/notifications')}
            >
              <Bell size={15} />
              Notifikasi{unreadNotifications > 0 ? ` (${unreadNotifications})` : ''}
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Keluar"
              aria-label="Keluar"
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Topbar */}
      <header className="mobile-topbar">
        <div className="brand-mark">
          <div className="brand-icon">{church.logo_monogram || 'B'}</div>
          <div>
            <div className="brand-title">{church.app_name}</div>
            <div className="brand-subtitle">{church.church_name}</div>
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button
            type="button"
            className="icon-btn"
            aria-label="Notifikasi"
            onClick={() => navigate('/notifications')}
          >
            <Bell size={18} />
            {unreadNotifications > 0 && <span className="badge-dot">{unreadNotifications}</span>}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="main-area">{children}</main>

      {/* Mobile Bottom Nav */}
      <nav className="bottom-nav" aria-label="Navigasi bawah">
        {navItems.slice(0, 6).map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `bottom-nav-item ${isActive ? 'active' : ''}`}
            >
              <Icon size={20} />
              <span>{item.label === 'Bertumbuh di Rumah' ? 'Di Rumah' : item.label === 'Anak & Keluarga' ? 'Keluarga' : item.label === 'Kelas & Jadwal' ? 'Jadwal' : item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
