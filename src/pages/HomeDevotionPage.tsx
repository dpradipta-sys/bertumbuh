import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BookOpenCheck, CheckCircle2, Heart, Sparkles, X } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ACTIVITY_LABELS, formatDateId } from '../lib/format';

interface DevotionalItem {
  id: string;
  title: string;
  bible_reference: string;
  licensed_scripture_text: string;
  short_reading: string;
  conversation_question: string;
  simple_action: string;
  short_prayer: string;
  approach_type: 'YOUNG_CHILD' | 'OLDER_CHILD';
  activity_category: string;
  publish_date: string | null;
  age_group_name: string | null;
  curriculum_title: string | null;
  familyResponses: Array<{
    child_id: string;
    nickname: string;
    completed_together: number;
    reflection_note: string;
    completed_at: string;
  }>;
}

export function HomeDevotionPage() {
  const { notify } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [devotionals, setDevotionals] = useState<DevotionalItem[]>([]);
  const [children, setChildren] = useState<Array<{ id: string; nickname: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [kidsMode, setKidsMode] = useState(searchParams.get('mode') === 'anak');
  const [selectedDev, setSelectedDev] = useState<DevotionalItem | null>(null);
  const [selectedChildId, setSelectedChildId] = useState('');
  const [reflection, setReflection] = useState('');
  const [saving, setSaving] = useState(false);

  async function loadData() {
    setLoading(true);
    try {
      const [devRes, chRes] = await Promise.all([
        api<{ devotionals: DevotionalItem[] }>('/api/devotionals'),
        api<{ children: Array<{ id: string; nickname: string; status?: string }> }>('/api/children'),
      ]);
      const activeChildren = chRes.children.filter((c) => !c.status || c.status === 'ACTIVE');
      setDevotionals(devRes.devotionals);
      setChildren(activeChildren);
      if (activeChildren.length > 0 && !selectedChildId) {
        setSelectedChildId(activeChildren[0].id);
      }
      if (!selectedDev && devRes.devotionals.length > 0) {
        setSelectedDev(devRes.devotionals[0]);
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function markDone(devId: string) {
    if (!selectedChildId) {
      notify('Pilih anak terlebih dahulu.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await api(`/api/devotionals/${devId}/complete`, {
        method: 'POST',
        json: { child_id: selectedChildId, reflection_note: reflection },
      });
      notify('Terima kasih sudah meluangkan waktu bersama hari ini!', 'success');
      setReflection('');
      await loadData();
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  // Calm, read-only "Mode Bersama Anak" (NO messaging, NO admin, NO scores/streaks!)
  if (kidsMode) {
    const dev = selectedDev || devotionals[0];
    return (
      <div className="kids-mode-surface">
        <div className="kids-mode-card stack">
          <div className="row-between">
            <span className="badge badge-primary">
              <Sparkles size={14} /> Mode Bersama Anak
            </span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                setKidsMode(false);
                setSearchParams({});
              }}
            >
              <X size={16} /> Kembali ke Akun Orang Tua
            </button>
          </div>

          {!dev ? (
            <div className="empty-state">Belum ada cerita renungan yang diterbitkan hari ini.</div>
          ) : (
            <>
              <div style={{ textAlign: 'center', padding: '8px 0' }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-accent)', letterSpacing: '0.02em' }}>
                  {dev.bible_reference}
                </div>
                <h1 className="font-serif" style={{ fontSize: 'clamp(26px, 5vw, 36px)', marginTop: 6 }}>
                  {dev.title}
                </h1>
              </div>

              <div className="hero-banner">
                <img src="/images/home-devotion.jpg" alt="Alkitab terbuka dan pensil warna di meja keluarga" />
              </div>

              <div className="card-warm" style={{ fontSize: 17, lineHeight: 1.7, padding: 20 }}>
                {dev.short_reading}
              </div>

              <div className="grid-2">
                <div className="card-soft-primary">
                  <div style={{ fontWeight: 700, color: 'var(--color-primary)', marginBottom: 6 }}>Yuk Ngobrol Bersama</div>
                  <p style={{ fontSize: 16 }}>{dev.conversation_question}</p>
                </div>
                <div className="card-soft-accent">
                  <div style={{ fontWeight: 700, color: 'var(--color-accent)', marginBottom: 6 }}>
                    Tindakan Hari Ini · {ACTIVITY_LABELS[dev.activity_category] || dev.activity_category}
                  </div>
                  <p style={{ fontSize: 16 }}>{dev.simple_action}</p>
                </div>
              </div>

              <div className="card" style={{ background: '#fcfaf5', textAlign: 'center', padding: 20 }}>
                <Heart size={22} color="var(--color-accent)" style={{ margin: '0 auto 8px' }} />
                <div style={{ fontWeight: 700, marginBottom: 6 }}>Doa Singkat Bersama</div>
                <p className="font-serif" style={{ fontSize: 18, lineHeight: 1.6, fontStyle: 'italic' }}>
                  &ldquo;{dev.short_prayer}&rdquo;
                </p>
              </div>

              <p className="card-meta" style={{ textAlign: 'center' }}>
                Setelah selesai membaca, yuk tutup layar dan lakukan aktivitas bersama keluarga.
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Bertumbuh di Rumah</h1>
          <p className="page-subtitle">Renungan singkat 3–5 menit dan aktivitas sederhana untuk mendorong relasi keluarga—bukan mengejar layar atau skor.</p>
        </div>
        <button
          type="button"
          className="btn btn-accent"
          onClick={() => {
            setKidsMode(true);
            setSearchParams({ mode: 'anak' });
          }}
        >
          <Sparkles size={17} /> Mode Bersama Anak
        </button>
      </div>

      <div className="hero-banner">
        <img src="/images/home-devotion.jpg" alt="Suasana saat teduh keluarga di rumah" />
      </div>

      <div className="notice-box info">
        <BookOpenCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          Hanya renungan yang telah <strong>ditinjau, disetujui, dan diterbitkan</strong> oleh tim pelayanan yang tampil di sini. Tidak ada leaderboard, hukuman melewatkan hari, atau skor iman.
        </div>
      </div>

      {loading ? (
        <div className="loading-block">Memuat renungan keluarga…</div>
      ) : devotionals.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada renungan terbit</h3>
          <p style={{ fontSize: 14 }}>Tim guru dan koordinator sedang menyiapkan bahan renungan berikutnya.</p>
        </div>
      ) : (
        <div className="stack">
          {devotionals.map((dev) => {
            const doneForSelected = dev.familyResponses.find((r) => r.child_id === selectedChildId);
            return (
              <article key={dev.id} className="card stack-sm">
                <div className="row-between">
                  <div className="row" style={{ gap: 6 }}>
                    <span className="badge badge-primary">
                      {dev.approach_type === 'YOUNG_CHILD' ? 'Anak Kecil (Didampingi Orang Tua)' : 'Anak Besar (Baca Bersama Keluarga)'}
                    </span>
                    <span className="badge badge-accent">{ACTIVITY_LABELS[dev.activity_category] || dev.activity_category}</span>
                  </div>
                  <span className="card-meta">{formatDateId(dev.publish_date)}</span>
                </div>

                <div>
                  <h2 className="font-serif" style={{ fontSize: 22 }}>{dev.title}</h2>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--color-primary)', marginTop: 3 }}>
                    Referensi Alkitab: {dev.bible_reference}
                  </div>
                </div>

                <p style={{ color: 'var(--color-text-secondary)', fontSize: 15 }}>{dev.short_reading}</p>

                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="card-warm" style={{ padding: '12px 14px' }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-primary)', marginBottom: 4 }}>Pertanyaan Percakapan</div>
                    <p style={{ fontSize: 14 }}>{dev.conversation_question}</p>
                  </div>
                  <div className="card-warm" style={{ padding: '12px 14px' }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-accent)', marginBottom: 4 }}>Tindakan Sederhana</div>
                    <p style={{ fontSize: 14 }}>{dev.simple_action}</p>
                  </div>
                </div>

                <div style={{ background: 'var(--color-surface-warm)', padding: '12px 14px', borderRadius: 12, fontStyle: 'italic', fontSize: 14 }}>
                  <strong>Doa singkat:</strong> &ldquo;{dev.short_prayer}&rdquo;
                </div>

                <div className="divider" style={{ margin: '6px 0' }} />

                {children.length > 0 && (
                  <div className="stack-sm">
                    <div className="row" style={{ gap: 10 }}>
                      <select
                        className="select"
                        style={{ maxWidth: 200, minHeight: 40 }}
                        value={selectedChildId}
                        onChange={(e) => setSelectedChildId(e.target.value)}
                        aria-label="Pilih anak"
                      >
                        {children.map((ch) => (
                          <option key={ch.id} value={ch.id}>{ch.nickname}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          setSelectedDev(dev);
                          setKidsMode(true);
                          setSearchParams({ mode: 'anak' });
                        }}
                      >
                        <Sparkles size={15} /> Baca dalam Mode Anak
                      </button>
                    </div>

                    {doneForSelected ? (
                      <div className="notice-box success">
                        <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
                        <div>
                          <strong>Sudah dilakukan bersama {doneForSelected.nickname}</strong>
                          {doneForSelected.reflection_note && (
                            <div style={{ marginTop: 3 }}>Refleksi: &ldquo;{doneForSelected.reflection_note}&rdquo;</div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="row" style={{ alignItems: 'stretch' }}>
                        <input
                          className="input"
                          style={{ flex: 1, minHeight: 42 }}
                          value={reflection}
                          onChange={(e) => setReflection(e.target.value)}
                          placeholder="Catatan refleksi keluarga (opsional)…"
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={saving}
                          onClick={() => markDone(dev.id)}
                        >
                          <CheckCircle2 size={16} /> Sudah Dilakukan Bersama
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
