import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronRight, HeartHandshake, MessageCircle, QrCode, Sparkles, UserPlus } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { CHILD_STATUS_LABELS, formatDateId } from '../lib/format';

interface ParentDashboardData {
  children: Array<{
    id: string;
    full_name: string;
    nickname: string;
    status: string;
    class_name: string | null;
    room_name: string | null;
    service_time: string | null;
    location_name: string | null;
  }>;
  nextMeetings: Array<{
    id: string;
    meeting_date: string;
    service_time: string;
    class_name: string;
    room_name: string;
    topic_title: string;
    location_name: string;
  }>;
  latestReports: Array<{
    id: string;
    child_id: string;
    child_nickname: string;
    theme_title: string;
    key_message: string;
    meeting_date: string;
    class_name: string;
  }>;
  todayDevotional: {
    id: string;
    title: string;
    bible_reference: string;
    short_reading: string;
  } | null;
  unreadMessagesCount: number;
  announcements: Array<{ id: string; title: string; body: string; published_at: string }>;
  pendingInvites: Array<{ id: string; relation: string; status: string }>;
}

export function ParentHomePage() {
  const { user } = useAuth();
  const [data, setData] = useState<ParentDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api<ParentDashboardData>('/api/dashboard/parent')
      .then(setData)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="loading-block">Memuat beranda keluarga…</div>;
  if (error) return <div className="notice-box danger">{error}</div>;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            Shalom, {(() => {
              const parts = (user?.fullName || '').split(' ');
              if (['Ibu', 'Bapak', 'Pak', 'Bu', 'Kak', 'Om', 'Tante'].includes(parts[0]) && parts[1]) {
                return `${parts[0]} ${parts[1]}`;
              }
              return parts[0] || '';
            })()}
          </h1>
          <p className="page-subtitle">Ringkasan pendampingan Sekolah Minggu untuk keluarga Anda minggu ini.</p>
        </div>
        <div className="row">
          <Link to="/parent/home-devotion?mode=anak" className="btn btn-accent btn-sm">
            <Sparkles size={16} />
            Mode Bersama Anak
          </Link>
          <Link to="/parent/children?register=1" className="btn btn-primary btn-sm">
            <UserPlus size={16} />
            Daftarkan Anak
          </Link>
        </div>
      </div>

      {data && data.pendingInvites.length > 0 && (
        <div className="notice-box warn">
          <div>
            <strong>Undangan wali menunggu verifikasi admin.</strong> Demi keselamatan anak, data anak belum dapat diakses sebelum admin gereja memverifikasi hubungan wali Anda.
          </div>
        </div>
      )}

      {/* Child Cards */}
      <section className="stack-sm">
        <div className="row-between">
          <h2 style={{ fontSize: 18 }}>Anak Saya</h2>
          <Link to="/parent/children" style={{ fontSize: 13.5, fontWeight: 600 }}>Kelola &amp; QR Check-in →</Link>
        </div>
        {data && data.children.length === 0 ? (
          <div className="empty-state">
            <UserPlus size={28} color="var(--color-text-muted)" />
            <h3>Belum ada data anak terhubung</h3>
            <p style={{ fontSize: 14, marginBottom: 14 }}>Daftarkan anak Anda dengan formulir singkat atau tunggu verifikasi admin jika Anda diundang sebagai wali.</p>
            <Link to="/parent/children?register=1" className="btn btn-primary btn-sm">Daftar Anak Pertama</Link>
          </div>
        ) : (
          <div className="grid-2">
            {data?.children.map((ch) => {
              const st = CHILD_STATUS_LABELS[ch.status] || { label: ch.status, badge: 'badge-neutral' };
              return (
                <Link key={ch.id} to={`/parent/children?child=${ch.id}`} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div className="stack-sm" style={{ gap: 4 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <span style={{ fontWeight: 700, fontSize: 17 }}>{ch.nickname}</span>
                      <span className={`badge ${st.badge}`}>{st.label}</span>
                    </div>
                    <div className="card-meta">{ch.full_name}</div>
                    <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                      {ch.class_name ? `${ch.class_name} · ${ch.room_name || ch.location_name}` : 'Belum ditempatkan di kelas'}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                    <span className="icon-btn" style={{ background: 'var(--color-primary-soft)', color: 'var(--color-primary)', border: 'none' }}>
                      <QrCode size={18} />
                    </span>
                    <ChevronRight size={18} color="var(--color-text-muted)" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid-2">
        {/* Devotional Today */}
        <section className="card-soft-primary stack-sm">
          <div className="row-between">
            <span className="row" style={{ gap: 6, fontWeight: 700, color: 'var(--color-primary)', fontSize: 13.5 }}>
              <HeartHandshake size={17} />
              Renungan Hari Ini (3–5 Menit)
            </span>
          </div>
          {data?.todayDevotional ? (
            <>
              <h3 className="font-serif" style={{ fontSize: 21 }}>{data.todayDevotional.title}</h3>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-primary)' }}>{data.todayDevotional.bible_reference}</div>
              <p style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>{data.todayDevotional.short_reading}</p>
              <Link to="/parent/home-devotion" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start', marginTop: 4 }}>
                Buka Bertumbuh di Rumah
              </Link>
            </>
          ) : (
            <p className="card-meta">Renungan baru sedang disiapkan dan ditinjau oleh tim pelayanan.</p>
          )}
        </section>

        {/* Next Schedule */}
        <section className="card stack-sm">
          <div className="row" style={{ gap: 7 }}>
            <CalendarDays size={18} color="var(--color-primary)" />
            <h2 className="card-title" style={{ marginBottom: 0 }}>Jadwal Pertemuan Terdekat</h2>
          </div>
          {data && data.nextMeetings.length === 0 ? (
            <p className="card-meta">Belum ada jadwal pertemuan mendatang untuk kelas anak Anda.</p>
          ) : (
            data?.nextMeetings.slice(0, 3).map((m) => (
              <div key={m.id} className="card-warm" style={{ padding: '12px 14px' }}>
                <div className="row-between">
                  <strong style={{ fontSize: 14 }}>{m.class_name}</strong>
                  <span className="badge badge-primary">{m.service_time} WIB</span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 3 }}>
                  {formatDateId(m.meeting_date)} · {m.room_name || m.location_name}
                </div>
                {m.topic_title && <div className="card-meta" style={{ marginTop: 2 }}>Tema: {m.topic_title}</div>}
              </div>
            ))
          )}
        </section>
      </div>

      <div className="grid-2">
        {/* Latest Report */}
        <section className="card stack-sm">
          <div className="row-between">
            <h2 className="card-title" style={{ marginBottom: 0 }}>Laporan Mingguan Terbaru</h2>
            <Link to="/parent/children" style={{ fontSize: 13, fontWeight: 600 }}>Lihat &amp; Tanggapi</Link>
          </div>
          {data && data.latestReports.length === 0 ? (
            <p className="card-meta">Belum ada laporan mingguan yang dikirimkan oleh guru.</p>
          ) : (
            data?.latestReports.slice(0, 2).map((r) => (
              <div key={r.id} className="card-warm" style={{ padding: '12px 14px' }}>
                <div className="row-between">
                  <span className="badge badge-neutral">{r.child_nickname}</span>
                  <span className="card-meta">{formatDateId(r.meeting_date)}</span>
                </div>
                <div style={{ fontWeight: 700, fontSize: 14.5, marginTop: 6 }}>{r.theme_title}</div>
                <p style={{ fontSize: 13.5, color: 'var(--color-text-secondary)', marginTop: 3 }}>{r.key_message}</p>
              </div>
            ))
          )}
        </section>

        {/* Messages & Announcements */}
        <section className="card stack-sm">
          <div className="row-between">
            <h2 className="card-title" style={{ marginBottom: 0 }}>Pesan &amp; Pengumuman</h2>
            <Link to="/messages" className="row" style={{ gap: 5, fontSize: 13, fontWeight: 600 }}>
              <MessageCircle size={15} />
              Inbox{data && data.unreadMessagesCount > 0 ? ` (${data.unreadMessagesCount})` : ''}
            </Link>
          </div>
          {data?.announcements.map((a) => (
            <div key={a.id} className="card-warm" style={{ padding: '12px 14px' }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{a.title}</div>
              <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 3 }}>{a.body}</p>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
