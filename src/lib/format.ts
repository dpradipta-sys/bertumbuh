export function formatDateId(iso: string | null | undefined, tz = 'Asia/Jakarta'): string {
  if (!iso) return '-';
  const dateStr = iso.length === 10 ? `${iso}T00:00:00+07:00` : iso;
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: tz,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(dt);
}

export function formatShortDate(iso: string | null | undefined, tz = 'Asia/Jakarta'): string {
  if (!iso) return '-';
  const dateStr = iso.length === 10 ? `${iso}T00:00:00+07:00` : iso;
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: tz,
    day: 'numeric',
    month: 'short',
  }).format(dt);
}

export function formatTimeId(iso: string | null | undefined, tz = 'Asia/Jakarta'): string {
  if (!iso) return '-';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return `${new Intl.DateTimeFormat('id-ID', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt)} WIB`;
}

export const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Admin Gereja',
  COORDINATOR: 'Koordinator Sekolah Minggu',
  TEACHER: 'Guru Sekolah Minggu',
  PARENT: 'Orang Tua / Wali',
  CHECKIN_STAFF: 'Petugas Check-in',
};

export const CHILD_STATUS_LABELS: Record<string, { label: string; badge: string }> = {
  DRAFT: { label: 'Draf', badge: 'badge-neutral' },
  PENDING_VERIFICATION: { label: 'Menunggu Verifikasi', badge: 'badge-warning' },
  ACTIVE: { label: 'Aktif', badge: 'badge-success' },
  INACTIVE: { label: 'Tidak Aktif', badge: 'badge-neutral' },
  ARCHIVED: { label: 'Diarsipkan', badge: 'badge-neutral' },
};

export const ATTENDANCE_STATUS_LABELS: Record<string, { label: string; badge: string }> = {
  NOT_ARRIVED: { label: 'Belum Hadir', badge: 'badge-neutral' },
  PRESENT: { label: 'Hadir', badge: 'badge-success' },
  EXCUSED: { label: 'Izin', badge: 'badge-info' },
  ABSENT: { label: 'Tidak Hadir', badge: 'badge-warning' },
  CHECKED_OUT: { label: 'Sudah Dijemput', badge: 'badge-primary' },
};

export const CONTENT_STATUS_LABELS: Record<string, { label: string; badge: string }> = {
  DRAFT: { label: 'Draf', badge: 'badge-neutral' },
  REVIEW: { label: 'Ditinjau', badge: 'badge-warning' },
  APPROVED: { label: 'Disetujui', badge: 'badge-info' },
  SCHEDULED: { label: 'Dijadwalkan', badge: 'badge-accent' },
  PUBLISHED: { label: 'Diterbitkan', badge: 'badge-success' },
};

export const CONVERSATION_STATUS_LABELS: Record<string, { label: string; badge: string }> = {
  UNREAD: { label: 'Belum Dibaca', badge: 'badge-accent' },
  READ: { label: 'Dibaca', badge: 'badge-neutral' },
  NEEDS_FOLLOWUP: { label: 'Perlu Tindak Lanjut', badge: 'badge-warning' },
};

export const CONSENT_LABELS: Record<string, { title: string; desc: string; required?: boolean }> = {
  DATA_PROCESSING: {
    title: 'Pemrosesan data untuk pelayanan',
    desc: 'Wajib untuk absensi, keselamatan, dan komunikasi sekolah minggu.',
    required: true,
  },
  PHOTO_INTERNAL: {
    title: 'Foto dokumentasi internal',
    desc: 'Opsional. Hanya digunakan di lingkungan internal pelayanan gereja.',
  },
  PHOTO_PUBLICATION: {
    title: 'Publikasi foto kegiatan',
    desc: 'Opsional dan bukan syarat mengikuti Sekolah Minggu.',
  },
  EXTERNAL_NOTIFICATION: {
    title: 'Notifikasi kanal eksternal (WhatsApp/Email)',
    desc: 'Opsional. Aktif hanya bila kanal eksternal sudah dikonfigurasi gereja.',
  },
};

export const ACTIVITY_LABELS: Record<string, string> = {
  GRATITUDE: 'Mengucap Syukur',
  PRAY_FAMILY: 'Mendoakan Keluarga',
  HELP_SOMEONE: 'Menolong Seseorang',
  DRAW_STORY: 'Menggambar Respons',
  MEMORIZE_VERSE: 'Menghafal Ayat',
  ACT_OF_LOVE: 'Tindakan Kasih',
};

export const RESPONSE_TYPE_LABELS: Record<string, string> = {
  COMMENT: 'Tanggapan',
  HOME_OBSERVATION: 'Pengamatan dari Rumah',
  QUESTION: 'Pertanyaan',
  FOLLOWUP_REQUEST: 'Ajukan Percakapan Lanjutan',
  PRAYER_REQUEST: 'Pokok Doa',
};

export function todayJakartaInput(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function hexToSoft(hex: string, alpha = 0.12): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(35, 93, 82, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
