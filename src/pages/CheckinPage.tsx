import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, QrCode, Search, ShieldCheck, UserPlus } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ATTENDANCE_STATUS_LABELS, formatDateId, formatTimeId } from '../lib/format';

interface MeetingSummary {
  id: string;
  class_id: string;
  class_name: string;
  location_name: string;
  meeting_date: string;
  service_time: string;
  topic_title: string;
  present_count: number;
  enrolled_count: number;
}

interface RosterItem {
  child_id: string;
  full_name: string;
  nickname: string;
  allergies: string;
  is_guest: number;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  attendance_id: string | null;
  status: string;
  check_in_method: string | null;
  checked_in_at: string | null;
  checked_out_at: string | null;
  pickup_person_name: string;
  authorizedPickups: Array<{ id: string; full_name: string; relation: string; phone: string }>;
  corrections: Array<{ id: string; previous_status: string; new_status: string; reason: string; corrected_by_name: string; corrected_at: string }>;
}

export function CheckinPage() {
  const { notify } = useAuth();
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedMeetingId, setSelectedMeetingId] = useState('');
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [search, setSearch] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [selectedSiblings, setSelectedSiblings] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Checkout modal
  const [checkoutTarget, setCheckoutTarget] = useState<RosterItem | null>(null);
  const [pickupId, setPickupId] = useState('');

  // Correction modal
  const [correctTarget, setCorrectTarget] = useState<RosterItem | null>(null);
  const [correctStatus, setCorrectStatus] = useState<'PRESENT' | 'EXCUSED' | 'ABSENT' | 'NOT_ARRIVED'>('EXCUSED');
  const [correctReason, setCorrectReason] = useState('');

  // Guest quick registration modal
  const [showGuest, setShowGuest] = useState(false);
  const [guestForm, setGuestForm] = useState({
    full_name: '',
    nickname: '',
    birth_date: '2019-06-15',
    parent_name: '',
    parent_phone: '',
    allergies: '',
  });

  async function loadMeetings() {
    setLoading(true);
    try {
      const [mRes, lRes] = await Promise.all([
        api<{ meetings: MeetingSummary[] }>('/api/meetings'),
        api<{ locations: Array<{ id: string; name: string }> }>('/api/locations'),
      ]);
      setMeetings(mRes.meetings);
      setLocations(lRes.locations);
      if (mRes.meetings.length > 0 && !selectedMeetingId) {
        setSelectedMeetingId(mRes.meetings[0].id);
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function loadRoster(meetingId: string) {
    if (!meetingId) return;
    try {
      const res = await api<{ roster: RosterItem[] }>(`/api/meetings/${meetingId}/attendance`);
      setRoster(res.roster);
      setSelectedSiblings([]);
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  useEffect(() => {
    loadMeetings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedMeetingId) loadRoster(selectedMeetingId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMeetingId]);

  async function submitQr(e: React.FormEvent) {
    e.preventDefault();
    if (!qrInput.trim()) return;
    setBusy(true);
    try {
      const res = await api<{ checkedIn: Array<{ nickname: string; alreadyPresent: boolean }> }>(
        '/api/attendance/checkin-qr',
        { method: 'POST', json: { token: qrInput.trim() } },
      );
      const summary = res.checkedIn
        .map((c) => `${c.nickname}${c.alreadyPresent ? ' (sudah hadir)' : ' (hadir)'}`)
        .join(', ');
      notify(`QR berhasil diverifikasi: ${summary}`, 'success');
      setQrInput('');
      await loadRoster(selectedMeetingId);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function markAttendance(childIds: string[], status: 'PRESENT' | 'EXCUSED' | 'ABSENT' | 'NOT_ARRIVED', method: 'SEARCH' | 'MANUAL', correctionReason?: string) {
    if (!selectedMeetingId || childIds.length === 0) return;
    setBusy(true);
    try {
      const res = await api<{ results: Array<{ duplicatePrevented: boolean; followupFlagged?: boolean }> }>(
        `/api/meetings/${selectedMeetingId}/attendance`,
        { method: 'POST', json: { child_ids: childIds, status, method, correction_reason: correctionReason } },
      );
      const dups = res.results.filter((r) => r.duplicatePrevented).length;
      const flagged = res.results.some((r) => r.followupFlagged);
      if (dups === res.results.length && dups > 0) {
        notify('Anak sudah tercatat hadir sebelumnya (absensi ganda dicegah).', 'warning');
      } else {
        notify(
          flagged
            ? 'Absensi tersimpan. Sistem menandai daftar tindak lanjut hangat untuk keluarga.'
            : 'Status absensi berhasil dikonfirmasi server.',
          'success',
        );
      }
      await loadRoster(selectedMeetingId);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function submitCheckout() {
    if (!checkoutTarget || !pickupId) {
      notify('Pilih penjemput yang terverifikasi terlebih dahulu.', 'warning');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ pickupPersonName: string }>(`/api/meetings/${selectedMeetingId}/checkout`, {
        method: 'POST',
        json: { child_id: checkoutTarget.child_id, pickup_person_id: pickupId },
      });
      notify(`Check-out ${checkoutTarget.nickname} berhasil. Dijemput oleh ${res.pickupPersonName}.`, 'success');
      setCheckoutTarget(null);
      setPickupId('');
      await loadRoster(selectedMeetingId);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function registerGuest(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api<{ child: { id: string; nickname: string } }>('/api/children', {
        method: 'POST',
        json: {
          ...guestForm,
          primary_location_id: locations[0]?.id || null,
          is_guest: true,
          emergency_contact_name: guestForm.parent_name,
          emergency_contact_phone: guestForm.parent_phone,
          consents: { DATA_PROCESSING: true },
          authorized_pickups: [
            { full_name: guestForm.parent_name, relation: 'Orang Tua/Wali Tamu', phone: guestForm.parent_phone },
          ],
        },
      });
      await api(`/api/meetings/${selectedMeetingId}/attendance`, {
        method: 'POST',
        json: { child_ids: [res.child.id], status: 'PRESENT', method: 'MANUAL', is_guest: true },
      });
      notify(`Anak tamu ${res.child.nickname} berhasil didaftarkan & check-in.`, 'success');
      setShowGuest(false);
      setGuestForm({ full_name: '', nickname: '', birth_date: '2019-06-15', parent_name: '', parent_phone: '', allergies: '' });
      await loadRoster(selectedMeetingId);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const filtered = roster.filter(
    (r) =>
      r.full_name.toLowerCase().includes(search.toLowerCase()) ||
      r.nickname.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Check-in, Absensi &amp; Check-out</h1>
          <p className="page-subtitle">Akses keselamatan minimum untuk proses kedatangan dan penjemputan terverifikasi.</p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowGuest(true)} disabled={!selectedMeetingId}>
          <UserPlus size={16} /> Kunjungan Pertama / Tamu
        </button>
      </div>

      {/* QR Token Verify Bar */}
      <form onSubmit={submitQr} className="card-soft-primary stack-sm">
        <div className="row" style={{ gap: 8 }}>
          <QrCode size={19} color="var(--color-primary)" />
          <strong>Check-in dengan Token QR Orang Tua</strong>
        </div>
        <div className="row" style={{ alignItems: 'stretch' }}>
          <input
            className="input"
            style={{ flex: 1 }}
            value={qrInput}
            onChange={(e) => setQrInput(e.target.value)}
            placeholder="Tempel / pindai kode token QR (mis. BTB-...)"
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Verifikasi QR
          </button>
        </div>
      </form>

      {loading ? (
        <div className="loading-block">Memuat daftar pertemuan…</div>
      ) : (
        <>
          <div className="grid-2">
            <div className="form-group">
              <label className="form-label">Pilih Pertemuan</label>
              <select className="select" value={selectedMeetingId} onChange={(e) => setSelectedMeetingId(e.target.value)}>
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatDateId(m.meeting_date)} ({m.service_time}) — {m.class_name} · {m.location_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Cari Nama Anak</label>
              <div style={{ position: 'relative' }}>
                <Search size={17} style={{ position: 'absolute', left: 12, top: 13, color: 'var(--color-text-muted)' }} />
                <input
                  className="input"
                  style={{ paddingLeft: 38 }}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Ketik nama lengkap atau panggilan…"
                />
              </div>
            </div>
          </div>

          {selectedSiblings.length > 0 && (
            <div className="notice-box info row-between">
              <span><strong>{selectedSiblings.length} anak</strong> dipilih untuk check-in bersama.</span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => markAttendance(selectedSiblings, 'PRESENT', 'SEARCH')}
              >
                <CheckCircle2 size={15} /> Check-in Sekaligus
              </button>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="empty-state">Tidak ada anak dalam daftar pertemuan ini.</div>
          ) : (
            <div className="stack-sm">
              {filtered.map((item) => {
                const st = ATTENDANCE_STATUS_LABELS[item.status] || { label: item.status, badge: 'badge-neutral' };
                return (
                  <div key={item.child_id} className="card stack-sm">
                    <div className="row-between">
                      <div className="row" style={{ gap: 10 }}>
                        {item.status === 'NOT_ARRIVED' && (
                          <input
                            type="checkbox"
                            style={{ width: 19, height: 19, accentColor: 'var(--color-primary)' }}
                            checked={selectedSiblings.includes(item.child_id)}
                            onChange={(e) =>
                              setSelectedSiblings((prev) =>
                                e.target.checked ? [...prev, item.child_id] : prev.filter((id) => id !== item.child_id),
                              )
                            }
                            aria-label={`Pilih ${item.nickname}`}
                          />
                        )}
                        <div>
                          <div className="row" style={{ gap: 6 }}>
                            <strong style={{ fontSize: 16 }}>{item.full_name}</strong>
                            <span className={`badge ${st.badge}`}>{st.label}</span>
                            {item.is_guest === 1 && <span className="badge badge-info">Tamu</span>}
                          </div>
                          <div className="card-meta">
                            Darurat: {item.emergency_contact_name || '-'} ({item.emergency_contact_phone || '-'})
                            {item.checked_in_at && ` · Masuk ${formatTimeId(item.checked_in_at)}`}
                            {item.checked_out_at && ` · Pulang ${formatTimeId(item.checked_out_at)}`}
                          </div>
                        </div>
                      </div>

                      <div className="row" style={{ gap: 6 }}>
                        {item.status !== 'PRESENT' && item.status !== 'CHECKED_OUT' && (
                          <>
                            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => markAttendance([item.child_id], 'PRESENT', search ? 'SEARCH' : 'MANUAL')}>
                              Hadir
                            </button>
                            <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => markAttendance([item.child_id], 'EXCUSED', 'MANUAL')}>
                              Izin
                            </button>
                            <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => markAttendance([item.child_id], 'ABSENT', 'MANUAL')}>
                              Tidak Hadir
                            </button>
                          </>
                        )}
                        {item.status === 'PRESENT' && (
                          <button
                            type="button"
                            className="btn btn-accent btn-sm"
                            onClick={() => {
                              setCheckoutTarget(item);
                              setPickupId(item.authorizedPickups[0]?.id || '');
                            }}
                          >
                            <ShieldCheck size={15} /> Check-out
                          </button>
                        )}
                        {item.attendance_id && item.status !== 'CHECKED_OUT' && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setCorrectTarget(item);
                              setCorrectStatus('EXCUSED');
                              setCorrectReason('');
                            }}
                          >
                            Koreksi
                          </button>
                        )}
                      </div>
                    </div>

                    {item.allergies && (
                      <div className="notice-box warn" style={{ padding: '8px 12px' }}>
                        <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                        <span><strong>Perhatian Alergi:</strong> {item.allergies}</span>
                      </div>
                    )}

                    {item.pickup_person_name && (
                      <div style={{ fontSize: 13, color: 'var(--color-primary)' }}>
                        Dijemput (terverifikasi): <strong>{item.pickup_person_name}</strong>
                      </div>
                    )}

                    {item.corrections.length > 0 && (
                      <div className="card-meta">
                        Riwayat koreksi: {item.corrections[0].reason} (oleh {item.corrections[0].corrected_by_name})
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Checkout Verification Modal */}
      {checkoutTarget && (
        <div className="modal-backdrop" onClick={() => setCheckoutTarget(null)}>
          <div className="modal-panel stack-sm" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-serif" style={{ fontSize: 22 }}>Verifikasi Penjemput — {checkoutTarget.nickname}</h2>
            <p className="card-meta">Demi keselamatan anak, check-out hanya diperbolehkan kepada pihak yang terdaftar dan diizinkan oleh orang tua.</p>
            {checkoutTarget.authorizedPickups.length === 0 ? (
              <div className="notice-box danger">Belum ada daftar penjemput yang terdaftar. Hubungi orang tua melalui kontak darurat.</div>
            ) : (
              <div className="stack-sm">
                {checkoutTarget.authorizedPickups.map((p) => (
                  <label key={p.id} className="checkbox-row">
                    <input
                      type="radio"
                      name="pickup"
                      checked={pickupId === p.id}
                      onChange={() => setPickupId(p.id)}
                      style={{ marginTop: 4 }}
                    />
                    <div>
                      <strong>{p.full_name}</strong> ({p.relation})
                      <div className="form-hint">{p.phone}</div>
                    </div>
                  </label>
                ))}
              </div>
            )}
            <div className="row" style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setCheckoutTarget(null)}>Batal</button>
              <button type="button" className="btn btn-accent" style={{ flex: 1 }} disabled={!pickupId || busy} onClick={submitCheckout}>
                Konfirmasi Check-out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Attendance Correction Modal */}
      {correctTarget && (
        <div className="modal-backdrop" onClick={() => setCorrectTarget(null)}>
          <div className="modal-panel stack-sm" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-serif" style={{ fontSize: 22 }}>Koreksi Absensi — {correctTarget.nickname}</h2>
            <div className="form-group">
              <label className="form-label">Status Baru</label>
              <select className="select" value={correctStatus} onChange={(e) => setCorrectStatus(e.target.value as typeof correctStatus)}>
                <option value="PRESENT">Hadir</option>
                <option value="EXCUSED">Izin</option>
                <option value="ABSENT">Tidak Hadir</option>
                <option value="NOT_ARRIVED">Belum Hadir</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Alasan Koreksi *</label>
              <input className="input" value={correctReason} onChange={(e) => setCorrectReason(e.target.value)} placeholder="Contoh: Salah tekan nama pada daftar" />
            </div>
            <div className="row">
              <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setCorrectTarget(null)}>Batal</button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={!correctReason.trim() || busy}
                onClick={async () => {
                  await markAttendance([correctTarget.child_id], correctStatus, 'MANUAL', correctReason);
                  setCorrectTarget(null);
                }}
              >
                Simpan Koreksi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* First-visit Guest Modal */}
      {showGuest && (
        <div className="modal-backdrop" onClick={() => setShowGuest(false)}>
          <form onSubmit={registerGuest} className="modal-panel stack-sm" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-serif" style={{ fontSize: 22 }}>Kunjungan Pertama (Data Minimum)</h2>
            <div className="grid-2" style={{ gap: 8 }}>
              <input className="input" placeholder="Nama lengkap anak *" value={guestForm.full_name} onChange={(e) => setGuestForm({ ...guestForm, full_name: e.target.value })} required />
              <input className="input" placeholder="Nama panggilan *" value={guestForm.nickname} onChange={(e) => setGuestForm({ ...guestForm, nickname: e.target.value })} required />
            </div>
            <input type="date" className="input" value={guestForm.birth_date} onChange={(e) => setGuestForm({ ...guestForm, birth_date: e.target.value })} required />
            <div className="grid-2" style={{ gap: 8 }}>
              <input className="input" placeholder="Nama orang tua/wali *" value={guestForm.parent_name} onChange={(e) => setGuestForm({ ...guestForm, parent_name: e.target.value })} required />
              <input className="input" placeholder="Nomor kontak *" value={guestForm.parent_phone} onChange={(e) => setGuestForm({ ...guestForm, parent_phone: e.target.value })} required />
            </div>
            <input className="input" placeholder="Alergi penting (opsional)" value={guestForm.allergies} onChange={(e) => setGuestForm({ ...guestForm, allergies: e.target.value })} />
            <div className="row">
              <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setShowGuest(false)}>Batal</button>
              <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={busy}>Daftarkan &amp; Check-in</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
