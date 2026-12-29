import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, Clock, Lock, LogOut, MessageCircle, Plus, Send, ShieldAlert } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { CONVERSATION_STATUS_LABELS, formatDateId, formatTimeId, ROLE_LABELS } from '../lib/format';

export function MessagesPage() {
  const { user, church, notify } = useAuth();
  const [searchParams] = useSearchParams();
  const [conversations, setConversations] = useState<Array<{ id: string; child_id: string; child_nickname: string; class_name: string; subject: string; status: string; assigned_teacher_name: string; last_message_at: string }>>([]);
  const [children, setChildren] = useState<Array<{ id: string; nickname: string }>>([]);
  const [selectedId, setSelectedId] = useState(searchParams.get('c') || '');
  const [messages, setMessages] = useState<Array<{ id: string; sender_user_id: string; sender_name: string; sender_role: string; body: string; message_kind: string; visibility: string; created_at: string }>>([]);
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<'FAMILY_AND_ASSIGNED' | 'INTERNAL_ONLY'>('FAMILY_AND_ASSIGNED');
  const [showNew, setShowNew] = useState(false);
  const [newForm, setNewForm] = useState({ child_id: '', subject: '', body: '', message_kind: 'TEXT' });
  const [error, setError] = useState('');

  const isStaff = user?.roleNames.some((r) => ['ADMIN', 'COORDINATOR', 'TEACHER'].includes(r));

  async function loadList() {
    try {
      const [cRes, chRes] = await Promise.all([
        api<{ conversations: typeof conversations }>('/api/conversations'),
        api<{ children: Array<{ id: string; nickname: string }> }>('/api/children'),
      ]);
      setConversations(cRes.conversations);
      setChildren(chRes.children);
      if (chRes.children.length > 0 && !newForm.child_id) {
        setNewForm((prev) => ({ ...prev, child_id: chRes.children[0].id }));
      }
      if (!selectedId && cRes.conversations.length > 0) {
        setSelectedId(cRes.conversations[0].id);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function loadThread(id: string) {
    if (!id) return;
    try {
      const res = await api<{ messages: typeof messages }>(`/api/conversations/${id}`);
      setMessages(res.messages);
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  useEffect(() => {
    loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedId) loadThread(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !body.trim()) return;
    try {
      await api(`/api/conversations/${selectedId}/messages`, {
        method: 'POST',
        json: { body, visibility: isStaff ? visibility : 'FAMILY_AND_ASSIGNED' },
      });
      setBody('');
      await loadThread(selectedId);
      await loadList();
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  async function startConversation(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await api<{ id: string }>('/api/conversations', { method: 'POST', json: newForm });
      setShowNew(false);
      setNewForm({ ...newForm, subject: '', body: '' });
      setSelectedId(res.id);
      notify('Percakapan baru berhasil dibuat.', 'success');
      await loadList();
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  if (error) return <div className="notice-box danger">{error}</div>;

  const activeConv = conversations.find((c) => c.id === selectedId);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Pesan Guru &amp; Keluarga</h1>
          <p className="page-subtitle">Percakapan resmi terkait anak dengan guru yang ditugaskan.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNew(true)}>
          <Plus size={16} /> Pesan Baru
        </button>
      </div>

      <div className="notice-box info">
        <Clock size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          Inbox ini tidak dipantau 24 jam. <strong>Jam layanan:</strong> {church.service_hours}. Perkiraan respons: {church.response_estimate}.<br />
          Untuk kebutuhan mendesak, hubungi <strong>{church.urgent_contact_name}: {church.urgent_contact_phone}</strong>.
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="stack-sm">
          {conversations.length === 0 ? (
            <div className="empty-state">
              <MessageCircle size={26} color="var(--color-text-muted)" />
              <h3>Belum ada percakapan</h3>
            </div>
          ) : (
            conversations.map((cv) => {
              const st = CONVERSATION_STATUS_LABELS[cv.status] || { label: cv.status, badge: 'badge-neutral' };
              return (
                <button
                  key={cv.id}
                  type="button"
                  className="card"
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    borderColor: selectedId === cv.id ? 'var(--color-primary)' : 'var(--color-border)',
                    background: selectedId === cv.id ? 'var(--color-primary-soft)' : 'var(--color-surface)',
                  }}
                  onClick={() => setSelectedId(cv.id)}
                >
                  <div className="row-between">
                    <strong>{cv.child_nickname}</strong>
                    <span className={`badge ${st.badge}`}>{st.label}</span>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 14, marginTop: 3 }}>{cv.subject}</div>
                  <div className="card-meta" style={{ marginTop: 2 }}>
                    {cv.class_name || 'Tanpa kelas'} · PIC: {cv.assigned_teacher_name || 'Menunggu penugasan'}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="card stack-sm" style={{ minHeight: 360, justifyContent: 'space-between' }}>
          {!activeConv ? (
            <div className="empty-state" style={{ margin: 'auto 0' }}>Pilih percakapan untuk membaca pesan.</div>
          ) : (
            <>
              <div>
                <div className="row-between">
                  <div>
                    <h2 style={{ fontSize: 17 }}>{activeConv.subject}</h2>
                    <div className="card-meta">Terkait: {activeConv.child_nickname} · {activeConv.class_name}</div>
                  </div>
                  {isStaff && (
                    <select
                      className="select"
                      style={{ width: 'auto', minHeight: 36, fontSize: 12.5 }}
                      value={activeConv.status}
                      onChange={async (e) => {
                        await api(`/api/conversations/${activeConv.id}`, { method: 'PATCH', json: { status: e.target.value } });
                        await loadList();
                      }}
                    >
                      <option value="UNREAD">Belum Dibaca</option>
                      <option value="READ">Dibaca</option>
                      <option value="NEEDS_FOLLOWUP">Perlu Tindak Lanjut</option>
                    </select>
                  )}
                </div>
                <div className="divider" />
                <div className="stack-sm" style={{ maxHeight: 340, overflowY: 'auto', padding: '4px 2px' }}>
                  {messages.map((m) => {
                    const isMine = m.sender_user_id === user?.id;
                    const bubbleClass =
                      m.visibility === 'INTERNAL_ONLY' ? 'internal' : isMine ? 'mine' : 'theirs';
                    return (
                      <div key={m.id} className={`message-bubble ${bubbleClass}`}>
                        <div style={{ fontSize: 11, opacity: 0.85, marginBottom: 3, fontWeight: 600 }}>
                          {m.visibility === 'INTERNAL_ONLY' && <><Lock size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />INTERNAL · </>}
                          {m.sender_name} · {formatTimeId(m.created_at)}
                        </div>
                        <div>{m.body}</div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={sendMessage} className="stack-sm" style={{ borderTop: '1px solid var(--color-border)', paddingTop: 12 }}>
                {isStaff && (
                  <select
                    className="select"
                    style={{ maxWidth: 260, minHeight: 36, fontSize: 12.5 }}
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as typeof visibility)}
                  >
                    <option value="FAMILY_AND_ASSIGNED">Terlihat oleh Orang Tua &amp; Guru</option>
                    <option value="INTERNAL_ONLY">Catatan Internal Tim (Tersembunyi dari Ortu)</option>
                  </select>
                )}
                <div className="row" style={{ alignItems: 'stretch' }}>
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Tulis balasan…"
                    required
                  />
                  <button type="submit" className="btn btn-primary">
                    <Send size={16} />
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {showNew && (
        <div className="modal-backdrop" onClick={() => setShowNew(false)}>
          <form onSubmit={startConversation} className="modal-panel stack-sm" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-serif" style={{ fontSize: 22 }}>Mulai Percakapan Baru</h2>
            <div className="form-group">
              <label className="form-label">Terkait Anak</label>
              <select className="select" value={newForm.child_id} onChange={(e) => setNewForm({ ...newForm, child_id: e.target.value })} required>
                {children.map((c) => <option key={c.id} value={c.id}>{c.nickname}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Jenis</label>
              <select className="select" value={newForm.message_kind} onChange={(e) => setNewForm({ ...newForm, message_kind: e.target.value })}>
                <option value="TEXT">Pesan Umum</option>
                <option value="PRAYER_REQUEST">Pokok Doa</option>
                <option value="FOLLOWUP">Ajukan Percakapan Lanjutan</option>
              </select>
            </div>
            <input className="input" placeholder="Subjek singkat" value={newForm.subject} onChange={(e) => setNewForm({ ...newForm, subject: e.target.value })} required />
            <textarea className="textarea" placeholder="Tulis pesan Anda…" value={newForm.body} onChange={(e) => setNewForm({ ...newForm, body: e.target.value })} required />
            <div className="row">
              <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setShowNew(false)}>Batal</button>
              <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>Kirim</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function NotificationsPage() {
  const { refreshSession, notify } = useAuth();
  const [items, setItems] = useState<Array<{ id: string; title: string; body: string; is_read: number; created_at: string }>>([]);

  async function loadAll() {
    const res = await api<{ notifications: typeof items }>('/api/notifications');
    setItems(res.notifications);
  }

  useEffect(() => {
    loadAll().catch((e) => notify((e as Error).message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Notifikasi Dalam Aplikasi</h1>
          <p className="page-subtitle">Kanal WhatsApp, Email, dan Push eksternal ditandai terpisah pada Pengaturan admin.</p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={async () => {
            await api('/api/notifications/read-all', { method: 'POST' });
            await loadAll();
            await refreshSession();
            notify('Semua notifikasi ditandai dibaca.', 'success');
          }}
        >
          <CheckCheck size={16} /> Tandai Semua Dibaca
        </button>
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          <Bell size={26} color="var(--color-text-muted)" />
          <h3>Belum ada notifikasi</h3>
        </div>
      ) : (
        <div className="stack-sm">
          {items.map((n) => (
            <div key={n.id} className={n.is_read ? 'card' : 'card-soft-primary'}>
              <div className="row-between">
                <strong>{n.title}</strong>
                <span className="card-meta">{formatDateId(n.created_at)}</span>
              </div>
              <p style={{ fontSize: 14, marginTop: 4, color: 'var(--color-text-secondary)' }}>{n.body}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AccountPage() {
  const { user, church, logout, notify } = useAuth();
  const navigate = useNavigate();
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });
  const [reqForm, setReqForm] = useState({ request_type: 'CORRECTION', details: '' });
  const [requests, setRequests] = useState<Array<{ id: string; request_type: string; details: string; status: string; created_at: string }>>([]);

  useEffect(() => {
    api<{ requests: typeof requests }>('/api/data-requests')
      .then((res) => setRequests(res.requests))
      .catch(() => undefined);
  }, []);

  async function changePw(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/api/auth/change-password', { method: 'POST', json: pwForm });
      setPwForm({ currentPassword: '', newPassword: '' });
      notify('Kata sandi berhasil diperbarui.', 'success');
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  async function submitDataReq(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/api/data-requests', { method: 'POST', json: reqForm });
      setReqForm({ request_type: 'CORRECTION', details: '' });
      notify('Permintaan koreksi/penghapusan data terkirim kepada admin gereja.', 'success');
      const res = await api<{ requests: typeof requests }>('/api/data-requests');
      setRequests(res.requests);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Akun &amp; Privasi</h1>
          <p className="page-subtitle">Informasi profil, keamanan akun, dan hak koreksi/penghapusan data keluarga.</p>
        </div>
        <button
          type="button"
          className="btn btn-danger btn-sm"
          onClick={async () => {
            await logout();
            navigate('/login');
          }}
        >
          <LogOut size={16} /> Keluar
        </button>
      </div>

      <div className="grid-2">
        <div className="card stack-sm">
          <h2 className="card-title">Profil Pengguna</h2>
          <div><strong>Nama:</strong> {user?.fullName}</div>
          <div><strong>Email:</strong> {user?.email}</div>
          <div><strong>Telepon:</strong> {user?.phone || '-'}</div>
          <div className="row" style={{ gap: 6 }}>
            {user?.roleNames.map((r) => (
              <span key={r} className="badge badge-primary">{ROLE_LABELS[r] || r}</span>
            ))}
          </div>
          <div className="divider" />
          <div className="card-meta">{church.data_policy_summary}</div>
        </div>

        <form onSubmit={changePw} className="card stack-sm">
          <h2 className="card-title">Ubah Kata Sandi</h2>
          <input type="password" className="input" placeholder="Kata sandi saat ini" value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} required />
          <input type="password" className="input" placeholder="Kata sandi baru (min. 8 karakter)" value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} required />
          <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>Simpan Kata Sandi</button>
        </form>
      </div>

      <div className="card stack-sm">
        <h2 className="card-title"><ShieldAlert size={18} style={{ verticalAlign: 'middle', marginRight: 6 }} /> Permintaan Koreksi / Penghapusan Data</h2>
        <form onSubmit={submitDataReq} className="stack-sm">
          <div className="row">
            <select className="select" style={{ maxWidth: 240 }} value={reqForm.request_type} onChange={(e) => setReqForm({ ...reqForm, request_type: e.target.value })}>
              <option value="CORRECTION">Koreksi Data</option>
              <option value="DELETION">Penghapusan Data</option>
              <option value="EXPORT">Salinan Data Keluarga</option>
            </select>
            <input className="input" style={{ flex: 1 }} placeholder="Jelaskan data yang ingin dikoreksi atau dihapus…" value={reqForm.details} onChange={(e) => setReqForm({ ...reqForm, details: e.target.value })} required />
            <button type="submit" className="btn btn-outline btn-sm">Ajukan</button>
          </div>
        </form>
        {requests.length > 0 && (
          <div className="stack-sm" style={{ marginTop: 6 }}>
            {requests.map((r) => (
              <div key={r.id} className="card-warm row-between" style={{ padding: '10px 12px' }}>
                <div>
                  <span className="badge badge-neutral" style={{ marginRight: 6 }}>{r.request_type}</span>
                  <span style={{ fontSize: 13.5 }}>{r.details}</span>
                </div>
                <span className="badge badge-info">{r.status}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
