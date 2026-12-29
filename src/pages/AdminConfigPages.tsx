import React, { useEffect, useState } from 'react';
import { CheckCircle2, Palette, Plus, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ACTIVITY_LABELS, CONTENT_STATUS_LABELS, formatDateId, ROLE_LABELS } from '../lib/format';

export function AdminMaterialsPage() {
  const { notify } = useAuth();
  const [tab, setTab] = useState<'renungan' | 'kurikulum'>('renungan');
  const [devotionals, setDevotionals] = useState<Array<{ id: string; title: string; bible_reference: string; approach_type: string; activity_category: string; status: string; publish_date: string | null }>>([]);
  const [curricula, setCurricula] = useState<Array<{ id: string; month_label: string; title: string; bible_reference: string; approval_status: string; age_group_name: string }>>([]);
  const [devForm, setDevForm] = useState({
    title: '',
    bible_reference: '',
    short_reading: '',
    conversation_question: '',
    simple_action: '',
    short_prayer: '',
    approach_type: 'YOUNG_CHILD',
    activity_category: 'GRATITUDE',
  });
  const [curForm, setCurForm] = useState({
    month_label: 'Januari 2027',
    title: '',
    bible_reference: '',
    learning_objective: '',
    teaching_summary: '',
    home_activity: '',
  });

  async function loadAll() {
    const [dRes, cRes] = await Promise.all([
      api<{ devotionals: typeof devotionals }>('/api/devotionals?scope=manage'),
      api<{ curricula: typeof curricula }>('/api/curricula'),
    ]);
    setDevotionals(dRes.devotionals);
    setCurricula(cRes.curricula);
  }

  useEffect(() => {
    loadAll().catch((e) => notify((e as Error).message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const statuses = ['DRAFT', 'REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED'];

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Materi, Kurikulum &amp; Renungan</h1>
          <p className="page-subtitle">Alur persetujuan: Draf → Ditinjau → Disetujui → Dijadwalkan → Diterbitkan. Tidak ada konten terbit otomatis.</p>
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab ${tab === 'renungan' ? 'active' : ''}`} onClick={() => setTab('renungan')}>Renungan Rumah ({devotionals.length})</button>
        <button type="button" className={`tab ${tab === 'kurikulum' ? 'active' : ''}`} onClick={() => setTab('kurikulum')}>Kurikulum Kelas ({curricula.length})</button>
      </div>

      {tab === 'renungan' && (
        <div className="stack">
          <form
            className="card stack-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api('/api/devotionals', { method: 'POST', json: { ...devForm, status: 'DRAFT' } });
                setDevForm({ title: '', bible_reference: '', short_reading: '', conversation_question: '', simple_action: '', short_prayer: '', approach_type: 'YOUNG_CHILD', activity_category: 'GRATITUDE' });
                notify('Draf renungan tersimpan. Perlu ditinjau dan disetujui sebelum diterbitkan.', 'success');
                await loadAll();
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
          >
            <h2 className="card-title"><Plus size={16} style={{ verticalAlign: 'middle' }} /> Tulis Draf Renungan (3–5 Menit)</h2>
            <div className="grid-2" style={{ gap: 8 }}>
              <input className="input" placeholder="Judul renungan *" value={devForm.title} onChange={(e) => setDevForm({ ...devForm, title: e.target.value })} required />
              <input className="input" placeholder="Referensi Alkitab (default, cth: Lukas 10:27) *" value={devForm.bible_reference} onChange={(e) => setDevForm({ ...devForm, bible_reference: e.target.value })} required />
            </div>
            <div className="grid-2" style={{ gap: 8 }}>
              <select className="select" value={devForm.approach_type} onChange={(e) => setDevForm({ ...devForm, approach_type: e.target.value })}>
                <option value="YOUNG_CHILD">Anak Kecil (Didampingi Orang Tua)</option>
                <option value="OLDER_CHILD">Anak Lebih Besar (Baca Bersama)</option>
              </select>
              <select className="select" value={devForm.activity_category} onChange={(e) => setDevForm({ ...devForm, activity_category: e.target.value })}>
                {Object.entries(ACTIVITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <textarea className="textarea" placeholder="Bacaan pendek *" value={devForm.short_reading} onChange={(e) => setDevForm({ ...devForm, short_reading: e.target.value })} required />
            <div className="grid-2" style={{ gap: 8 }}>
              <input className="input" placeholder="Satu pertanyaan percakapan *" value={devForm.conversation_question} onChange={(e) => setDevForm({ ...devForm, conversation_question: e.target.value })} required />
              <input className="input" placeholder="Satu tindakan sederhana *" value={devForm.simple_action} onChange={(e) => setDevForm({ ...devForm, simple_action: e.target.value })} required />
            </div>
            <input className="input" placeholder="Doa singkat *" value={devForm.short_prayer} onChange={(e) => setDevForm({ ...devForm, short_prayer: e.target.value })} required />
            <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>Simpan sebagai Draf</button>
          </form>

          <div className="stack-sm">
            {devotionals.map((d) => {
              const st = CONTENT_STATUS_LABELS[d.status] || { label: d.status, badge: 'badge-neutral' };
              return (
                <div key={d.id} className="card row-between">
                  <div>
                    <div className="row" style={{ gap: 6 }}>
                      <strong>{d.title}</strong>
                      <span className={`badge ${st.badge}`}>{st.label}</span>
                    </div>
                    <div className="card-meta">{d.bible_reference} · {ACTIVITY_LABELS[d.activity_category] || d.activity_category}</div>
                  </div>
                  <select
                    className="select"
                    style={{ width: 'auto', minHeight: 36, fontSize: 13 }}
                    value={d.status}
                    onChange={async (e) => {
                      await api(`/api/devotionals/${d.id}/status`, { method: 'PATCH', json: { status: e.target.value } });
                      notify(`Status renungan diubah ke ${CONTENT_STATUS_LABELS[e.target.value]?.label}.`, 'success');
                      await loadAll();
                    }}
                  >
                    {statuses.map((s) => <option key={s} value={s}>{CONTENT_STATUS_LABELS[s]?.label || s}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'kurikulum' && (
        <div className="stack">
          <form
            className="card stack-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api('/api/curricula', { method: 'POST', json: { ...curForm, approval_status: 'DRAFT' } });
                setCurForm({ month_label: 'Januari 2027', title: '', bible_reference: '', learning_objective: '', teaching_summary: '', home_activity: '' });
                notify('Draf kurikulum ditambahkan.', 'success');
                await loadAll();
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
          >
            <h2 className="card-title"><Plus size={16} style={{ verticalAlign: 'middle' }} /> Tambah Tema Kurikulum</h2>
            <div className="grid-3" style={{ gap: 8 }}>
              <input className="input" placeholder="Bulan (cth: Februari 2027)" value={curForm.month_label} onChange={(e) => setCurForm({ ...curForm, month_label: e.target.value })} required />
              <input className="input" placeholder="Judul tema *" value={curForm.title} onChange={(e) => setCurForm({ ...curForm, title: e.target.value })} required />
              <input className="input" placeholder="Referensi Alkitab *" value={curForm.bible_reference} onChange={(e) => setCurForm({ ...curForm, bible_reference: e.target.value })} required />
            </div>
            <input className="input" placeholder="Tujuan pembelajaran" value={curForm.learning_objective} onChange={(e) => setCurForm({ ...curForm, learning_objective: e.target.value })} />
            <textarea className="textarea" placeholder="Ringkasan pengajaran" value={curForm.teaching_summary} onChange={(e) => setCurForm({ ...curForm, teaching_summary: e.target.value })} />
            <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>Simpan Kurikulum</button>
          </form>

          <div className="stack-sm">
            {curricula.map((cu) => {
              const st = CONTENT_STATUS_LABELS[cu.approval_status] || { label: cu.approval_status, badge: 'badge-neutral' };
              return (
                <div key={cu.id} className="card row-between">
                  <div>
                    <div className="row" style={{ gap: 6 }}>
                      <strong>{cu.title}</strong>
                      <span className={`badge ${st.badge}`}>{st.label}</span>
                    </div>
                    <div className="card-meta">{cu.month_label} · {cu.bible_reference}</div>
                  </div>
                  <select
                    className="select"
                    style={{ width: 'auto', minHeight: 36, fontSize: 13 }}
                    value={cu.approval_status}
                    onChange={async (e) => {
                      await api(`/api/curricula/${cu.id}/status`, { method: 'PATCH', json: { approval_status: e.target.value } });
                      notify('Status kurikulum diperbarui.', 'success');
                      await loadAll();
                    }}
                  >
                    {statuses.map((s) => <option key={s} value={s}>{CONTENT_STATUS_LABELS[s]?.label || s}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminReportsPage() {
  const { user, notify } = useAuth();
  const isAdmin = user?.roleNames.includes('ADMIN');
  const [followups, setFollowups] = useState<Array<{ id: string; child_nickname: string; child_name: string; class_name: string; note: string; status: string; consecutive_count: number }>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; actor_name: string; actor_role: string; action: string; target_type: string; created_at: string }>>([]);
  const [annForm, setAnnForm] = useState({ title: '', body: '', audience: 'ALL' });

  async function loadAll() {
    const fRes = await api<{ followups: typeof followups }>('/api/followups');
    setFollowups(fRes.followups);
    if (isAdmin) {
      const aRes = await api<{ logs: typeof auditLogs }>('/api/audit-logs?limit=30');
      setAuditLogs(aRes.logs);
    }
  }

  useEffect(() => {
    loadAll().catch((e) => notify((e as Error).message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Laporan, Tindak Lanjut &amp; Pengumuman</h1>
          <p className="page-subtitle">Bahasa kepedulian tanpa menyalahkan keluarga, ditambah log audit privasi tanpa isi pesan.</p>
        </div>
      </div>

      <section className="card stack-sm">
        <h2 className="card-title">Daftar Tindak Lanjut Ketidakhadiran Berulang</h2>
        {followups.length === 0 ? (
          <p className="card-meta">Tidak ada tindak lanjut aktif.</p>
        ) : (
          followups.map((f) => (
            <div key={f.id} className="card-warm row-between" style={{ padding: '12px 14px' }}>
              <div style={{ maxWidth: '72%' }}>
                <strong>{f.child_name}</strong> <span className="badge badge-warning">{f.class_name}</span>
                <p style={{ fontSize: 13.5, marginTop: 4 }}>{f.note}</p>
              </div>
              <select
                className="select"
                style={{ width: 'auto', minHeight: 36, fontSize: 13 }}
                value={f.status}
                onChange={async (e) => {
                  await api(`/api/followups/${f.id}`, { method: 'PATCH', json: { status: e.target.value } });
                  notify('Status tindak lanjut diperbarui.', 'success');
                  await loadAll();
                }}
              >
                <option value="OPEN">Terbuka</option>
                <option value="IN_PROGRESS">Sedang Dihubungi</option>
                <option value="RESOLVED">Selesai</option>
              </select>
            </div>
          ))
        )}
      </section>

      <form
        className="card stack-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          await api('/api/announcements', { method: 'POST', json: annForm });
          setAnnForm({ title: '', body: '', audience: 'ALL' });
          notify('Pengumuman berhasil diterbitkan.', 'success');
        }}
      >
        <h2 className="card-title">Terbitkan Pengumuman</h2>
        <div className="grid-2" style={{ gap: 8 }}>
          <input className="input" placeholder="Judul pengumuman" value={annForm.title} onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })} required />
          <select className="select" value={annForm.audience} onChange={(e) => setAnnForm({ ...annForm, audience: e.target.value })}>
            <option value="ALL">Semua Pengguna</option>
            <option value="PARENTS">Orang Tua Saja</option>
            <option value="TEACHERS">Guru &amp; Petugas Saja</option>
          </select>
        </div>
        <textarea className="textarea" placeholder="Isi pengumuman hangat dan jelas…" value={annForm.body} onChange={(e) => setAnnForm({ ...annForm, body: e.target.value })} required />
        <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>Terbitkan</button>
      </form>

      {isAdmin && (
        <section className="card stack-sm">
          <h2 className="card-title">Audit Log Akses &amp; Perubahan Sensitif</h2>
          <p className="card-meta">Tidak menyalin isi pesan pribadi atau data sensitif anak.</p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Waktu</th><th>Aktor</th><th>Aksi</th><th>Target</th></tr>
              </thead>
              <tbody>
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateId(l.created_at)}</td>
                    <td>{l.actor_name || '-'} <span className="card-meta">({l.actor_role})</span></td>
                    <td><span className="mono-code">{l.action}</span></td>
                    <td>{l.target_type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

export function AdminSettingsPage() {
  const { user, church, refreshSession, notify } = useAuth();
  const [form, setForm] = useState({
    app_name: church.app_name,
    church_name: church.church_name,
    logo_monogram: church.logo_monogram,
    primary_color: church.primary_color,
    accent_color: church.accent_color,
    service_hours: church.service_hours,
    response_estimate: church.response_estimate,
    urgent_contact_name: church.urgent_contact_name,
    urgent_contact_phone: church.urgent_contact_phone,
    absence_followup_threshold: church.absence_followup_threshold || 3,
    retention_days: church.retention_days || 1095,
    data_policy_summary: church.data_policy_summary || '',
  });
  const [externalChannels, setExternalChannels] = useState<Record<string, { label: string; configured: boolean; status: string }>>({});
  const [locations, setLocations] = useState<Array<{ id: string; name: string; address: string }>>([]);
  const [ageGroups, setAgeGroups] = useState<Array<{ id: string; name: string; min_age_years: number; max_age_years: number }>>([]);
  const [staff, setStaff] = useState<Array<{ id: string; full_name: string; email: string; roles: Array<{ role: string; active: number }> }>>([]);
  const [newLoc, setNewLoc] = useState({ name: '', address: '' });
  const [newStaff, setNewStaff] = useState({ full_name: '', email: '', password: '', role: 'TEACHER' });

  async function loadAll() {
    const [sRes, lRes, aRes, stRes] = await Promise.all([
      api<{ church: typeof form; externalChannels: typeof externalChannels }>('/api/settings'),
      api<{ locations: typeof locations }>('/api/locations'),
      api<{ ageGroups: typeof ageGroups }>('/api/age-groups'),
      api<{ staff: typeof staff }>('/api/staff'),
    ]);
    if (sRes.church) setForm({ ...form, ...sRes.church });
    setExternalChannels(sRes.externalChannels);
    setLocations(lRes.locations);
    setAgeGroups(aRes.ageGroups);
    setStaff(stRes.staff);
  }

  useEffect(() => {
    loadAll().catch((e) => notify((e as Error).message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Pengaturan Gereja &amp; Aplikasi</h1>
          <p className="page-subtitle">Ubah nama aplikasi, monogram logo, warna, gereja, lokasi, kelompok usia, akun petugas, dan kebijakan privasi.</p>
        </div>
      </div>

      <form
        className="card stack-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api('/api/settings', {
              method: 'PATCH',
              json: {
                ...form,
                absence_followup_threshold: Number(form.absence_followup_threshold),
                retention_days: Number(form.retention_days),
              },
            });
            await refreshSession();
            notify('Pengaturan dan tampilan berhasil diperbarui.', 'success');
          } catch (err) {
            notify((err as Error).message, 'error');
          }
        }}
      >
        <h2 className="card-title"><Palette size={17} style={{ verticalAlign: 'middle', marginRight: 6 }} /> Identitas &amp; Tampilan</h2>
        <div className="grid-3" style={{ gap: 10 }}>
          <div className="form-group">
            <label className="form-label">Nama Aplikasi</label>
            <input className="input" value={form.app_name} onChange={(e) => setForm({ ...form, app_name: e.target.value })} required />
          </div>
          <div className="form-group">
            <label className="form-label">Nama Gereja</label>
            <input className="input" value={form.church_name} onChange={(e) => setForm({ ...form, church_name: e.target.value })} required />
          </div>
          <div className="form-group">
            <label className="form-label">Monogram Logo (1–3 huruf)</label>
            <input className="input" maxLength={3} value={form.logo_monogram} onChange={(e) => setForm({ ...form, logo_monogram: e.target.value })} required />
          </div>
        </div>
        <div className="grid-2" style={{ gap: 10 }}>
          <div className="form-group">
            <label className="form-label">Warna Utama</label>
            <div className="row">
              <input type="color" value={form.primary_color} onChange={(e) => setForm({ ...form, primary_color: e.target.value })} style={{ width: 48, height: 44, border: 'none', background: 'none', cursor: 'pointer' }} />
              <input className="input" value={form.primary_color} onChange={(e) => setForm({ ...form, primary_color: e.target.value })} />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">Warna Aksen</label>
            <div className="row">
              <input type="color" value={form.accent_color} onChange={(e) => setForm({ ...form, accent_color: e.target.value })} style={{ width: 48, height: 44, border: 'none', background: 'none', cursor: 'pointer' }} />
              <input className="input" value={form.accent_color} onChange={(e) => setForm({ ...form, accent_color: e.target.value })} />
            </div>
          </div>
        </div>
        <div className="grid-2" style={{ gap: 10 }}>
          <div className="form-group">
            <label className="form-label">Jam Layanan Inbox</label>
            <input className="input" value={form.service_hours} onChange={(e) => setForm({ ...form, service_hours: e.target.value })} />
          </div>
          <div className="form-group">
            <label className="form-label">Perkiraan Waktu Respons</label>
            <input className="input" value={form.response_estimate} onChange={(e) => setForm({ ...form, response_estimate: e.target.value })} />
          </div>
        </div>
        <div className="grid-3" style={{ gap: 10 }}>
          <div className="form-group">
            <label className="form-label">Kontak Mendadak/Mendesak</label>
            <input className="input" value={form.urgent_contact_name} onChange={(e) => setForm({ ...form, urgent_contact_name: e.target.value })} />
          </div>
          <div className="form-group">
            <label className="form-label">Telepon Mendesak</label>
            <input className="input" value={form.urgent_contact_phone} onChange={(e) => setForm({ ...form, urgent_contact_phone: e.target.value })} />
          </div>
          <div className="form-group">
            <label className="form-label">Ambang Tindak Lanjut Absen</label>
            <input type="number" min={2} max={10} className="input" value={form.absence_followup_threshold} onChange={(e) => setForm({ ...form, absence_followup_threshold: Number(e.target.value) })} />
          </div>
        </div>
        <div className="grid-2" style={{ gap: 10 }}>
          <div className="form-group">
            <label className="form-label">Masa Retensi Data (hari)</label>
            <input type="number" min={90} max={3650} className="input" value={form.retention_days} onChange={(e) => setForm({ ...form, retention_days: Number(e.target.value) })} />
          </div>
          <div className="form-group">
            <label className="form-label">Ringkasan Kebijakan Data</label>
            <input className="input" value={form.data_policy_summary} onChange={(e) => setForm({ ...form, data_policy_summary: e.target.value })} />
          </div>
        </div>
        <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
          <CheckCircle2 size={16} /> Simpan Pengaturan
        </button>
      </form>

      {/* External notification channel status */}
      <section className="card stack-sm">
        <h2 className="card-title"><ShieldCheck size={17} style={{ verticalAlign: 'middle', marginRight: 6 }} /> Status Integrasi Kanal Notifikasi</h2>
        <p className="card-meta">Kanal eksternal tidak mengklaim pesan terkirim sebelum kredensial server dikonfigurasi.</p>
        <div className="grid-2" style={{ gap: 10 }}>
          {Object.entries(externalChannels).map(([key, ch]) => (
            <div key={key} className="row-between card-warm" style={{ padding: '10px 14px' }}>
              <strong>{ch.label}</strong>
              <span className={`badge ${ch.configured ? 'badge-success' : 'badge-warning'}`}>{ch.status}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="grid-2">
        <section className="card stack-sm">
          <h2 className="card-title">Lokasi Ibadah</h2>
          {locations.map((l) => (
            <div key={l.id} className="card-warm" style={{ padding: '10px 12px' }}>
              <strong>{l.name}</strong>
              <div className="card-meta">{l.address}</div>
            </div>
          ))}
          <form
            className="stack-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              await api('/api/locations', { method: 'POST', json: { ...newLoc, service_times: ['08:00'] } });
              setNewLoc({ name: '', address: '' });
              notify('Lokasi baru ditambahkan.', 'success');
              await loadAll();
            }}
          >
            <input className="input" placeholder="Nama lokasi baru" value={newLoc.name} onChange={(e) => setNewLoc({ ...newLoc, name: e.target.value })} required />
            <input className="input" placeholder="Alamat" value={newLoc.address} onChange={(e) => setNewLoc({ ...newLoc, address: e.target.value })} />
            <button type="submit" className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }}>Tambah Lokasi</button>
          </form>
        </section>

        <section className="card stack-sm">
          <h2 className="card-title">Kelompok Usia</h2>
          {ageGroups.map((a) => (
            <div key={a.id} className="row-between card-warm" style={{ padding: '10px 12px' }}>
              <strong>{a.name}</strong>
              <span className="badge badge-neutral">{a.min_age_years}–{a.max_age_years} tahun</span>
            </div>
          ))}
        </section>
      </div>

      {/* Staff management */}
      <section className="card stack-sm">
        <h2 className="card-title">Akun Petugas &amp; Pencabutan Akses</h2>
        <form
          className="stack-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api('/api/staff', { method: 'POST', json: newStaff });
              setNewStaff({ full_name: '', email: '', password: '', role: 'TEACHER' });
              notify('Akun petugas baru dibuat.', 'success');
              await loadAll();
            } catch (err) {
              notify((err as Error).message, 'error');
            }
          }}
        >
          <div className="grid-2" style={{ gap: 8 }}>
            <input className="input" placeholder="Nama petugas" value={newStaff.full_name} onChange={(e) => setNewStaff({ ...newStaff, full_name: e.target.value })} required />
            <input className="input" type="email" placeholder="Email petugas" value={newStaff.email} onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })} required />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <input className="input" style={{ flex: 1, minWidth: 160 }} type="password" placeholder="Kata sandi awal (min. 8 karakter)" value={newStaff.password} onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })} required />
            <select className="select" style={{ maxWidth: 200 }} value={newStaff.role} onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}>
              <option value="TEACHER">Guru Sekolah Minggu</option>
              <option value="COORDINATOR">Koordinator</option>
              <option value="CHECKIN_STAFF">Petugas Check-in</option>
              <option value="ADMIN">Admin Gereja</option>
            </select>
            <button type="submit" className="btn btn-primary btn-sm" style={{ minHeight: 44 }}>Tambah Petugas</button>
          </div>
        </form>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Aksi</th></tr></thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.full_name}</strong></td>
                  <td>{s.email}</td>
                  <td>{s.roles.filter((r) => r.active === 1).map((r) => ROLE_LABELS[r.role] || r.role).join(', ') || 'Dicabut'}</td>
                  <td>
                    {s.id === user?.id ? (
                      <span className="badge badge-neutral">Akun Anda</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={async () => {
                          try {
                            await api(`/api/staff/${s.id}/revoke`, { method: 'POST' });
                            notify('Akses petugas dicabut & sesi aktif diakhiri.', 'info');
                            await loadAll();
                          } catch (err) {
                            notify((err as Error).message, 'error');
                          }
                        }}
                      >
                        Cabut Akses
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
