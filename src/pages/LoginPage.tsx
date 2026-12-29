import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Heart, ShieldCheck, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';

const DEMO_ACCOUNTS = [
  { label: 'Admin Gereja', email: 'admin@bertumbuh.id', desc: 'Pengaturan, verifikasi, laporan' },
  { label: 'Koordinator', email: 'koordinator@bertumbuh.id', desc: 'Kelas Pusat & tinjau materi' },
  { label: 'Guru (Kak Sarah)', email: 'guru.sarah@bertumbuh.id', desc: 'Kelas Cahaya Pagi A' },
  { label: 'Petugas Check-in', email: 'checkin@bertumbuh.id', desc: 'Absensi & keselamatan minimum' },
  { label: 'Orang Tua (Ibu Maria)', email: 'ortu.maria@bertumbuh.id', desc: 'Hana & Noah' },
  { label: 'Wali Menunggu', email: 'wali.pending@bertumbuh.id', desc: 'Uji belum terverifikasi' },
];

export function LoginPage() {
  const { church, refreshSession, notify } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await api<{ user: { roleNames: string[] } }>('/api/auth/login', {
          method: 'POST',
          json: { email, password },
        });
        await refreshSession();
        notify('Selamat datang kembali!', 'success');
        const roles = res.user.roleNames;
        if (roles.includes('ADMIN') || roles.includes('COORDINATOR')) navigate('/admin');
        else if (roles.includes('TEACHER')) navigate('/teacher');
        else if (roles.includes('CHECKIN_STAFF')) navigate('/checkin');
        else navigate('/parent');
      } else {
        await api('/api/auth/register', {
          method: 'POST',
          json: { fullName, email, phone, familyName: familyName || undefined, password },
        });
        await refreshSession();
        notify('Akun keluarga berhasil dibuat.', 'success');
        navigate('/parent');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-layout">
      <div className="auth-visual">
        <div className="brand-mark">
          <div className="brand-icon">{church.logo_monogram || 'B'}</div>
          <div>
            <div className="brand-title">{church.app_name}</div>
            <div className="brand-subtitle">{church.church_name}</div>
          </div>
        </div>

        <div className="stack" style={{ margin: '24px 0' }}>
          <img
            src="/images/welcome-family.jpg"
            alt="Ilustrasi keluarga Indonesia berjalan menuju gerbang taman yang hangat"
          />
          <div>
            <h1 className="font-serif" style={{ fontSize: 32, fontWeight: 600, marginBottom: 10 }}>
              Mendampingi anak bertumbuh bersama keluarga dan gereja.
            </h1>
            <p style={{ color: 'var(--color-text-secondary)', fontSize: 15.5, maxWidth: 520 }}>
              Satu ruang yang hangat, sederhana, dan aman untuk pendaftaran, check-in hari Minggu, catatan perkembangan naratif, serta renungan singkat di rumah.
            </p>
          </div>
          <div className="grid-3" style={{ gap: 10 }}>
            <div className="card" style={{ padding: 14 }}>
              <ShieldCheck size={18} color="var(--color-primary)" />
              <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 6 }}>Data Aman & Privat</div>
              <div className="card-meta">Akses dibatasi sesuai peran dan verifikasi wali.</div>
            </div>
            <div className="card" style={{ padding: 14 }}>
              <Heart size={18} color="var(--color-accent)" />
              <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 6 }}>Tanpa Nilai Iman</div>
              <div className="card-meta">Portofolio naratif hangat, bukan angka atau ranking.</div>
            </div>
            <div className="card" style={{ padding: 14 }}>
              <Users size={18} color="var(--color-primary)" />
              <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 6 }}>Mitra Orang Tua</div>
              <div className="card-meta">Terhubung langsung antara guru dan rumah.</div>
            </div>
          </div>
        </div>

        <div className="card-meta">
          Zona waktu pelayanan: {church.timezone || 'Asia/Jakarta'} · Data demo bersifat sintetis.
        </div>
      </div>

      <div className="auth-form-pane">
        <div className="auth-card stack">
          <div className="brand-mark" style={{ marginBottom: 4 }}>
            <div className="brand-icon">{church.logo_monogram || 'B'}</div>
            <div>
              <div className="brand-title">{church.app_name}</div>
              <div className="brand-subtitle">{church.church_name}</div>
            </div>
          </div>

          <div className="card" style={{ padding: 24 }}>
            <div className="tabs" style={{ marginBottom: 18 }}>
              <button
                type="button"
                className={`tab ${mode === 'login' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
              >
                Masuk
              </button>
              <button
                type="button"
                className={`tab ${mode === 'register' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
              >
                Daftar Orang Tua
              </button>
            </div>

            {error && (
              <div className="notice-box danger" role="alert" style={{ marginBottom: 14 }}>
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="stack-sm">
              {mode === 'register' && (
                <>
                  <div className="form-group">
                    <label className="form-label" htmlFor="reg-name">Nama Lengkap Orang Tua / Wali</label>
                    <input
                      id="reg-name"
                      className="input"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Contoh: Ibu Dina Kartika"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="reg-family">Nama Keluarga (Opsional)</label>
                    <input
                      id="reg-family"
                      className="input"
                      value={familyName}
                      onChange={(e) => setFamilyName(e.target.value)}
                      placeholder="Contoh: Keluarga Kartika"
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="reg-phone">Nomor WhatsApp / Telepon</label>
                    <input
                      id="reg-phone"
                      className="input"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0812-xxxx-xxxx"
                      required
                    />
                  </div>
                </>
              )}

              <div className="form-group">
                <label className="form-label" htmlFor="auth-email">Email</label>
                <input
                  id="auth-email"
                  type="email"
                  className="input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@email.com"
                  autoComplete="email"
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="auth-password">Kata Sandi</label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="auth-password"
                    type={showPw ? 'text' : 'password'}
                    className="input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Minimal 8 karakter' : 'Masukkan kata sandi'}
                    style={{ paddingRight: 46 }}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label="Tampilkan atau sembunyikan kata sandi"
                    style={{
                      position: 'absolute',
                      right: 8,
                      top: 4,
                      width: 36,
                      height: 36,
                      border: 'none',
                      background: 'none',
                      color: 'var(--color-text-muted)',
                      cursor: 'pointer',
                    }}
                  >
                    {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <button type="submit" className="btn btn-primary btn-block" disabled={submitting} style={{ marginTop: 6 }}>
                {submitting ? 'Memproses…' : mode === 'login' ? 'Masuk ke Aplikasi' : 'Buat Akun Orang Tua'}
              </button>
            </form>
          </div>

          {mode === 'login' && (
            <div className="card-warm">
              <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>Akun Demo Sintetis untuk Pengujian</div>
              <div className="card-meta" style={{ marginBottom: 10 }}>
                Klik salah satu peran untuk mengisi email. Kata sandi demo: <span className="mono-code">Bertumbuh2026!</span>
              </div>
              <div className="grid-2" style={{ gap: 8 }}>
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ justifyContent: 'flex-start', flexDirection: 'column', alignItems: 'flex-start', padding: '8px 10px', height: 'auto', minHeight: 46 }}
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword('Bertumbuh2026!');
                      setError('');
                    }}
                  >
                    <span style={{ fontSize: 12.5, fontWeight: 700 }}>{acc.label}</span>
                    <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--color-text-muted)' }}>{acc.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
