import type Database from 'better-sqlite3';
import { config } from '../config.js';
import { newId } from './crypto.js';
import { nowIso } from './time.js';

export interface NotificationResult {
  inAppId: string;
  externalDelivery: {
    whatsapp: { configured: boolean; sent: boolean; reason?: string };
    email: { configured: boolean; sent: boolean; reason?: string };
    push: { configured: boolean; sent: boolean; reason?: string };
  };
}

export function createNotification(
  db: Database.Database,
  params: {
    churchId: string;
    userId: string;
    type: string;
    title: string;
    body: string;
    linkPath?: string;
  },
): NotificationResult {
  const id = newId('ntf');
  db.prepare(
    `INSERT INTO notifications (id, church_id, user_id, type, title, body, link_path, channel, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'IN_APP', 0, ?)`,
  ).run(id, params.churchId, params.userId, params.type, params.title, params.body, params.linkPath || '/', nowIso());

  return {
    inAppId: id,
    externalDelivery: {
      whatsapp: config.externalChannels.whatsappConfigured
        ? { configured: true, sent: false, reason: 'Adapter siap, antrean eksternal dinonaktifkan di lingkungan demo.' }
        : { configured: false, sent: false, reason: 'Belum dikonfigurasi (WHATSAPP_API_URL/TOKEN kosong).' },
      email: config.externalChannels.emailConfigured
        ? { configured: true, sent: false, reason: 'Adapter siap, pengiriman SMTP belum diaktifkan.' }
        : { configured: false, sent: false, reason: 'Belum dikonfigurasi (SMTP_HOST/FROM kosong).' },
      push: config.externalChannels.pushConfigured
        ? { configured: true, sent: false, reason: 'Adapter siap, layanan push belum diaktifkan.' }
        : { configured: false, sent: false, reason: 'Belum dikonfigurasi (WEB_PUSH keys kosong).' },
    },
  };
}

export function getExternalChannelStatus() {
  return {
    inApp: { configured: true, label: 'Notifikasi Dalam Aplikasi', status: 'AKTIF' },
    whatsapp: {
      configured: config.externalChannels.whatsappConfigured,
      label: 'WhatsApp',
      status: config.externalChannels.whatsappConfigured ? 'SIAP' : 'BELUM_DIKONFIGURASI',
    },
    email: {
      configured: config.externalChannels.emailConfigured,
      label: 'Email',
      status: config.externalChannels.emailConfigured ? 'SIAP' : 'BELUM_DIKONFIGURASI',
    },
    push: {
      configured: config.externalChannels.pushConfigured,
      label: 'Push Notification',
      status: config.externalChannels.pushConfigured ? 'SIAP' : 'BELUM_DIKONFIGURASI',
    },
  };
}

export function notifyChildVerifiedGuardians(
  db: Database.Database,
  params: { churchId: string; childId: string; type: string; title: string; body: string; linkPath: string },
): void {
  const guardians = db
    .prepare(
      `SELECT DISTINCT user_id FROM child_guardians
       WHERE child_id = ? AND status = 'VERIFIED' AND user_id IS NOT NULL`,
    )
    .all(params.childId) as { user_id: string }[];

  for (const g of guardians) {
    createNotification(db, {
      churchId: params.churchId,
      userId: g.user_id,
      type: params.type,
      title: params.title,
      body: params.body,
      linkPath: params.linkPath,
    });
  }
}

export function notifyClassTeachers(
  db: Database.Database,
  params: { churchId: string; classId: string; type: string; title: string; body: string; linkPath: string },
): void {
  const teachers = db
    .prepare(`SELECT DISTINCT user_id FROM class_teachers WHERE class_id = ? AND active = 1`)
    .all(params.classId) as { user_id: string }[];

  for (const t of teachers) {
    createNotification(db, {
      churchId: params.churchId,
      userId: t.user_id,
      type: params.type,
      title: params.title,
      body: params.body,
      linkPath: params.linkPath,
    });
  }
}
