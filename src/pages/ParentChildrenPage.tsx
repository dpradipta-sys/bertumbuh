import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, QrCode, Shield, Trash2, UserPlus, CheckCircle2, HeartHandshake, Send } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import {
  ATTENDANCE_STATUS_LABELS,
  CHILD_STATUS_LABELS,
  CONSENT_LABELS,
  formatDateId,
  RESPONSE_TYPE_LABELS,
  todayJakartaInput,
} from '../lib/format';

interface ChildDetail {
  id: string;
  full_name: string;
  nickname: string;
  birth_date: string;
  status: string;
  allergies: string;
  support_needs: string;
  location_name: string | null;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  enrollment?: { class_id: string; class_name: string; room_name: string; service_time: string };
  guardians: Array<{ id: string; full_name: string; email: string; relation: string; status: string; is_primary: number }>;
  consents: Array<{ consent_type: string; granted: number }>;
  authorizedPickups: Array<{ id: string; full_name: string; relation: string; phone: string; verification_note: string }>;
  classHistory: Array<{ id: string; class_name: string; location_name: string; status: string; started_at: string; ended_at: string | null; transfer_reason: string }>;
}

interface ReportItem {
  id: string;
  meeting_date: string;
  theme_title: string;
  key_message: string;
  home_question: string;
  simple_activity: string;
  individual_note: string;
  attendance_status: string;
  class_name: string;
  responses: Array<{ id: string; response_type: string; content: string; author_name: string; prayer_visibility: string; created_at: string }>;
}

interface ObservationItem {
  id: string;
  author_source: 'TEACHER' | 'PARENT';
  author_name: string;
  observation_date: string;
  area_label: string;
  context: string;
  concrete_behavior: string;
  next_step: string;
  visibility: string;
}

