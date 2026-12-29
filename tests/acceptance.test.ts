import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import { createDb, setDb, closeDb, runMigrations } from '../server/db/index.js';
import { seedDatabase } from '../server/db/seed.js';
import { createApp } from '../server/app.js';

const TEST_DB_PATH = path.resolve(process.cwd(), 'data', 'test-bertumbuh.sqlite');
let app: ReturnType<typeof createApp>;

async function loginAs(email: string, password = 'Bertumbuh2026!') {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return agent;
}

describe('Bertumbuh — Pengujian Alur Utama & Isolasi Akses (15 Kriteria)', () => {
  beforeAll(() => {
    for (const suffix of ['', '-shm', '-wal']) {
      const f = TEST_DB_PATH + suffix;
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    const db = createDb(TEST_DB_PATH);
    setDb(db);
    runMigrations(db);
    seedDatabase(db);
    app = createApp();
  });

  afterAll(() => {
    closeDb();
    for (const suffix of ['', '-shm', '-wal']) {
      const f = TEST_DB_PATH + suffix;
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  });

  it('1. Orang tua dapat mendaftarkan dua anak dalam satu keluarga (dan publikasi foto tidak wajib)', async () => {
    const parentAgent = request.agent(app);
    const reg = await parentAgent.post('/api/auth/register').send({
      fullName: 'Ibu Dina Kartika',
      email: 'dina.test@bertumbuh.id',
      phone: '081299990001',
      familyName: 'Keluarga Kartika',
      password: 'PasswordAman123!',
    });
    expect(reg.status).toBe(201);

    const locRes = await parentAgent.get('/api/locations');
    const locId = locRes.body.locations[0].id;

    // Register first child (photo publication = false, MUST succeed!)
    const c1 = await parentAgent.post('/api/children').send({
      full_name: 'Kezia Kartika',
      nickname: 'Kezia',
      birth_date: '2019-03-14',
      primary_location_id: locId,
      emergency_contact_name: 'Ibu Dina Kartika',
      emergency_contact_phone: '081299990001',
      consents: { DATA_PROCESSING: true, PHOTO_PUBLICATION: false },
      authorized_pickups: [{ full_name: 'Ibu Dina Kartika', relation: 'Ibu', phone: '081299990001' }],
    });
    expect(c1.status).toBe(201);
    expect(c1.body.child.status).toBe('PENDING_VERIFICATION');

    // Register second child in draft mode, then verify list shows 2 children
    const c2 = await parentAgent.post('/api/children').send({
      full_name: 'Samuel Kartika',
      nickname: 'Samuel',
      birth_date: '2021-07-22',
      primary_location_id: locId,
      save_as_draft: true,
      consents: { DATA_PROCESSING: true },
    });
    expect(c2.status).toBe(201);
    expect(c2.body.child.status).toBe('DRAFT');

    const list = await parentAgent.get('/api/children');
    expect(list.status).toBe(200);
    expect(list.body.children.length).toBe(2);
    expect(list.body.children[0].family_id).toBe(list.body.children[1].family_id);
  });

  it('2. Admin dapat memverifikasi dan menempatkan anak ke kelas', async () => {
    const admin = await loginAs('admin@bertumbuh.id');
    const list = await admin.get('/api/children?q=Kezia');
    const keziaId = list.body.children[0].id;

    const verifyRes = await admin.post(`/api/children/${keziaId}/verify`).send({
      class_id: 'cls_cahaya_1',
      status: 'ACTIVE',
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.child.status).toBe('ACTIVE');
    expect(verifyRes.body.child.enrollment.class_id).toBe('cls_cahaya_1');
  });

  it('3. Wali tambahan tidak mendapat akses sebelum diverifikasi oleh admin', async () => {
    const pendingGuardian = await loginAs('wali.pending@bertumbuh.id');
    const listBefore = await pendingGuardian.get('/api/children');
    expect(listBefore.status).toBe(200);
    expect(listBefore.body.children.length).toBe(0);
    expect(listBefore.body.pendingInvites.length).toBeGreaterThan(0);

    // Direct API access to child detail MUST return 403!
    const directBefore = await pendingGuardian.get('/api/children/chd_hana');
    expect(directBefore.status).toBe(403);

    const obsBefore = await pendingGuardian.get('/api/children/chd_hana/observations');
    expect(obsBefore.status).toBe(403);

    // Admin verifies guardian
    const admin = await loginAs('admin@bertumbuh.id');
    const vRes = await admin.post('/api/guardians/grd_pending_1/verify');
    expect(vRes.status).toBe(200);

    // Now verified guardian can see Hana!
    const listAfter = await pendingGuardian.get('/api/children');
    expect(listAfter.body.children.some((c: { id: string }) => c.id === 'chd_hana')).toBe(true);
  });

  it('4. Guru hanya dapat mengakses anak yang ditugaskan', async () => {
    const sarah = await loginAs('guru.sarah@bertumbuh.id');
    const list = await sarah.get('/api/children');
    const ids = list.body.children.map((c: { id: string }) => c.id);
    expect(ids).toContain('chd_hana');
    expect(ids).not.toContain('chd_mika'); // Mika is in Kampus Barat!

    // Direct API call to unassigned child MUST be 403!
    const mikaRes = await sarah.get('/api/children/chd_mika');
    expect(mikaRes.status).toBe(403);
    const mikaObs = await sarah.get('/api/children/chd_mika/observations');
    expect(mikaObs.status).toBe(403);
  });

  it('5. Petugas check-in tidak dapat membuka catatan perkembangan, jurnal, atau percakapan', async () => {
    const checkin = await loginAs('checkin@bertumbuh.id');
    const obsRes = await checkin.get('/api/children/chd_hana/observations');
    expect(obsRes.status).toBe(403);

    const rptRes = await checkin.get('/api/children/chd_hana/reports');
    expect(rptRes.status).toBe(403);

    const jrnRes = await checkin.get('/api/journals');
    expect(jrnRes.status).toBe(403);

    const msgRes = await checkin.get('/api/conversations');
    expect(msgRes.status).toBe(403);

    // Check-in staff CAN still read attendance roster with minimum safety info
    const attRes = await checkin.get('/api/meetings/mtg_cahaya_today/attendance');
    expect(attRes.status).toBe(200);
    expect(attRes.body.roster.some((r: { child_id: string }) => r.child_id === 'chd_hana')).toBe(true);
  });

  it('6. Kehadiran tidak tercatat ganda (melalui QR & manual)', async () => {
    const parent = await loginAs('ortu.maria@bertumbuh.id');
    const qrRes = await parent.post('/api/meetings/mtg_cahaya_today/qr-token').send({
      child_ids: ['chd_hana'],
    });
    expect(qrRes.status).toBe(200);
    expect(qrRes.body.token).not.toContain('Hana');
    expect(qrRes.body.token).not.toContain('0812');

    const checkin = await loginAs('checkin@bertumbuh.id');
    const first = await checkin.post('/api/attendance/checkin-qr').send({ token: qrRes.body.token });
    expect(first.status).toBe(200);
    expect(first.body.checkedIn[0].alreadyPresent).toBe(false);

    // Second scan with same QR token prevents duplicate
    const second = await checkin.post('/api/attendance/checkin-qr').send({ token: qrRes.body.token });
    expect(second.status).toBe(200);
    expect(second.body.checkedIn[0].alreadyPresent).toBe(true);

    // Manual repeat check-in flags duplicatePrevented
    const manualDup = await checkin.post('/api/meetings/mtg_cahaya_today/attendance').send({
      child_ids: ['chd_hana'],
      status: 'PRESENT',
      method: 'MANUAL',
    });
    expect(manualDup.status).toBe(200);
    expect(manualDup.body.results[0].duplicatePrevented).toBe(true);
  });

  it('7. Check-out memerlukan verifikasi penjemput yang berwenang', async () => {
    const checkin = await loginAs('checkin@bertumbuh.id');

    // Unauthorized/wrong pickup ID MUST fail with 403!
    const bad = await checkin.post('/api/meetings/mtg_cahaya_today/checkout').send({
      child_id: 'chd_hana',
      pickup_person_id: 'pkp_mika_1', // Belongs to Mika, NOT Hana!
    });
    expect(bad.status).toBe(403);

    // Authorized pickup succeeds!
    const good = await checkin.post('/api/meetings/mtg_cahaya_today/checkout').send({
      child_id: 'chd_hana',
      pickup_person_id: 'pkp_hana_2', // Oma Ruth Tanoto
    });
    expect(good.status).toBe(200);
    expect(good.body.status).toBe('CHECKED_OUT');
  });

  it('8, 9, 10. Guru membuat jurnal & laporan; orang tua menanggapi; catatan internal TIDAK bocor', async () => {
    const sarah = await loginAs('guru.sarah@bertumbuh.id');
    const jrn = await sarah.post('/api/journals').send({
      meeting_id: 'mtg_cahaya_today',
      taught_material: 'Berbagi Kasih Setiap Hari (Galatia 6:2)',
      activities_done: 'Bercerita dan membuat kartu syukur',
      class_response: 'Anak-anak ceria dan aktif berdiskusi',
      parent_summary: 'Hari ini anak-anak belajar saling menolong dengan sukacita.',
      internal_followup_notes: 'CATATAN_SUPER_RAHASIA_GURU_999',
      home_question: 'Siapa yang ingin kita tolong besok?',
      simple_activity: 'Membantu merapikan meja makan bersama.',
      auto_create_reports: true,
    });
    expect(jrn.status).toBe(201);
    expect(jrn.body.generatedReports).toBeGreaterThanOrEqual(1);

    const parent = await loginAs('ortu.maria@bertumbuh.id');
    const reportsRes = await parent.get('/api/children/chd_hana/reports');
    expect(reportsRes.status).toBe(200);
    const reportsText = JSON.stringify(reportsRes.body);
    expect(reportsText).toContain('Hari ini anak-anak belajar saling menolong');
    expect(reportsText).not.toContain('CATATAN_SUPER_RAHASIA_GURU_999');

    // Internal observation MUST NOT leak to parent portal
    const obsRes = await parent.get('/api/children/chd_hana/observations');
    expect(obsRes.status).toBe(200);
    const obsText = JSON.stringify(obsRes.body);
    expect(obsText).not.toContain('INTERNAL_RAHASIA_GURU');

    // Internal message MUST NOT leak to parent portal
    const msgRes = await parent.get('/api/conversations/cnv_1');
    expect(msgRes.status).toBe(200);
    expect(JSON.stringify(msgRes.body)).not.toContain('INTERNAL_TIM_GURU');

    // Parent replies to report
    const latestReportId = reportsRes.body.reports[0].id;
    const replyRes = await parent.post(`/api/reports/${latestReportId}/responses`).send({
      response_type: 'PRAYER_REQUEST',
      content: 'Mohon doakan kesehatan Oma minggu ini.',
      prayer_visibility: 'ASSIGNED_TEACHERS',
    });
    expect(replyRes.status).toBe(201);
  });

  it('11 & 12. Renungan hanya tampil setelah diterbitkan; penyelesaian tersimpan tanpa skor iman', async () => {
    const parent = await loginAs('ortu.maria@bertumbuh.id');
    const devRes = await parent.get('/api/devotionals');
    expect(devRes.status).toBe(200);
    const devText = JSON.stringify(devRes.body);
    expect(devText).toContain('Tangan Kecil yang Siap Menolong');
    expect(devText).not.toContain('DRAF_RAHASIA_BELUM_TERBIT');

    const doneRes = await parent.post('/api/devotionals/dev_pub_1/complete').send({
      child_id: 'chd_hana',
      reflection_note: 'Hana senang membantu menyiram tanaman pagi ini.',
    });
    expect(doneRes.status).toBe(200);
    expect(doneRes.body.completedTogether).toBe(true);
    expect(doneRes.body).not.toHaveProperty('score');
    expect(doneRes.body).not.toHaveProperty('streak');
    expect(doneRes.body).not.toHaveProperty('rank');
  });

  it('13. Isolasi akses tetap berlaku ketika API keluarga lain dipanggil langsung', async () => {
    const andreas = await loginAs('ortu.andreas@bertumbuh.id');
    expect((await andreas.get('/api/children/chd_hana')).status).toBe(403);
    expect((await andreas.get('/api/conversations/cnv_1')).status).toBe(403);
    expect((await andreas.get('/api/settings')).status).toBe(200); // Read branding settings OK
    expect((await andreas.patch('/api/settings').send({ app_name: 'Hacked' })).status).toBe(403);
    expect((await andreas.get('/api/audit-logs')).status).toBe(403);
  });

  it('14. Data bertahan setelah logout dan login ulang', async () => {
    const parent = await loginAs('ortu.maria@bertumbuh.id');
    await parent.post('/api/auth/logout');
    const afterLogout = await parent.get('/api/auth/me');
    expect(afterLogout.status).toBe(401);

    const relogin = await loginAs('ortu.maria@bertumbuh.id');
    const devRes = await relogin.get('/api/devotionals');
    const pub1 = devRes.body.devotionals.find((d: { id: string }) => d.id === 'dev_pub_1');
    expect(pub1.familyResponses.some((r: { child_id: string }) => r.child_id === 'chd_hana')).toBe(true);
  });
});
