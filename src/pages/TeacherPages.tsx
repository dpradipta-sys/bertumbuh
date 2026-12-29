import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarDays, ClipboardCheck, HeartHandshake, Lock, NotebookPen, Send, Share2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatDateId, todayJakartaInput } from '../lib/format';

export function TeacherHomePage() {
  const { user, notify } = useAuth();
  const [data, setData] = useState<{
    upcomingMeetings: Array<{ id: string; meeting_date: string; service_time: string; class_name: string; room_name: string; topic_title: string; has_journal: number; student_count: number; present_count: number }>;
    followups: Array<{ id: string; child_nickname: string; child_name: string; class_name: string; note: string; status: string }>;
    unreadMessages: Array<{ id: string; subject: string; child_nickname: string; status: string }>;
    announcements: Array<{ id: string; title: string; body: string }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<typeof data>('/api/dashboard/teacher')
      .then(setData)
      .catch((e) => notify((e as Error).message, 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) return <div className="loading-block">Memuat ringkasan pelayanan hari ini…</div>;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hari Ini — {user?.fullName.split(' ')[0]}</h1>
          <p className="page-subtitle">Kelas yang ditugaskan kepada Anda, absensi cepat, jurnal, dan tindak lanjut penuh kasih.</p>
        </div>
        <Link to="/checkin" className="btn btn-primary btn-sm">
          <ClipboardCheck size={16} /> Buka Absensi / QR
        </Link>
      </div>

      <div className="grid-stats">
        <div className="stat-tile">
          <div className="stat-label">Pertemuan Terdekat</div>
          <div className="stat-value">{data?.upcomingMeetings.length || 0}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Jurnal Belum Diisi</div>
          <div className="stat-value">{data?.upcomingMeetings.filter((m) => !m.has_journal).length || 0}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Tindak Lanjut Anak</div>
          <div className="stat-value">{data?.followups.length || 0}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Pesan Menunggu</div>
          <div className="stat-value">{data?.unreadMessages.length || 0}</div>
        </div>
      </div>

      <div className="grid-2">
        <section className="card stack-sm">
          <div className="row-between">
            <h2 className="card-title" style={{ marginBottom: 0 }}>Jadwal &amp; Jurnal Kelas</h2>
            <Link to="/teacher/journals" style={{ fontSize: 13, fontWeight: 600 }}>Isi Jurnal →</Link>
          </div>
          {data?.upcomingMeetings.slice(0, 4).map((m) => (
            <div key={m.id} className="card-warm" style={{ padding: '12px 14px' }}>
              <div className="row-between">
                <strong>{m.class_name}</strong>
                <span className={`badge ${m.has_journal ? 'badge-success' : 'badge-warning'}`}>
                  {m.has_journal ? 'Jurnal Selesai' : 'Perlu Jurnal'}
                </span>
              </div>
              <div className="card-meta" style={{ marginTop: 3 }}>
                <CalendarDays size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {formatDateId(m.meeting_date)} · {m.service_time} WIB · Hadir {m.present_count}/{m.student_count}
              </div>
              {m.topic_title && <div style={{ fontSize: 13, marginTop: 3 }}>Tema: {m.topic_title}</div>}
            </div>
          ))}
        </section>

        <section className="card stack-sm">
          <h2 className="card-title" style={{ marginBottom: 0 }}>Tindak Lanjut Penuh Kepedulian</h2>
          {data && data.followups.length === 0 ? (
            <p className="card-meta">Tidak ada catatan tindak lanjut terbuka saat ini.</p>
          ) : (
            data?.followups.map((f) => (
              <div key={f.id} className="notice-box warn">
                <div>
                  <strong>{f.child_nickname}</strong> · {f.class_name}
                  <div style={{ marginTop: 3 }}>{f.note}</div>
                </div>
              </div>
            ))
          )}
          <div className="divider" />
          <div className="row-between">
            <strong style={{ fontSize: 14.5 }}>Pesan Orang Tua</strong>
            <Link to="/messages" style={{ fontSize: 13, fontWeight: 600 }}>Buka Inbox →</Link>
          </div>
          {data && data.unreadMessages.length === 0 ? (
            <p className="card-meta">Semua pesan sudah dibaca.</p>
          ) : (
            data?.unreadMessages.map((msg) => (
              <Link key={msg.id} to={`/messages?c=${msg.id}`} className="card-warm" style={{ padding: '10px 12px', display: 'block' }}>
                <strong>{msg.child_nickname}</strong> — {msg.subject}
              </Link>
            ))
          )}
        </section>
      </div>
    </div>
  );
}

export function TeacherClassesPage() {
  const { notify } = useAuth();
  const [children, setChildren] = useState<Array<{ id: string; full_name: string; nickname: string; allergies: string; support_needs: string; enrollment?: { class_id: string; class_name: string } }>>([]);
  const [areas, setAreas] = useState<Array<{ area_key: string; label: string }>>([]);
  const [selectedChildId, setSelectedChildId] = useState('');
  const [observations, setObservations] = useState<Array<{ id: string; author_source: string; visibility: string; area_label: string; observation_date: string; context: string; concrete_behavior: string; next_step: string; author_name: string }>>([]);
  const [obsForm, setObsForm] = useState({
    area_key: 'CARE_FOR_OTHERS',
    observation_date: todayJakartaInput(),
    context: '',
    concrete_behavior: '',
    next_step: '',
    visibility: 'SHARED' as 'SHARED' | 'INTERNAL',
  });
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    try {
      const [cRes, aRes] = await Promise.all([
        api<{ children: typeof children }>('/api/children'),
        api<{ areas: typeof areas }>('/api/observation-areas'),
      ]);
      setChildren(cRes.children);
      setAreas(aRes.areas);
      const firstId = selectedChildId || cRes.children[0]?.id || '';
      setSelectedChildId(firstId);
      if (firstId) {
        const oRes = await api<{ observations: typeof observations }>(`/api/children/${firstId}/observations`);
        setObservations(oRes.observations);
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedChildId) return;
    api<{ observations: typeof observations }>(`/api/children/${selectedChildId}/observations`)
      .then((res) => setObservations(res.observations))
      .catch((e) => notify((e as Error).message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChildId]);

  const selectedChild = children.find((c) => c.id === selectedChildId);

  async function submitObservation(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedChildId) return;
    try {
      await api(`/api/children/${selectedChildId}/observations`, {
        method: 'POST',
        json: { ...obsForm, class_id: selectedChild?.enrollment?.class_id || null },
      });
      setObsForm({ ...obsForm, context: '', concrete_behavior: '', next_step: '' });
      notify(
        obsForm.visibility === 'SHARED'
          ? 'Pengamatan dibagikan ke orang tua anak.'
          : 'Catatan internal tersimpan (tidak terlihat orang tua).',
        'success',
      );
      const oRes = await api<{ observations: typeof observations }>(`/api/children/${selectedChildId}/observations`);
      setObservations(oRes.observations);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  if (loading) return <div className="loading-block">Memuat daftar kelas Anda…</div>;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Kelas &amp; Pengamatan Rohani</h1>
          <p className="page-subtitle">Anda hanya melihat anak yang ditugaskan di kelas Anda. Catatan internal terpisah tegas dari orang tua.</p>
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="stack-sm">
          <h2 style={{ fontSize: 16.5 }}>Anak di Kelas Anda ({children.length})</h2>
          {children.length === 0 ? (
            <div className="empty-state">Belum ada anak aktif di kelas yang ditugaskan.</div>
          ) : (
            children.map((c) => (
              <button
                key={c.id}
                type="button"
                className="card"
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  borderColor: selectedChildId === c.id ? 'var(--color-primary)' : 'var(--color-border)',
                  background: selectedChildId === c.id ? 'var(--color-primary-soft)' : 'var(--color-surface)',
                }}
                onClick={() => setSelectedChildId(c.id)}
              >
                <div className="row-between">
                  <strong>{c.full_name}</strong>
                  <span className="badge badge-neutral">{c.enrollment?.class_name || '-'}</span>
                </div>
                {c.allergies && (
                  <div style={{ fontSize: 12.5, color: 'var(--color-warning)', marginTop: 4 }}>
                    <AlertTriangle size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    Alergi: {c.allergies}
                  </div>
                )}
                {c.support_needs && <div className="card-meta" style={{ marginTop: 2 }}>Pendampingan: {c.support_needs}</div>}
              </button>
            ))
          )}
        </div>

        {selectedChild && (
          <div className="stack">
            <form onSubmit={submitObservation} className="card stack-sm">
              <div className="row-between">
                <h2 className="card-title" style={{ marginBottom: 0 }}>
                  <HeartHandshake size={18} style={{ verticalAlign: 'middle', marginRight: 6, color: 'var(--color-primary)' }} />
                  Catat Pengamatan — {selectedChild.nickname}
                </h2>
              </div>
              <div className="notice-box info" style={{ fontSize: 12.5 }}>
                Tulis perilaku atau perkataan konkret. Hindari label seperti &ldquo;kurang rohani&rdquo;, angka, atau perbandingan antar-anak.
              </div>
              <div className="grid-2" style={{ gap: 10 }}>
                <div className="form-group">
                  <label className="form-label">Area Pengamatan</label>
                  <select className="select" value={obsForm.area_key} onChange={(e) => setObsForm({ ...obsForm, area_key: e.target.value })}>
                    {areas.map((a) => <option key={a.area_key} value={a.area_key}>{a.label}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Status Visibilitas</label>
                  <select className="select" value={obsForm.visibility} onChange={(e) => setObsForm({ ...obsForm, visibility: e.target.value as 'SHARED' | 'INTERNAL' })}>
                    <option value="SHARED">Dibagikan ke Orang Tua</option>
                    <option value="INTERNAL">Internal Pelayanan Saja</option>
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Konteks Pengamatan *</label>
                <input className="input" value={obsForm.context} onChange={(e) => setObsForm({ ...obsForm, context: e.target.value })} placeholder="Contoh: Saat aktivitas kelompok menggambar" required />
              </div>
              <div className="form-group">
                <label className="form-label">Perilaku / Perkataan Konkret *</label>
                <textarea className="textarea" value={obsForm.concrete_behavior} onChange={(e) => setObsForm({ ...obsForm, concrete_behavior: e.target.value })} placeholder="Contoh: Hana menawarkan bantuan kepada teman yang kesulitan." required />
              </div>
              <div className="form-group">
                <label className="form-label">Langkah Pendampingan Berikutnya</label>
                <input className="input" value={obsForm.next_step} onChange={(e) => setObsForm({ ...obsForm, next_step: e.target.value })} placeholder="Opsional" />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                <Send size={15} /> Simpan Pengamatan
              </button>
            </form>

            <div className="stack-sm">
              <h3 style={{ fontSize: 15.5 }}>Riwayat Pengamatan ({observations.length})</h3>
              {observations.map((o) => (
                <div key={o.id} className="card stack-sm" style={{ padding: '14px 16px' }}>
                  <div className="row-between">
                    <div className="row" style={{ gap: 6 }}>
                      <span className={`badge ${o.author_source === 'TEACHER' ? 'badge-primary' : 'badge-accent'}`}>
                        {o.author_source === 'TEACHER' ? 'Guru' : 'Orang Tua'}
                      </span>
                      <span className={`badge ${o.visibility === 'INTERNAL' ? 'badge-warning' : 'badge-success'}`}>
                        {o.visibility === 'INTERNAL' ? <><Lock size={11} /> Internal</> : <><Share2 size={11} /> Dibagikan</>}
                      </span>
                    </div>
                    <span className="card-meta">{formatDateId(o.observation_date)}</span>
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{o.area_label} · {o.context}</div>
                  <p style={{ fontSize: 14.5 }}>{o.concrete_behavior}</p>
                  {o.next_step && <div className="card-meta">Tindak lanjut: {o.next_step}</div>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function TeacherJournalsPage() {
  const { notify } = useAuth();
  const [meetings, setMeetings] = useState<Array<{ id: string; meeting_date: string; service_time: string; class_name: string; topic_title: string; has_journal: number }>>([]);
  const [journals, setJournals] = useState<Array<{ id: string; meeting_date: string; class_name: string; taught_material: string; parent_summary: string; internal_followup_notes: string; author_name: string }>>([]);
  const [form, setForm] = useState({
    meeting_id: '',
    taught_material: '',
    activities_done: '',
    class_response: '',
    parent_summary: '',
    internal_followup_notes: '',
    home_question: '',
    simple_activity: '',
    auto_create_reports: true,
  });
  const [saving, setSaving] = useState(false);

  async function loadAll() {
    try {
      const [mRes, jRes] = await Promise.all([
        api<{ meetings: typeof meetings }>('/api/meetings'),
        api<{ journals: typeof journals }>('/api/journals'),
      ]);
      setMeetings(mRes.meetings);
      setJournals(jRes.journals);
      if (mRes.meetings.length > 0 && !form.meeting_id) {
        setForm((prev) => ({ ...prev, meeting_id: mRes.meetings[0].id }));
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitJournal(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api<{ generatedReports: number }>('/api/journals', { method: 'POST', json: form });
      notify(
        form.auto_create_reports
          ? `Jurnal tersimpan & ${res.generatedReports} laporan mingguan dikirim ke orang tua (tanpa catatan internal).`
          : 'Jurnal kelas berhasil disimpan.',
        'success',
      );
      setForm((prev) => ({ ...prev, taught_material: '', activities_done: '', class_response: '', parent_summary: '', internal_followup_notes: '', home_question: '', simple_activity: '' }));
      await loadAll();
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Jurnal Pertemuan Kelas</h1>
          <p className="page-subtitle">Isi jurnal sekali, lalu bagikan ringkasan khusus orang tua tanpa mencampur catatan internal pelayanan.</p>
        </div>
      </div>

      <form onSubmit={submitJournal} className="card stack-sm">
        <h2 className="card-title"><NotebookPen size={18} style={{ verticalAlign: 'middle', marginRight: 6 }} /> Tulis Jurnal Kelas</h2>
        <div className="form-group">
          <label className="form-label">Pertemuan</label>
          <select className="select" value={form.meeting_id} onChange={(e) => setForm({ ...form, meeting_id: e.target.value })} required>
            {meetings.map((m) => (
              <option key={m.id} value={m.id}>{m.meeting_date} ({m.service_time}) — {m.class_name} {m.has_journal ? '(sudah ada)' : ''}</option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Materi yang Disampaikan *</label>
          <input className="input" value={form.taught_material} onChange={(e) => setForm({ ...form, taught_material: e.target.value })} placeholder="Judul cerita dan referensi Alkitab" required />
        </div>
        <div className="grid-2" style={{ gap: 10 }}>
          <div className="form-group">
            <label className="form-label">Aktivitas yang Dilakukan</label>
            <textarea className="textarea" value={form.activities_done} onChange={(e) => setForm({ ...form, activities_done: e.target.value })} placeholder="Permainan peran, menggambar, pujian…" />
          </div>
          <div className="form-group">
            <label className="form-label">Respons Umum Kelas</label>
            <textarea className="textarea" value={form.class_response} onChange={(e) => setForm({ ...form, class_response: e.target.value })} placeholder="Antusiasme dan pertanyaan umum anak-anak…" />
          </div>
        </div>

        <div className="card-soft-primary stack-sm" style={{ padding: 14 }}>
          <div className="row" style={{ gap: 6, fontWeight: 700, color: 'var(--color-primary)', fontSize: 13.5 }}>
            <Share2 size={15} /> Ringkasan untuk Orang Tua (Akan Dibagikan)
          </div>
          <textarea className="textarea" value={form.parent_summary} onChange={(e) => setForm({ ...form, parent_summary: e.target.value })} placeholder="Pesan hangat tentang apa yang dipelajari minggu ini…" required />
          <div className="grid-2" style={{ gap: 8 }}>
            <input className="input" value={form.home_question} onChange={(e) => setForm({ ...form, home_question: e.target.value })} placeholder="Pertanyaan diskusi di rumah (opsional)" />
            <input className="input" value={form.simple_activity} onChange={(e) => setForm({ ...form, simple_activity: e.target.value })} placeholder="Aktivitas sederhana di rumah (opsional)" />
          </div>
          <label className="checkbox-row" style={{ background: '#fff' }}>
            <input type="checkbox" checked={form.auto_create_reports} onChange={(e) => setForm({ ...form, auto_create_reports: e.target.checked })} />
            <span>Otomatis kirim laporan mingguan ke orang tua dari ringkasan ini</span>
          </label>
        </div>

        <div className="card-soft-accent stack-sm" style={{ padding: 14 }}>
          <div className="row" style={{ gap: 6, fontWeight: 700, color: 'var(--color-warning)', fontSize: 13.5 }}>
            <Lock size={15} /> Catatan Pelayanan Internal (TIDAK Terlihat oleh Orang Tua)
          </div>
          <textarea className="textarea" value={form.internal_followup_notes} onChange={(e) => setForm({ ...form, internal_followup_notes: e.target.value })} placeholder="Hal yang perlu ditindaklanjuti internal oleh tim guru/koordinator…" />
        </div>

        <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={saving}>
          {saving ? 'Menyimpan…' : 'Simpan Jurnal'}
        </button>
      </form>

      <div className="stack-sm">
        <h2 style={{ fontSize: 18 }}>Riwayat Jurnal Kelas</h2>
        {journals.map((j) => (
          <div key={j.id} className="card stack-sm">
            <div className="row-between">
              <strong>{j.class_name} — {j.taught_material}</strong>
              <span className="card-meta">{formatDateId(j.meeting_date)}</span>
            </div>
            <div className="card-soft-primary" style={{ padding: '10px 12px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-primary)' }}>Dibagikan ke Orang Tua</div>
              <div style={{ fontSize: 14, marginTop: 2 }}>{j.parent_summary}</div>
            </div>
            {j.internal_followup_notes && (
              <div className="notice-box warn" style={{ padding: '10px 12px' }}>
                <Lock size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div><strong>Internal:</strong> {j.internal_followup_notes}</div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