export function ParentChildrenPage() {
  const { notify } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [children, setChildren] = useState<ChildDetail[]>([]);
  const [pendingInvites, setPendingInvites] = useState<Array<{ id: string; relation: string }>>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [classes, setClasses] = useState<Array<{ id: string; name: string; location_id: string }>>([]);
  const [meetings, setMeetings] = useState<Array<{ id: string; meeting_date: string; service_time: string; class_name: string }>>([]);
  const [areas, setAreas] = useState<Array<{ area_key: string; label: string }>>([]);
  const [loading, setLoading] = useState(true);

  const [selectedId, setSelectedId] = useState('');
  const [tab, setTab] = useState<'profil' | 'laporan' | 'perkembangan' | 'keamanan'>('profil');
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [observations, setObservations] = useState<ObservationItem[]>([]);

  // Registration modal
  const [showRegister, setShowRegister] = useState(searchParams.get('register') === '1');
  const [regForm, setRegForm] = useState({
    full_name: '',
    nickname: '',
    birth_date: '2020-05-10',
    primary_location_id: '',
    preferred_class_id: '',
    emergency_contact_name: '',
    emergency_contact_phone: '',
    emergency_contact_relation: 'Orang Tua',
    allergies: '',
    support_needs: '',
    pickup_name: '',
    pickup_relation: 'Ibu',
    pickup_phone: '',
    consent_data: true,
    consent_photo_internal: false,
    consent_photo_pub: false,
    consent_ext_notif: false,
  });

  // QR modal
  const [qrOpen, setQrOpen] = useState(false);
  const [qrMeetingId, setQrMeetingId] = useState('');
  const [qrChildIds, setQrChildIds] = useState<string[]>([]);
  const [qrResult, setQrResult] = useState<{ token: string; qrDataUrl: string; expiresAt: string } | null>(null);

  // Forms for pickup, guardian, parent observation, report response
  const [pickupForm, setPickupForm] = useState({ full_name: '', relation: '', phone: '', verification_note: '' });
  const [guardianForm, setGuardianForm] = useState({ invited_name: '', invited_email: '', invited_phone: '', relation: '' });
  const [obsForm, setObsForm] = useState({
    area_key: 'GRATITUDE',
    observation_date: todayJakartaInput(),
    context: '',
    concrete_behavior: '',
    next_step: '',
  });
  const [replyMap, setReplyMap] = useState<Record<string, { type: string; content: string; visibility: string }>>({});

  async function loadBase() {
    setLoading(true);
    try {
      const [chRes, locRes, clsRes, mtgRes, areaRes] = await Promise.all([
        api<{ children: ChildDetail[]; pendingInvites: Array<{ id: string; relation: string }> }>('/api/children'),
        api<{ locations: Array<{ id: string; name: string }> }>('/api/locations'),
        api<{ classes: Array<{ id: string; name: string; location_id: string }> }>('/api/classes'),
        api<{ meetings: Array<{ id: string; meeting_date: string; service_time: string; class_name: string }> }>('/api/meetings'),
        api<{ areas: Array<{ area_key: string; label: string }> }>('/api/observation-areas'),
      ]);
      setChildren(chRes.children);
      setPendingInvites(chRes.pendingInvites);
      setLocations(locRes.locations);
      setClasses(clsRes.classes);
      setMeetings(mtgRes.meetings);
      setAreas(areaRes.areas);
      if (mtgRes.meetings.length > 0 && !qrMeetingId) setQrMeetingId(mtgRes.meetings[0].id);
      if (locRes.locations.length > 0 && !regForm.primary_location_id) {
        setRegForm((prev) => ({ ...prev, primary_location_id: locRes.locations[0].id }));
      }
      const queryChild = searchParams.get('child');
      const nextId =
        queryChild && chRes.children.some((c) => c.id === queryChild)
          ? queryChild
          : selectedId && chRes.children.some((c) => c.id === selectedId)
            ? selectedId
            : chRes.children[0]?.id || '';
      setSelectedId(nextId);
      setQrChildIds(chRes.children.map((c) => c.id));
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function loadChildExtras(childId: string) {
    if (!childId) return;
    try {
      const [rRes, oRes] = await Promise.all([
        api<{ reports: ReportItem[] }>(`/api/children/${childId}/reports`),
        api<{ observations: ObservationItem[] }>(`/api/children/${childId}/observations`),
      ]);
      setReports(rRes.reports);
      setObservations(oRes.observations);
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  useEffect(() => {
    loadBase();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedId) loadChildExtras(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const selected = children.find((c) => c.id === selectedId) || null;

  async function handleRegister(saveAsDraft: boolean) {
    try {
      await api('/api/children', {
        method: 'POST',
        json: {
          full_name: regForm.full_name,
          nickname: regForm.nickname,
          birth_date: regForm.birth_date,
          primary_location_id: regForm.primary_location_id || null,
          preferred_class_id: regForm.preferred_class_id || null,
          emergency_contact_name: regForm.emergency_contact_name,
          emergency_contact_phone: regForm.emergency_contact_phone,
          emergency_contact_relation: regForm.emergency_contact_relation,
          allergies: regForm.allergies,
          support_needs: regForm.support_needs,
          save_as_draft: saveAsDraft,
          consents: {
            DATA_PROCESSING: regForm.consent_data,
            PHOTO_INTERNAL: regForm.consent_photo_internal,
            PHOTO_PUBLICATION: regForm.consent_photo_pub,
            EXTERNAL_NOTIFICATION: regForm.consent_ext_notif,
          },
          authorized_pickups: regForm.pickup_name
            ? [
                {
                  full_name: regForm.pickup_name,
                  relation: regForm.pickup_relation || 'Orang Tua',
                  phone: regForm.pickup_phone || regForm.emergency_contact_phone,
                },
              ]
            : [],
        },
      });
      notify(
        saveAsDraft
          ? 'Draf pendaftaran tersimpan. Anda dapat melanjutkannya kapan saja.'
          : 'Pendaftaran terkirim dan sedang menunggu verifikasi admin.',
        'success',
      );
      setShowRegister(false);
      setSearchParams({});
      await loadBase();
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  async function submitDraft(childId: string) {
    try {
      await api(`/api/children/${childId}`, { method: 'PATCH', json: { submit_draft: true } });
      notify('Pendaftaran dikirim untuk diverifikasi.', 'success');
      await loadBase();
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  async function generateQr() {
    if (!qrMeetingId || qrChildIds.length === 0) {
      notify('Pilih pertemuan dan minimal satu anak.', 'warning');
      return;
    }
    try {
      const res = await api<{ token: string; qrDataUrl: string; expiresAt: string }>(
        `/api/meetings/${qrMeetingId}/qr-token`,
        { method: 'POST', json: { child_ids: qrChildIds } },
      );
      setQrResult(res);
      notify('QR Check-in berhasil dibuat. Tidak ada data pribadi di dalam QR.', 'success');
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  async function toggleConsent(consentType: string, granted: boolean) {
    if (!selected) return;
    try {
      await api(`/api/children/${selected.id}/consents`, {
        method: 'PUT',
        json: { consent_type: consentType, granted },
      });
      notify('Persetujuan berhasil diperbarui.', 'success');
      await loadBase();
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  async function addPickup(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    try {
      await api(`/api/children/${selected.id}/pickups`, { method: 'POST', json: pickupForm });
      setPickupForm({ full_name: '', relation: '', phone: '', verification_note: '' });
      notify('Pihak penjemput ditambahkan.', 'success');
      await loadBase();
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  async function inviteGuardian(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    try {
      await api(`/api/children/${selected.id}/guardians`, { method: 'POST', json: guardianForm });
      setGuardianForm({ invited_name: '', invited_email: '', invited_phone: '', relation: '' });
      notify('Undangan wali dikirim. Akses baru aktif setelah diverifikasi admin.', 'success');
      await loadBase();
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  async function addHomeObservation(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    try {
      await api(`/api/children/${selected.id}/observations`, { method: 'POST', json: obsForm });
      setObsForm({ ...obsForm, context: '', concrete_behavior: '', next_step: '' });
      notify('Pengamatan dari rumah tersimpan untuk melengkapi pendampingan guru.', 'success');
      await loadChildExtras(selected.id);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  async function sendReportResponse(reportId: string) {
    const r = replyMap[reportId];
    if (!r || !r.content.trim()) return;
    try {
      await api(`/api/reports/${reportId}/responses`, {
        method: 'POST',
        json: {
          response_type: r.type || 'COMMENT',
          content: r.content,
          prayer_visibility: r.visibility || 'ASSIGNED_TEACHERS',
        },
      });
      setReplyMap((prev) => ({ ...prev, [reportId]: { type: 'COMMENT', content: '', visibility: 'ASSIGNED_TEACHERS' } }));
      notify('Tanggapan Anda telah dikirim kepada guru.', 'success');
      if (selected) await loadChildExtras(selected.id);
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  if (loading) return <div className="loading-block">Memuat data keluarga…</div>;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Anak Saya</h1>
          <p className="page-subtitle">Kelola data anak, QR check-in saudara sekaligus, persetujuan, dan laporan mingguan.</p>
        </div>
        <div className="row">
          {children.length > 0 && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => { setQrResult(null); setQrOpen(true); }}>
              <QrCode size={16} /> QR Check-in
            </button>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowRegister(true)}>
            <UserPlus size={16} /> Daftarkan Anak
          </button>
        </div>
      </div>

      {pendingInvites.length > 0 && (
        <div className="notice-box warn">
          Ada {pendingInvites.length} undangan wali yang masih menunggu verifikasi admin gereja. Data anak belum terbuka hingga proses verifikasi selesai.
        </div>
      )}

      {children.length === 0 ? (
        <div className="empty-state">
          <UserPlus size={30} color="var(--color-text-muted)" />
          <h3>Belum ada anak yang terdaftar</h3>
          <p style={{ fontSize: 14, marginBottom: 14 }}>Mulai dengan formulir singkat. Anda bisa menyimpan sebagai draf kapan saja.</p>
          <button type="button" className="btn btn-primary" onClick={() => setShowRegister(true)}>Daftar Anak Baru</button>
        </div>
      ) : (
        <>
          <div className="row" style={{ gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
            {children.map((ch) => (
              <button
                key={ch.id}
                type="button"
                className={`btn btn-sm ${selectedId === ch.id ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setSelectedId(ch.id)}
              >
                {ch.nickname}
                {ch.status !== 'ACTIVE' && (
                  <span style={{ opacity: 0.8, fontSize: 11 }}>
                    ({CHILD_STATUS_LABELS[ch.status]?.label || ch.status})
                  </span>
                )}
              </button>
            ))}
          </div>

          {selected && (
            <div className="stack">
              <div className="card">
                <div className="row-between">
                  <div>
                    <div className="row" style={{ gap: 8 }}>
                      <h2 className="font-serif" style={{ fontSize: 24 }}>{selected.full_name}</h2>
                      <span className={`badge ${CHILD_STATUS_LABELS[selected.status]?.badge || 'badge-neutral'}`}>
                        {CHILD_STATUS_LABELS[selected.status]?.label || selected.status}
                      </span>
                    </div>
                    <div className="card-meta" style={{ marginTop: 4 }}>
                      Panggilan: {selected.nickname} · Lahir: {formatDateId(selected.birth_date)} ·{' '}
                      {selected.enrollment ? `${selected.enrollment.class_name} (${selected.enrollment.room_name})` : 'Menunggu penempatan kelas'}
                    </div>
                  </div>
                  {selected.status === 'DRAFT' && (
                    <button type="button" className="btn btn-accent btn-sm" onClick={() => submitDraft(selected.id)}>
                      Kirim untuk Verifikasi
                    </button>
                  )}
                </div>
              </div>

              <div className="tabs">
                <button type="button" className={`tab ${tab === 'profil' ? 'active' : ''}`} onClick={() => setTab('profil')}>Profil &amp; Riwayat</button>
                <button type="button" className={`tab ${tab === 'laporan' ? 'active' : ''}`} onClick={() => setTab('laporan')}>Laporan ({reports.length})</button>
                <button type="button" className={`tab ${tab === 'perkembangan' ? 'active' : ''}`} onClick={() => setTab('perkembangan')}>Perkembangan Rohani</button>
                <button type="button" className={`tab ${tab === 'keamanan' ? 'active' : ''}`} onClick={() => setTab('keamanan')}>Wali, Penjemput &amp; Izin</button>
              </div>

              {tab === 'profil' && (
                <div className="grid-2">
                  <div className="card stack-sm">
                    <h3 className="card-title">Informasi Keselamatan &amp; Pendampingan</h3>
                    <div><strong>Lokasi:</strong> {selected.location_name || '-'}</div>
                    <div><strong>Kontak Darurat:</strong> {selected.emergency_contact_name || '-'} ({selected.emergency_contact_phone || '-'})</div>
                    <div><strong>Alergi:</strong> {selected.allergies || 'Tidak ada catatan alergi'}</div>
                    <div><strong>Kebutuhan Pendampingan:</strong> {selected.support_needs || 'Tidak ada catatan khusus'}</div>
                  </div>
                  <div className="card stack-sm">
                    <h3 className="card-title">Riwayat Kelas</h3>
                    {selected.classHistory.length === 0 ? (
                      <p className="card-meta">Belum ada riwayat penempatan kelas.</p>
                    ) : (
                      selected.classHistory.map((h) => (
                        <div key={h.id} className="card-warm" style={{ padding: '10px 12px' }}>
                          <div className="row-between">
                            <strong>{h.class_name}</strong>
                            <span className={`badge ${h.status === 'ACTIVE' ? 'badge-success' : 'badge-neutral'}`}>
                              {h.status === 'ACTIVE' ? 'Aktif' : 'Dipindahkan'}
                            </span>
                          </div>
                          <div className="card-meta">{h.location_name} · Mulai {formatDateId(h.started_at)}{h.ended_at ? ` s.d. ${formatDateId(h.ended_at)}` : ''}</div>
                          {h.transfer_reason && <div style={{ fontSize: 12.5, marginTop: 2 }}>{h.transfer_reason}</div>}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {tab === 'laporan' && (
                <div className="stack">
                  {reports.length === 0 ? (
                    <div className="empty-state">Belum ada laporan mingguan yang dikirim untuk {selected.nickname}.</div>
                  ) : (
                    reports.map((r) => {
                      const reply = replyMap[r.id] || { type: 'COMMENT', content: '', visibility: 'ASSIGNED_TEACHERS' };
                      const att = ATTENDANCE_STATUS_LABELS[r.attendance_status] || { label: r.attendance_status, badge: 'badge-neutral' };
                      return (
                        <div key={r.id} className="card stack-sm">
                          <div className="row-between">
                            <div className="row" style={{ gap: 8 }}>
                              <span className="badge badge-primary">{r.class_name}</span>
                              <span className={`badge ${att.badge}`}>{att.label}</span>
                            </div>
                            <span className="card-meta">{formatDateId(r.meeting_date)}</span>
                          </div>
                          <h3 className="font-serif" style={{ fontSize: 20 }}>{r.theme_title}</h3>
                          <p style={{ color: 'var(--color-text-secondary)' }}>{r.key_message}</p>
                          {(r.home_question || r.simple_activity) && (
                            <div className="grid-2" style={{ gap: 10 }}>
                              {r.home_question && (
                                <div className="card-warm" style={{ padding: 12 }}>
                                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-primary)' }}>Pertanyaan di Rumah</div>
                                  <div style={{ fontSize: 13.5, marginTop: 3 }}>{r.home_question}</div>
                                </div>
                              )}
                              {r.simple_activity && (
                                <div className="card-warm" style={{ padding: 12 }}>
                                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-accent)' }}>Aktivitas Sederhana</div>
                                  <div style={{ fontSize: 13.5, marginTop: 3 }}>{r.simple_activity}</div>
                                </div>
                              )}
                            </div>
                          )}
                          {r.individual_note && (
                            <div className="notice-box success">
                              <div><strong>Catatan untuk {selected.nickname}:</strong> {r.individual_note}</div>
                            </div>
                          )}

                          {r.responses.length > 0 && (
                            <div className="stack-sm" style={{ marginTop: 4 }}>
                              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-text-muted)' }}>Tanggapan Keluarga</div>
                              {r.responses.map((rsp) => (
                                <div key={rsp.id} className="card-warm" style={{ padding: '10px 12px' }}>
                                  <div className="row-between">
                                    <span className="badge badge-info">{RESPONSE_TYPE_LABELS[rsp.response_type] || rsp.response_type}</span>
                                    <span className="card-meta">{rsp.author_name}</span>
                                  </div>
                                  <div style={{ fontSize: 14, marginTop: 4 }}>{rsp.content}</div>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="divider" style={{ margin: '6px 0' }} />
                          <div className="stack-sm">
                            <div className="row">
                              <select
                                className="select"
                                style={{ maxWidth: 230, minHeight: 38 }}
                                value={reply.type}
                                onChange={(e) => setReplyMap((prev) => ({ ...prev, [r.id]: { ...reply, type: e.target.value } }))}
                              >
                                {Object.entries(RESPONSE_TYPE_LABELS).map(([k, v]) => (
                                  <option key={k} value={k}>{v}</option>
                                ))}
                              </select>
                              {reply.type === 'PRAYER_REQUEST' && (
                                <select
                                  className="select"
                                  style={{ maxWidth: 240, minHeight: 38 }}
                                  value={reply.visibility}
                                  onChange={(e) => setReplyMap((prev) => ({ ...prev, [r.id]: { ...reply, visibility: e.target.value } }))}
                                >
                                  <option value="ASSIGNED_TEACHERS">Guru Kelas Saja</option>
                                  <option value="TEACHERS_AND_COORDINATOR">Guru &amp; Koordinator</option>
                                  <option value="PRIVATE_PASTORAL">Privat Pastoral</option>
                                </select>
                              )}
                            </div>
                            <div className="row" style={{ alignItems: 'stretch' }}>
                              <input
                                className="input"
                                style={{ flex: 1, minHeight: 42 }}
                                value={reply.content}
                                onChange={(e) => setReplyMap((prev) => ({ ...prev, [r.id]: { ...reply, content: e.target.value } }))}
                                placeholder="Tulis tanggapan, pertanyaan, pengamatan dari rumah, atau pokok doa…"
                              />
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => sendReportResponse(r.id)}>
                                <Send size={15} /> Kirim
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {tab === 'perkembangan' && (
                <div className="stack">
                  <div className="notice-box info">
                    <HeartHandshake size={18} style={{ flexShrink: 0 }} />
                    <div>
                      Portofolio ini mencatat cerita pertumbuhan secara naratif dari dua sumber yang saling melengkapi: <strong>Guru</strong> dan <strong>Orang Tua</strong>. Tidak ada nilai angka atau ranking.
                    </div>
                  </div>

                  <form onSubmit={addHomeObservation} className="card stack-sm">
                    <h3 className="card-title">Bagikan Pengamatan dari Rumah</h3>
                    <div className="grid-2">
                      <div className="form-group">
                        <label className="form-label">Area Pengamatan</label>
                        <select className="select" value={obsForm.area_key} onChange={(e) => setObsForm({ ...obsForm, area_key: e.target.value })}>
                          {areas.map((a) => <option key={a.area_key} value={a.area_key}>{a.label}</option>)}
                        </select>
                      </div>
                      <div className="form-group">
                        <label className="form-label">Tanggal</label>
                        <input type="date" className="input" value={obsForm.observation_date} onChange={(e) => setObsForm({ ...obsForm, observation_date: e.target.value })} />
                      </div>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Konteks Kejadian</label>
                      <input className="input" value={obsForm.context} onChange={(e) => setObsForm({ ...obsForm, context: e.target.value })} placeholder="Contoh: Saat makan malam bersama keluarga" required />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Perilaku / Perkataan Konkret</label>
                      <textarea className="textarea" value={obsForm.concrete_behavior} onChange={(e) => setObsForm({ ...obsForm, concrete_behavior: e.target.value })} placeholder="Ceritakan hal konkret yang teramati…" required />
                    </div>
                    <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>Simpan Pengamatan Rumah</button>
                  </form>

                  <div className="stack-sm">
                    {observations.length === 0 ? (
                      <div className="empty-state">Belum ada catatan pengamatan yang dibagikan untuk {selected.nickname}.</div>
                    ) : (
                      observations.map((o) => (
                        <div key={o.id} className="card stack-sm">
                          <div className="row-between">
                            <div className="row" style={{ gap: 6 }}>
                              <span className={`badge ${o.author_source === 'TEACHER' ? 'badge-primary' : 'badge-accent'}`}>
                                {o.author_source === 'TEACHER' ? 'Dari Guru' : 'Dari Orang Tua'}
                              </span>
                              <span className="badge badge-neutral">{o.area_label}</span>
                            </div>
                            <span className="card-meta">{formatDateId(o.observation_date)}</span>
                          </div>
                          <div style={{ fontSize: 13.5, color: 'var(--color-text-muted)' }}>Konteks: {o.context}</div>
                          <p style={{ fontSize: 15 }}>{o.concrete_behavior}</p>
                          {o.next_step && (
                            <div style={{ fontSize: 13.5, color: 'var(--color-primary)' }}>
                              <strong>Langkah pendampingan:</strong> {o.next_step}
                            </div>
                          )}
                          <div className="card-meta">Dicatat oleh: {o.author_name}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {tab === 'keamanan' && (
                <div className="grid-2">
                  {/* Consents */}
                  <div className="card stack-sm">
                    <div className="row" style={{ gap: 6 }}>
                      <Shield size={18} color="var(--color-primary)" />
                      <h3 className="card-title" style={{ marginBottom: 0 }}>Persetujuan Data &amp; Foto</h3>
                    </div>
                    <p className="card-meta">Setiap persetujuan terpisah. Menolak publikasi foto tidak memengaruhi keikutsertaan anak.</p>
                    {Object.entries(CONSENT_LABELS).map(([key, info]) => {
                      const current = selected.consents.find((c) => c.consent_type === key)?.granted === 1;
                      return (
                        <label key={key} className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={current}
                            disabled={info.required && current}
                            onChange={(e) => toggleConsent(key, e.target.checked)}
                          />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                              {info.title} {info.required && <span className="badge badge-primary">Wajib</span>}
                            </div>
                            <div className="form-hint">{info.desc}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {/* Authorized pickups + Guardian invites */}
                  <div className="stack">
                    <div className="card stack-sm">
                      <h3 className="card-title">Pihak yang Diizinkan Menjemput</h3>
                      {selected.authorizedPickups.map((p) => (
                        <div key={p.id} className="row-between card-warm" style={{ padding: '10px 12px' }}>
                          <div>
                            <strong>{p.full_name}</strong> <span className="card-meta">({p.relation})</span>
                            <div className="card-meta">{p.phone} {p.verification_note ? `· ${p.verification_note}` : ''}</div>
                          </div>
                          {selected.authorizedPickups.length > 1 && (
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label="Hapus penjemput"
                              onClick={async () => {
                                await api(`/api/children/${selected.id}/pickups/${p.id}`, { method: 'DELETE' });
                                notify('Penjemput dihapus.', 'info');
                                await loadBase();
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      ))}
                      <form onSubmit={addPickup} className="stack-sm" style={{ marginTop: 6 }}>
                        <div className="grid-2" style={{ gap: 8 }}>
                          <input className="input" placeholder="Nama lengkap penjemput" value={pickupForm.full_name} onChange={(e) => setPickupForm({ ...pickupForm, full_name: e.target.value })} required />
                          <input className="input" placeholder="Hubungan (cth: Nenek)" value={pickupForm.relation} onChange={(e) => setPickupForm({ ...pickupForm, relation: e.target.value })} required />
                        </div>
                        <div className="row">
                          <input className="input" style={{ flex: 1 }} placeholder="No. HP" value={pickupForm.phone} onChange={(e) => setPickupForm({ ...pickupForm, phone: e.target.value })} required />
                          <button type="submit" className="btn btn-outline btn-sm"><Plus size={15} /> Tambah</button>
                        </div>
                      </form>
                    </div>

                    <div className="card stack-sm">
                      <h3 className="card-title">Orang Tua / Wali Terhubung</h3>
                      {selected.guardians.map((g) => (
                        <div key={g.id} className="row-between card-warm" style={{ padding: '10px 12px' }}>
                          <div>
                            <strong>{g.full_name}</strong> <span className="card-meta">({g.relation})</span>
                            <div className="card-meta">{g.email}</div>
                          </div>
                          <span className={`badge ${g.status === 'VERIFIED' ? 'badge-success' : g.status === 'PENDING_VERIFICATION' ? 'badge-warning' : 'badge-danger'}`}>
                            {g.status === 'VERIFIED' ? 'Terverifikasi' : g.status === 'PENDING_VERIFICATION' ? 'Menunggu Verifikasi' : 'Dicabut'}
                          </span>
                        </div>
                      ))}
                      <form onSubmit={inviteGuardian} className="stack-sm" style={{ marginTop: 6 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>Undang Wali Tambahan</div>
                        <div className="grid-2" style={{ gap: 8 }}>
                          <input className="input" placeholder="Nama wali" value={guardianForm.invited_name} onChange={(e) => setGuardianForm({ ...guardianForm, invited_name: e.target.value })} required />
                          <input className="input" placeholder="Hubungan (cth: Ayah/Tante)" value={guardianForm.relation} onChange={(e) => setGuardianForm({ ...guardianForm, relation: e.target.value })} required />
                        </div>
                        <input className="input" type="email" placeholder="Email wali yang diundang" value={guardianForm.invited_email} onChange={(e) => setGuardianForm({ ...guardianForm, invited_email: e.target.value })} required />
                        <button type="submit" className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }}>Kirim Undangan Wali</button>
                      </form>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Modal Register Child */}
      {showRegister && (
        <div className="modal-backdrop" onClick={() => setShowRegister(false)}>
          <div className="modal-panel stack-sm" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h2 className="font-serif" style={{ fontSize: 22 }}>Pendaftaran Anak Baru</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowRegister(false)}>Tutup</button>
            </div>
            <p className="card-meta">Formulir singkat. Anda dapat menyimpan draf dulu dan melengkapinya nanti.</p>

            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Nama Lengkap Anak *</label>
                <input className="input" value={regForm.full_name} onChange={(e) => setRegForm({ ...regForm, full_name: e.target.value })} placeholder="Nama sesuai akta" />
              </div>
              <div className="form-group">
                <label className="form-label">Nama Panggilan *</label>
                <input className="input" value={regForm.nickname} onChange={(e) => setRegForm({ ...regForm, nickname: e.target.value })} placeholder="Contoh: Mika" />
              </div>
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Tanggal Lahir *</label>
                <input type="date" className="input" value={regForm.birth_date} onChange={(e) => setRegForm({ ...regForm, birth_date: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Lokasi Ibadah</label>
                <select className="select" value={regForm.primary_location_id} onChange={(e) => setRegForm({ ...regForm, primary_location_id: e.target.value })}>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Kelas yang Diminati (Opsional)</label>
              <select className="select" value={regForm.preferred_class_id} onChange={(e) => setRegForm({ ...regForm, preferred_class_id: e.target.value })}>
                <option value="">Biarkan admin membantu menempatkan</option>
                {classes.filter((c) => !regForm.primary_location_id || c.location_id === regForm.primary_location_id).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Nama Kontak Darurat *</label>
                <input className="input" value={regForm.emergency_contact_name} onChange={(e) => setRegForm({ ...regForm, emergency_contact_name: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Telepon Kontak Darurat *</label>
                <input className="input" value={regForm.emergency_contact_phone} onChange={(e) => setRegForm({ ...regForm, emergency_contact_phone: e.target.value })} placeholder="0812-..." />
              </div>
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Pihak Diizinkan Menjemput *</label>
                <input className="input" value={regForm.pickup_name} onChange={(e) => setRegForm({ ...regForm, pickup_name: e.target.value })} placeholder="Nama penjemput utama" />
              </div>
              <div className="form-group">
                <label className="form-label">No. HP Penjemput</label>
                <input className="input" value={regForm.pickup_phone} onChange={(e) => setRegForm({ ...regForm, pickup_phone: e.target.value })} placeholder="0812-..." />
              </div>
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Alergi (Opsional)</label>
                <input className="input" value={regForm.allergies} onChange={(e) => setRegForm({ ...regForm, allergies: e.target.value })} placeholder="Contoh: Kacang tanah" />
              </div>
              <div className="form-group">
                <label className="form-label">Kebutuhan Pendampingan (Opsional)</label>
                <input className="input" value={regForm.support_needs} onChange={(e) => setRegForm({ ...regForm, support_needs: e.target.value })} placeholder="Boleh dikosongkan" />
              </div>
            </div>

            <div className="stack-sm">
              <label className="checkbox-row">
                <input type="checkbox" checked={regForm.consent_data} onChange={(e) => setRegForm({ ...regForm, consent_data: e.target.checked })} />
                <div><strong>Persetujuan pemrosesan data pelayanan *</strong><div className="form-hint">Diperlukan untuk keselamatan, absensi, dan komunikasi.</div></div>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={regForm.consent_photo_internal} onChange={(e) => setRegForm({ ...regForm, consent_photo_internal: e.target.checked })} />
                <div><strong>Dokumentasi foto internal (Opsional)</strong></div>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={regForm.consent_photo_pub} onChange={(e) => setRegForm({ ...regForm, consent_photo_pub: e.target.checked })} />
                <div><strong>Publikasi foto kegiatan (Opsional)</strong><div className="form-hint">Bukan syarat mengikuti Sekolah Minggu.</div></div>
              </label>
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => handleRegister(true)}>
                Simpan Draf
              </button>
              <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => handleRegister(false)}>
                Kirim Pendaftaran
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal QR Check-in */}
      {qrOpen && (
        <div className="modal-backdrop" onClick={() => setQrOpen(false)}>
          <div className="modal-panel stack-sm" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h2 className="font-serif" style={{ fontSize: 22 }}>QR Check-in Keluarga</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQrOpen(false)}>Tutup</button>
            </div>
            <div className="notice-box info">
              Kode QR hanya berisi token acak sementara untuk sesi ini—tidak memuat nama lengkap, telepon, atau data sensitif anak.
            </div>
            <div className="form-group">
              <label className="form-label">Pilih Pertemuan</label>
              <select className="select" value={qrMeetingId} onChange={(e) => setQrMeetingId(e.target.value)}>
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>{m.meeting_date} {m.service_time} — {m.class_name}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Pilih Anak (Bisa beberapa saudara sekaligus)</label>
              <div className="stack-sm">
                {children.map((ch) => (
                  <label key={ch.id} className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={qrChildIds.includes(ch.id)}
                      onChange={(e) =>
                        setQrChildIds((prev) =>
                          e.target.checked ? [...prev, ch.id] : prev.filter((id) => id !== ch.id),
                        )
                      }
                    />
                    <span><strong>{ch.nickname}</strong> — {ch.full_name}</span>
                  </label>
                ))}
              </div>
            </div>
            <button type="button" className="btn btn-primary" onClick={generateQr}>Buat Kode QR Sementara</button>

            {qrResult && (
              <div className="card-warm" style={{ textAlign: 'center', marginTop: 8 }}>
                <img src={qrResult.qrDataUrl} alt="Kode QR Check-in sementara" style={{ width: 220, height: 220, margin: '0 auto 10px', borderRadius: 12 }} />
                <div style={{ fontWeight: 700, fontSize: 13.5 }} className="row" >
                  <CheckCircle2 size={16} color="var(--color-success)" style={{ margin: '0 auto' }} />
                </div>
                <div className="mono-code" style={{ display: 'inline-block', marginTop: 4, userSelect: 'all' }}>{qrResult.token}</div>
                <div className="card-meta" style={{ marginTop: 6 }}>Tunjukkan QR ini kepada petugas di meja check-in.</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
