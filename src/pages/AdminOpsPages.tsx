import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, GitMerge, Plus, UserCheck, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { CHILD_STATUS_LABELS, formatDateId, formatShortDate, todayJakartaInput } from '../lib/format';

export function AdminDashboardPage() {
  const { notify } = useAuth();
  const [summary, setSummary] = useState<{
    activeByLocation: Array<{ id: string; name: string; active_children: number }>;
    activeByClass: Array<{ id: string; name: string; location_name: string; age_group_name: string; active_children: number; teacher_count: number }>;
    attendanceTrend: Array<{ meeting_date: string; present_count: number; absent_count: number; excused_count: number }>;
    pendingRegistrations: number;
    pendingGuardians: number;
    newChildren30d: number;
    openFollowups: number;
    unfilledJournals: number;
    waitingConversations: number;
    homeParticipationCount: number;
    pendingContentReview: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ summary: typeof summary }>('/api/dashboard/admin')
      .then((res) => setSummary(res.summary))
      .catch((e) => notify((e as Error).message, 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading || !summary) return <div className="loading-block">Memuat ringkasan pelayanan…</div>;

  const maxTrend = Math.max(1, ...summary.attendanceTrend.map((t) => Number(t.present_count) || 0));

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Ringkasan Pelayanan</h1>
          <p className="page-subtitle">Pantauan lintas kelas dan lokasi sesuai kewenangan Anda.</p>
        </div>
        <div className="row">
          <Link to="/admin/children" className="btn btn-primary btn-sm">
            <UserCheck size={16} /> Verifikasi ({summary.pendingRegistrations + summary.pendingGuardians})
          </Link>
          <Link to="/checkin" className="btn btn-outline btn-sm">Meja Check-in</Link>
        </div>
      </div>

      <div className="grid-stats">
        <div className="stat-tile">
          <div className="stat-label">Pendaftaran Menunggu</div>
          <div className="stat-value">{summary.pendingRegistrations}</div>
          <div className="stat-hint">+{summary.pendingGuardians} wali menunggu</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Tindak Lanjut Anak</div>
          <div className="stat-value">{summary.openFollowups}</div>
          <div className="stat-hint">Ketidakhadiran berulang</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Jurnal Belum Diisi</div>
          <div className="stat-value">{summary.unfilledJournals}</div>
          <div className="stat-hint">Pertemuan s.d. hari ini</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Pesan Menunggu Respons</div>
          <div className="stat-value">{summary.waitingConversations}</div>
          <div className="stat-hint">{summary.pendingContentReview} materi perlu ditinjau</div>
        </div>
      </div>

      <div className="grid-2">
        <section className="card stack-sm">
          <h2 className="card-title">Tren Kehadiran Pertemuan</h2>
          {summary.attendanceTrend.length === 0 ? (
            <p className="card-meta">Belum ada data kehadiran tercatat.</p>
          ) : (
            <div className="mini-bars">
              {summary.attendanceTrend.map((t) => {
                const count = Number(t.present_count) || 0;
                const h = Math.max(8, Math.round((count / maxTrend) * 100));
                return (
                  <div key={t.meeting_date} className="mini-bar-col">
                    <span style={{ fontSize: 12, fontWeight: 700 }}>{count}</span>
                    <div className="mini-bar" style={{ height: `${h}%` }} title={`Hadir: ${count}, Tidak hadir: ${t.absent_count}`} />
                    <span className="mini-bar-label">{formatShortDate(t.meeting_date)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card stack-sm">
          <h2 className="card-title">Ringkasan Lokasi &amp; Aktivitas Rumah</h2>
          {summary.activeByLocation.map((loc) => (
            <div key={loc.id} className="row-between card-warm" style={{ padding: '10px 14px' }}>
              <strong>{loc.name}</strong>
              <span className="badge badge-primary">{loc.active_children} anak aktif</span>
            </div>
          ))}
          <div className="divider" style={{ margin: '6px 0' }} />
          <div className="row-between">
            <div>
              <strong style={{ fontSize: 14 }}>Partisipasi Bertumbuh di Rumah</strong>
              <div className="card-meta">Aktivitas keluarga bersama (bukan ukuran atau skor iman).</div>
            </div>
            <span className="badge badge-success">{summary.homeParticipationCount} kali dilakukan</span>
          </div>
          <div className="row-between">
            <span className="card-meta">Anak baru 30 hari terakhir</span>
            <strong>{summary.newChildren30d} anak</strong>
          </div>
        </section>
      </div>

      <section className="card stack-sm">
        <h2 className="card-title">Anak Aktif &amp; Cakupan Guru per Kelas</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Kelas</th>
                <th>Lokasi</th>
                <th>Kelompok Usia</th>
                <th>Anak Aktif</th>
                <th>Guru Aktif</th>
              </tr>
            </thead>
            <tbody>
              {summary.activeByClass.map((cl) => (
                <tr key={cl.id}>
                  <td><strong>{cl.name}</strong></td>
                  <td>{cl.location_name}</td>
                  <td>{cl.age_group_name}</td>
                  <td>{cl.active_children}</td>
                  <td>
                    <span className={`badge ${cl.teacher_count > 0 ? 'badge-success' : 'badge-warning'}`}>
                      {cl.teacher_count} guru
                    </span>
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

export function AdminChildrenPage() {
  const { user, notify } = useAuth();
  const isAdmin = user?.roleNames.includes('ADMIN');
  const [children, setChildren] = useState<Array<{ id: string; full_name: string; nickname: string; birth_date: string; status: string; location_name: string; enrollment?: { class_id: string; class_name: string } }>>([]);
  const [pendingGuardians, setPendingGuardians] = useState<Array<{ id: string; child_nickname: string; child_name: string; guardian_name: string; guardian_email: string; relation: string; created_at: string }>>([]);
  const [duplicates, setDuplicates] = useState<Array<{ reason: string; primary: { id: string; full_name: string; birth_date: string; status: string }; duplicate: { id: string; full_name: string; birth_date: string; status: string } }>>([]);
  const [classes, setClasses] = useState<Array<{ id: string; name: string; location_name: string }>>([]);
  const [selectedClassMap, setSelectedClassMap] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<'anak' | 'wali' | 'duplikat'>('anak');

  async function loadAll() {
    try {
      const [cRes, clRes, gRes] = await Promise.all([
        api<{ children: typeof children }>('/api/children'),
        api<{ classes: typeof classes }>('/api/classes'),
        api<{ pending: typeof pendingGuardians }>('/api/guardians/pending'),
      ]);
      setChildren(cRes.children);
      setClasses(clRes.classes);
      setPendingGuardians(gRes.pending);
      if (isAdmin) {
        const dRes = await api<{ duplicates: typeof duplicates }>('/api/duplicates');
        setDuplicates(dRes.duplicates);
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Anak &amp; Keluarga</h1>
          <p className="page-subtitle">Verifikasi pendaftaran, hubungan wali tambahan, penempatan/pemindahan kelas, dan tinjauan data ganda.</p>
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab ${tab === 'anak' ? 'active' : ''}`} onClick={() => setTab('anak')}>
          Data Anak ({children.length})
        </button>
        <button type="button" className={`tab ${tab === 'wali' ? 'active' : ''}`} onClick={() => setTab('wali')}>
          Verifikasi Wali ({pendingGuardians.length})
        </button>
        {isAdmin && (
          <button type="button" className={`tab ${tab === 'duplikat' ? 'active' : ''}`} onClick={() => setTab('duplikat')}>
            Potensi Ganda ({duplicates.length})
          </button>
        )}
      </div>

      {tab === 'anak' && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Anak</th>
                <th>Status</th>
                <th>Kelas Saat Ini</th>
                <th>Penempatan / Pemindahan</th>
              </tr>
            </thead>
            <tbody>
              {children.map((ch) => {
                const st = CHILD_STATUS_LABELS[ch.status] || { label: ch.status, badge: 'badge-neutral' };
                const pickedClass = selectedClassMap[ch.id] || ch.enrollment?.class_id || classes[0]?.id || '';
                return (
                  <tr key={ch.id}>
                    <td>
                      <strong>{ch.full_name}</strong>
                      <div className="card-meta">{ch.nickname} · {formatDateId(ch.birth_date)} · {ch.location_name || '-'}</div>
                    </td>
                    <td><span className={`badge ${st.badge}`}>{st.label}</span></td>
                    <td>{ch.enrollment?.class_name || <span className="card-meta">Belum ditempatkan</span>}</td>
                    <td>
                      <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        <select
                          className="select"
                          style={{ minWidth: 160, minHeight: 36, fontSize: 13 }}
                          value={pickedClass}
                          onChange={(e) => setSelectedClassMap((prev) => ({ ...prev, [ch.id]: e.target.value }))}
                        >
                          {classes.map((cl) => (
                            <option key={cl.id} value={cl.id}>{cl.name} ({cl.location_name})</option>
                          ))}
                        </select>
                        {ch.status === 'PENDING_VERIFICATION' ? (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={async () => {
                              await api(`/api/children/${ch.id}/verify`, {
                                method: 'POST',
                                json: { class_id: pickedClass, status: 'ACTIVE' },
                              });
                              notify(`${ch.nickname} diverifikasi & ditempatkan ke kelas.`, 'success');
                              await loadAll();
                            }}
                          >
                            Verifikasi
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={async () => {
                              await api(`/api/children/${ch.id}/transfer-class`, {
                                method: 'POST',
                                json: { new_class_id: pickedClass, reason: 'Pemindahan oleh pengurus' },
                              });
                              notify(`Kelas ${ch.nickname} dipindahkan (riwayat tersimpan).`, 'success');
                              await loadAll();
                            }}
                          >
                            Pindahkan
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'wali' && (
        <div className="stack-sm">
          {pendingGuardians.length === 0 ? (
            <div className="empty-state">Tidak ada undangan wali yang menunggu verifikasi.</div>
          ) : (
            pendingGuardians.map((g) => (
              <div key={g.id} className="card row-between">
                <div>
                  <strong>{g.guardian_name}</strong> <span className="card-meta">({g.relation})</span>
                  <div style={{ fontSize: 13.5 }}>Meminta akses sebagai wali untuk: <strong>{g.child_name}</strong></div>
                  <div className="card-meta">{g.guardian_email} · {formatDateId(g.created_at)}</div>
                </div>
                {isAdmin ? (
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={async () => {
                        await api(`/api/guardians/${g.id}/revoke`, { method: 'POST' });
                        notify('Permintaan wali ditolak/dicabut.', 'info');
                        await loadAll();
                      }}
                    >
                      Tolak
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={async () => {
                        await api(`/api/guardians/${g.id}/verify`, { method: 'POST' });
                        notify(`Wali ${g.guardian_name} diverifikasi.`, 'success');
                        await loadAll();
                      }}
                    >
                      <CheckCircle2 size={15} /> Verifikasi Wali
                    </button>
                  </div>
                ) : (
                  <span className="badge badge-warning">Perlu persetujuan Admin</span>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'duplikat' && isAdmin && (
        <div className="stack-sm">
          {duplicates.length === 0 ? (
            <div className="empty-state">Tidak ditemukan kemungkinan data anak ganda.</div>
          ) : (
            duplicates.map((pair) => (
              <div key={`${pair.primary.id}-${pair.duplicate.id}`} className="card stack-sm">
                <div className="row" style={{ gap: 6, color: 'var(--color-warning)', fontWeight: 700, fontSize: 13.5 }}>
                  <AlertTriangle size={16} /> {pair.reason}
                </div>
                <div className="grid-2" style={{ gap: 10 }}>
                  <div className="card-warm" style={{ padding: 12 }}>
                    <div className="badge badge-success" style={{ marginBottom: 4 }}>Data Utama</div>
                    <div><strong>{pair.primary.full_name}</strong></div>
                    <div className="card-meta">{formatDateId(pair.primary.birth_date)} · {CHILD_STATUS_LABELS[pair.primary.status]?.label || pair.primary.status}</div>
                  </div>
                  <div className="card-warm" style={{ padding: 12 }}>
                    <div className="badge badge-warning" style={{ marginBottom: 4 }}>Kemungkinan Duplikat</div>
                    <div><strong>{pair.duplicate.full_name}</strong></div>
                    <div className="card-meta">{formatDateId(pair.duplicate.birth_date)} · {CHILD_STATUS_LABELS[pair.duplicate.status]?.label || pair.duplicate.status}</div>
                  </div>
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={async () => {
                      await api('/api/duplicates/dismiss', { method: 'POST', json: { child_a_id: pair.primary.id, child_b_id: pair.duplicate.id } });
                      notify('Pasangan ditandai bukan duplikat.', 'info');
                      await loadAll();
                    }}
                  >
                    Bukan Duplikat
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={async () => {
                      await api('/api/duplicates/merge', { method: 'POST', json: { keep_child_id: pair.primary.id, merge_child_id: pair.duplicate.id } });
                      notify('Data berhasil digabungkan ke data utama.', 'success');
                      await loadAll();
                    }}
                  >
                    <GitMerge size={15} /> Gabungkan ke Data Utama
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function AdminClassesPage() {
  const { notify } = useAuth();
  const [classes, setClasses] = useState<Array<{ id: string; name: string; location_name: string; age_group_name: string; service_time: string; room_name: string; active_students_count: number; teachers: Array<{ id: string; user_id: string; full_name: string; role_label: string }> }>>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [ageGroups, setAgeGroups] = useState<Array<{ id: string; name: string }>>([]);
  const [schoolYears, setSchoolYears] = useState<Array<{ id: string; name: string }>>([]);
  const [staff, setStaff] = useState<Array<{ id: string; full_name: string }>>([]);
  const [meetings, setMeetings] = useState<Array<{ id: string; meeting_date: string; service_time: string; class_name: string; topic_title: string; status: string; present_count: number }>>([]);
  const [curricula, setCurricula] = useState<Array<{ id: string; title: string }>>([]);

  const [classForm, setClassForm] = useState({ name: '', location_id: '', age_group_id: '', school_year_id: '', room_name: '', service_time: '08:00' });
  const [meetingForm, setMeetingForm] = useState({ class_id: '', curriculum_id: '', meeting_date: todayJakartaInput(), service_time: '08:00', topic_title: '' });
  const [assignTeacherMap, setAssignTeacherMap] = useState<Record<string, string>>({});

  async function loadAll() {
    const [clRes, lRes, aRes, sRes, stRes, mRes, cuRes] = await Promise.all([
      api<{ classes: typeof classes }>('/api/classes'),
      api<{ locations: typeof locations }>('/api/locations'),
      api<{ ageGroups: typeof ageGroups }>('/api/age-groups'),
      api<{ schoolYears: typeof schoolYears }>('/api/school-years'),
      api<{ staff: typeof staff }>('/api/staff'),
      api<{ meetings: typeof meetings }>('/api/meetings'),
      api<{ curricula: typeof curricula }>('/api/curricula'),
    ]);
    setClasses(clRes.classes);
    setLocations(lRes.locations);
    setAgeGroups(aRes.ageGroups);
    setSchoolYears(sRes.schoolYears);
    setStaff(stRes.staff);
    setMeetings(mRes.meetings);
    setCurricula(cuRes.curricula);
    setClassForm((p) => ({
      ...p,
      location_id: p.location_id || lRes.locations[0]?.id || '',
      age_group_id: p.age_group_id || aRes.ageGroups[0]?.id || '',
      school_year_id: p.school_year_id || sRes.schoolYears[0]?.id || '',
    }));
    setMeetingForm((p) => ({ ...p, class_id: p.class_id || clRes.classes[0]?.id || '' }));
  }

  useEffect(() => {
    loadAll().catch((e) => notify((e as Error).message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Kelas, Guru &amp; Jadwal Pertemuan</h1>
          <p className="page-subtitle">Atur pembagian kelas lintas lokasi, penugasan guru, dan jadwal ibadah anak.</p>
        </div>
      </div>

      <div className="grid-2">
        <form
          className="card stack-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api('/api/classes', { method: 'POST', json: classForm });
              setClassForm((p) => ({ ...p, name: '', room_name: '' }));
              notify('Kelas baru berhasil ditambahkan.', 'success');
              await loadAll();
            } catch (err) {
              notify((err as Error).message, 'error');
            }
          }}
        >
          <h2 className="card-title"><Plus size={16} style={{ verticalAlign: 'middle' }} /> Tambah Kelas</h2>
          <input className="input" placeholder="Nama kelas (cth: Cahaya Pagi B)" value={classForm.name} onChange={(e) => setClassForm({ ...classForm, name: e.target.value })} required />
          <div className="grid-2" style={{ gap: 8 }}>
            <select className="select" value={classForm.location_id} onChange={(e) => setClassForm({ ...classForm, location_id: e.target.value })}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <select className="select" value={classForm.age_group_id} onChange={(e) => setClassForm({ ...classForm, age_group_id: e.target.value })}>
              {ageGroups.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <div className="grid-2" style={{ gap: 8 }}>
            <input className="input" placeholder="Ruangan" value={classForm.room_name} onChange={(e) => setClassForm({ ...classForm, room_name: e.target.value })} />
            <input className="input" placeholder="Jam (08:00)" value={classForm.service_time} onChange={(e) => setClassForm({ ...classForm, service_time: e.target.value })} />
          </div>
          <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>Simpan Kelas</button>
        </form>

        <form
          className="card stack-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api('/api/meetings', { method: 'POST', json: { ...meetingForm, curriculum_id: meetingForm.curriculum_id || null } });
              setMeetingForm((p) => ({ ...p, topic_title: '' }));
              notify('Jadwal pertemuan berhasil dibuat.', 'success');
              await loadAll();
            } catch (err) {
              notify((err as Error).message, 'error');
            }
          }}
        >
          <h2 className="card-title"><Plus size={16} style={{ verticalAlign: 'middle' }} /> Jadwalkan Pertemuan</h2>
          <select className="select" value={meetingForm.class_id} onChange={(e) => setMeetingForm({ ...meetingForm, class_id: e.target.value })}>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.location_name})</option>)}
          </select>
          <div className="grid-2" style={{ gap: 8 }}>
            <input type="date" className="input" value={meetingForm.meeting_date} onChange={(e) => setMeetingForm({ ...meetingForm, meeting_date: e.target.value })} required />
            <input className="input" value={meetingForm.service_time} onChange={(e) => setMeetingForm({ ...meetingForm, service_time: e.target.value })} placeholder="08:00" required />
          </div>
          <input className="input" placeholder="Tema pertemuan" value={meetingForm.topic_title} onChange={(e) => setMeetingForm({ ...meetingForm, topic_title: e.target.value })} />
          <select className="select" value={meetingForm.curriculum_id} onChange={(e) => setMeetingForm({ ...meetingForm, curriculum_id: e.target.value })}>
            <option value="">Kurikulum (opsional)</option>
            {curricula.map((cu) => <option key={cu.id} value={cu.id}>{cu.title}</option>)}
          </select>
          <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>Buat Jadwal</button>
        </form>
      </div>

      <section className="stack-sm">
        <h2 style={{ fontSize: 18 }}>Daftar Kelas &amp; Penugasan Guru</h2>
        <div className="grid-2">
          {classes.map((cl) => (
            <div key={cl.id} className="card stack-sm">
              <div className="row-between">
                <div>
                  <strong>{cl.name}</strong>
                  <div className="card-meta">{cl.location_name} · {cl.age_group_name} · {cl.service_time} WIB</div>
                </div>
                <span className="badge badge-primary"><Users size={12} /> {cl.active_students_count}</span>
              </div>
              <div className="row" style={{ gap: 6 }}>
                {cl.teachers.length === 0 ? (
                  <span className="card-meta">Belum ada guru ditugaskan</span>
                ) : (
                  cl.teachers.map((t) => (
                    <span key={t.id} className="badge badge-success">
                      {t.full_name}
                      <button
                        type="button"
                        style={{ background: 'none', border: 'none', cursor: 'pointer', marginLeft: 4, fontWeight: 700, color: 'inherit' }}
                        onClick={async () => {
                          await api(`/api/classes/${cl.id}/teachers/${t.user_id}`, { method: 'DELETE' });
                          notify('Penugasan guru dicabut dari kelas.', 'info');
                          await loadAll();
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <select
                  className="select"
                  style={{ flex: 1, minHeight: 36, fontSize: 13 }}
                  value={assignTeacherMap[cl.id] || staff[0]?.id || ''}
                  onChange={(e) => setAssignTeacherMap((prev) => ({ ...prev, [cl.id]: e.target.value }))}
                >
                  {staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                </select>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={async () => {
                    const uid = assignTeacherMap[cl.id] || staff[0]?.id;
                    if (!uid) return;
                    await api(`/api/classes/${cl.id}/teachers`, { method: 'POST', json: { user_id: uid, role_label: 'LEAD' } });
                    notify('Guru berhasil ditugaskan.', 'success');
                    await loadAll();
                  }}
                >
                  Tugaskan
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
