import { getDb, runMigrations, closeDb } from './index.js';
import { hashPassword } from '../lib/crypto.js';
import { addDays, nowIso, todayJakarta } from '../lib/time.js';
import { evaluateConsecutiveAbsenceFlags } from '../lib/followup.js';

export function seedDatabase(db = getDb()) {
  runMigrations(db);

  const existingChurch = db.prepare(`SELECT id FROM churches WHERE id = 'ch_demo'`).get();
  if (existingChurch) {
    console.log('Data demo sintetis sudah tersedia, melewati seed.');
    return;
  }

  const now = nowIso();
  const today = todayJakarta();
  const demoPw = hashPassword('Bertumbuh2026!');

  const tx = db.transaction(() => {
    // 1. Church branding & policy
    db.prepare(
      `INSERT INTO churches (
        id, app_name, church_name, logo_monogram, primary_color, accent_color, timezone,
        service_hours, response_estimate, urgent_contact_name, urgent_contact_phone,
        absence_followup_threshold, retention_days, data_policy_summary, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'ch_demo',
      'Bertumbuh',
      'Gereja Damai Sejahtera (Demo)',
      'B',
      '#235D52',
      '#C86D3B',
      'Asia/Jakarta',
      'Selasa–Jumat, 09.00–17.00 WIB & Minggu, 07.30–12.30 WIB',
      'Dalam 1–2 hari kerja',
      'Sekretariat GKI/GDS Demo',
      '021-555-0199',
      3,
      1095,
      'Seluruh data keluarga dan anak hanya digunakan untuk pelayanan, keselamatan, dan pendampingan rohani Sekolah Minggu. Publikasi foto bersifat sukarela.',
      now,
      now,
    );

    // 2. Locations (2 campuses)
    db.prepare(`INSERT INTO locations (id, church_id, name, address, service_times_json, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`)
      .run('loc_pusat', 'ch_demo', 'Kampus Pusat — Menteng', 'Jl. Contoh Damai No. 12, Jakarta Pusat', '["08:00","10:00"]', now);
    db.prepare(`INSERT INTO locations (id, church_id, name, address, service_times_json, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`)
      .run('loc_barat', 'ch_demo', 'Kampus Barat — Puri', 'Jl. Harapan Baru No. 8, Jakarta Barat', '["09:00"]', now);

    // 3. Age Groups
    const ageGroups = [
      ['age_tunas', 'Tunas Kecil', 3, 5, 'YOUNG_CHILD', 'Cerita bergambar, lagu, dan pendampingan penuh orang tua.', 1],
      ['age_cahaya', 'Cahaya Pagi', 6, 8, 'YOUNG_CHILD', 'Permainan peran, ayat hafalan singkat, dan aktivitas kasih.', 2],
      ['age_bintang', 'Bintang Pengharapan', 9, 12, 'OLDER_CHILD', 'Diskusi kelompok kecil, membaca Alkitab bersama keluarga.', 3],
    ] as const;
    for (const [id, name, minA, maxA, appType, desc, sort] of ageGroups) {
      db.prepare(
        `INSERT INTO age_groups (id, church_id, name, min_age_years, max_age_years, approach_type, description, sort_order, active)
         VALUES (?, 'ch_demo', ?, ?, ?, ?, ?, ?, 1)`,
      ).run(id, name, minA, maxA, appType, desc, sort);
    }

    // 4. School Year
    db.prepare(`INSERT INTO school_years (id, church_id, name, start_date, end_date, is_active) VALUES (?, 'ch_demo', ?, ?, ?, 1)`)
      .run('sy_2026', 'Tahun Pelayanan 2026/2027', '2026-07-01', '2027-06-30');

    // 5. Customizable Observation Areas (NO numeric faith scores!)
    const areas = [
      ['oa_1', 'BIBLE_STORY', 'Pemahaman cerita dan pesan Alkitab', 'Menceritakan kembali atau menangkap pesan utama firman.', 1],
      ['oa_2', 'WORSHIP_PRAYER', 'Keterlibatan dalam doa dan ibadah', 'Ikut bernyanyi, menyimak, atau berdoa dengan cara masing-masing.', 2],
      ['oa_3', 'FAITH_QUESTIONS', 'Kemampuan mengungkapkan pertanyaan iman', 'Berani bertanya atau berbagi rasa ingin tahu tentang Tuhan.', 3],
      ['oa_4', 'CARE_FOR_OTHERS', 'Kepedulian kepada sesama', 'Menawarkan bantuan, berbagi, atau menghibur teman.', 4],
      ['oa_5', 'GRATITUDE', 'Kebiasaan mengucap syukur', 'Mengucapkan terima kasih dan mensyukuri hal sederhana.', 5],
      ['oa_6', 'FORGIVENESS', 'Kesediaan meminta maaf dan mengampuni', 'Belajar mengakui kesalahan dan berdamai dengan teman/saudara.', 6],
      ['oa_7', 'DAILY_APPLICATION', 'Penerapan pembelajaran dalam keseharian', 'Mencoba melakukan tindakan kasih di rumah atau sekolah.', 7],
    ] as const;
    for (const [id, key, label, desc, sort] of areas) {
      db.prepare(
        `INSERT INTO observation_areas (id, church_id, area_key, label, description, sort_order, active)
         VALUES (?, 'ch_demo', ?, ?, ?, ?, 1)`,
      ).run(id, key, label, desc, sort);
    }

    // 6. Demo Users for EVERY role (all password: Bertumbuh2026!)
    const users = [
      ['usr_admin', 'Clara Wijaya (Admin Demo)', 'admin@bertumbuh.id', '0812-0001-0001'],
      ['usr_coord', 'Budi Santoso (Koordinator Demo)', 'koordinator@bertumbuh.id', '0812-0001-0002'],
      ['usr_guru_1', 'Kak Sarah Halim (Guru Demo)', 'guru.sarah@bertumbuh.id', '0812-0001-0003'],
      ['usr_guru_2', 'Kak Daniel Pratama (Guru Barat)', 'guru.daniel@bertumbuh.id', '0812-0001-0004'],
      ['usr_checkin', 'Rina Kusuma (Petugas Check-in)', 'checkin@bertumbuh.id', '0812-0001-0005'],
      ['usr_parent_1', 'Ibu Maria Tanoto (Orang Tua)', 'ortu.maria@bertumbuh.id', '0812-0002-0001'],
      ['usr_parent_2', 'Bapak Andreas Surya (Orang Tua)', 'ortu.andreas@bertumbuh.id', '0812-0002-0002'],
      ['usr_parent_pending', 'Tante Livia Tanoto (Wali Menunggu)', 'wali.pending@bertumbuh.id', '0812-0002-0003'],
    ] as const;
    for (const [id, name, email, phone] of users) {
      db.prepare(
        `INSERT INTO users (id, church_id, full_name, email, phone, password_hash, status, created_at, updated_at)
         VALUES (?, 'ch_demo', ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
      ).run(id, name, email, phone, demoPw, now, now);
    }

    // Role assignments
    const roleRows = [
      ['rol_1', 'usr_admin', 'ADMIN', null, null],
      ['rol_2', 'usr_coord', 'COORDINATOR', 'loc_pusat', null],
      ['rol_3', 'usr_guru_1', 'TEACHER', 'loc_pusat', 'cls_cahaya_1'],
      ['rol_4', 'usr_guru_2', 'TEACHER', 'loc_barat', 'cls_bintang_barat'],
      ['rol_5', 'usr_checkin', 'CHECKIN_STAFF', 'loc_pusat', null],
      ['rol_6', 'usr_parent_1', 'PARENT', null, null],
      ['rol_7', 'usr_parent_2', 'PARENT', null, null],
      ['rol_8', 'usr_parent_pending', 'PARENT', null, null],
    ] as const;
    for (const [id, uid, role, loc, cls] of roleRows) {
      db.prepare(
        `INSERT INTO user_role_assignments (id, church_id, user_id, role, location_id, class_id, active, created_at)
         VALUES (?, 'ch_demo', ?, ?, ?, ?, 1, ?)`,
      ).run(id, uid, role, loc, cls, now);
    }

    // 7. Classes
    db.prepare(
      `INSERT INTO classes (id, church_id, location_id, age_group_id, school_year_id, name, room_name, service_time, capacity, active, created_at)
       VALUES (?, 'ch_demo', ?, ?, 'sy_2026', ?, ?, ?, ?, 1, ?)`,
    ).run('cls_tunas_1', 'loc_pusat', 'age_tunas', 'Tunas Kecil A', 'Ruang Sukacita 1', '08:00', 20, now);

    db.prepare(
      `INSERT INTO classes (id, church_id, location_id, age_group_id, school_year_id, name, room_name, service_time, capacity, active, created_at)
       VALUES (?, 'ch_demo', ?, ?, 'sy_2026', ?, ?, ?, ?, 1, ?)`,
    ).run('cls_cahaya_1', 'loc_pusat', 'age_cahaya', 'Cahaya Pagi A', 'Ruang Kasih 2', '08:00', 25, now);

    db.prepare(
      `INSERT INTO classes (id, church_id, location_id, age_group_id, school_year_id, name, room_name, service_time, capacity, active, created_at)
       VALUES (?, 'ch_demo', ?, ?, 'sy_2026', ?, ?, ?, ?, 1, ?)`,
    ).run('cls_bintang_barat', 'loc_barat', 'age_bintang', 'Bintang Pengharapan Puri', 'Ruang Damai', '09:00', 25, now);

    // Teacher assignments (Kak Sarah ONLY in Cahaya Pagi A & Tunas Kecil A — NOT Puri!)
    db.prepare(`INSERT INTO class_teachers (id, class_id, user_id, role_label, active, assigned_at) VALUES ('ct_1', 'cls_cahaya_1', 'usr_guru_1', 'LEAD', 1, ?)`).run(now);
    db.prepare(`INSERT INTO class_teachers (id, class_id, user_id, role_label, active, assigned_at) VALUES ('ct_2', 'cls_bintang_barat', 'usr_guru_2', 'LEAD', 1, ?)`).run(now);

    // 8. Families & Children (Synthetic data ONLY!)
    db.prepare(`INSERT INTO families (id, church_id, family_name, home_address, primary_phone, created_at, updated_at) VALUES ('fam_tanoto', 'ch_demo', 'Keluarga Tanoto', 'Jakarta Pusat', '0812-0002-0001', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO families (id, church_id, family_name, home_address, primary_phone, created_at, updated_at) VALUES ('fam_surya', 'ch_demo', 'Keluarga Surya', 'Jakarta Barat', '0812-0002-0002', ?, ?)`).run(now, now);

    const children = [
      // Siblings in Keluarga Tanoto (verified parent: Ibu Maria)
      ['chd_hana', 'fam_tanoto', 'Hana Graciela Tanoto', 'Hana', '2019-04-12', 'Alergi kacang tanah', 'Suka duduk di dekat teman akrab', 'loc_pusat', 'Ibu Maria Tanoto', '0812-0002-0001', 'Ibu', 'ACTIVE'],
      ['chd_noah', 'fam_tanoto', 'Noah Emanuel Tanoto', 'Noah', '2022-01-20', '', 'Masih butuh waktu 5 menit beradaptasi saat datang', 'loc_pusat', 'Ibu Maria Tanoto', '0812-0002-0001', 'Ibu', 'ACTIVE'],
      // Child in Kampus Barat (Bapak Andreas) — Kak Sarah MUST NOT see Mika!
      ['chd_mika', 'fam_surya', 'Mikael Surya', 'Mika', '2016-09-05', 'Alergi debu ringan', '', 'loc_barat', 'Bapak Andreas Surya', '0812-0002-0002', 'Ayah', 'ACTIVE'],
      // Child in Cahaya Pagi A with 3 consecutive absences -> triggers caring follow-up!
      ['chd_joel', 'fam_surya', 'Joel Nathanael Surya', 'Joel', '2018-11-18', '', '', 'loc_pusat', 'Bapak Andreas Surya', '0812-0002-0002', 'Ayah', 'ACTIVE'],
      // Pending verification registration + potential duplicate of Hana for admin review!
      ['chd_hana_dup', 'fam_tanoto', 'Hana Graciela Tanoto', 'Hana', '2019-04-12', '', '', 'loc_pusat', 'Ibu Maria Tanoto', '0812-0002-0001', 'Ibu', 'PENDING_VERIFICATION'],
    ] as const;

    for (const [id, fam, full, nick, dob, allergies, support, loc, ecName, ecPhone, ecRel, status] of children) {
      db.prepare(
        `INSERT INTO children (
          id, church_id, family_id, full_name, nickname, birth_date, allergies, support_needs,
          primary_location_id, emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
          status, is_guest, created_at, updated_at
        ) VALUES (?, 'ch_demo', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).run(id, fam, full, nick, dob, allergies, support, loc, ecName, ecPhone, ecRel, status, now, now);

      // Separate consents (photo publication is NOT required!)
      db.prepare(`INSERT INTO consents (id, child_id, consent_type, granted, version, updated_at) VALUES (?, ?, 'DATA_PROCESSING', 1, '1.0', ?)`).run(`cns_dp_${id}`, id, now);
      db.prepare(`INSERT INTO consents (id, child_id, consent_type, granted, version, updated_at) VALUES (?, ?, 'PHOTO_INTERNAL', 1, '1.0', ?)`).run(`cns_pi_${id}`, id, now);
      db.prepare(`INSERT INTO consents (id, child_id, consent_type, granted, version, updated_at) VALUES (?, ?, 'PHOTO_PUBLICATION', 0, '1.0', ?)`).run(`cns_pp_${id}`, id, now);
      db.prepare(`INSERT INTO consents (id, child_id, consent_type, granted, version, updated_at) VALUES (?, ?, 'EXTERNAL_NOTIFICATION', 0, '1.0', ?)`).run(`cns_en_${id}`, id, now);
    }

    // Guardians
    db.prepare(`INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_at, created_at) VALUES ('grd_1', 'chd_hana', 'usr_parent_1', 'Ibu Maria Tanoto', 'ortu.maria@bertumbuh.id', '0812-0002-0001', 'Ibu', 'VERIFIED', 1, ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_at, created_at) VALUES ('grd_2', 'chd_noah', 'usr_parent_1', 'Ibu Maria Tanoto', 'ortu.maria@bertumbuh.id', '0812-0002-0001', 'Ibu', 'VERIFIED', 1, ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_at, created_at) VALUES ('grd_3', 'chd_hana_dup', 'usr_parent_1', 'Ibu Maria Tanoto', 'ortu.maria@bertumbuh.id', '0812-0002-0001', 'Ibu', 'VERIFIED', 1, ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_at, created_at) VALUES ('grd_4', 'chd_mika', 'usr_parent_2', 'Bapak Andreas Surya', 'ortu.andreas@bertumbuh.id', '0812-0002-0002', 'Ayah', 'VERIFIED', 1, ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_at, created_at) VALUES ('grd_5', 'chd_joel', 'usr_parent_2', 'Bapak Andreas Surya', 'ortu.andreas@bertumbuh.id', '0812-0002-0002', 'Ayah', 'VERIFIED', 1, ?, ?)`).run(now, now);
    // Unverified additional guardian invite (MUST NOT get access before admin verifies!)
    db.prepare(`INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, invited_by_user_id, created_at) VALUES ('grd_pending_1', 'chd_hana', 'usr_parent_pending', 'Tante Livia Tanoto', 'wali.pending@bertumbuh.id', '0812-0002-0003', 'Tante', 'PENDING_VERIFICATION', 0, 'usr_parent_1', ?)`).run(now);

    // Authorized pickups
    db.prepare(`INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_at) VALUES ('pkp_hana_1', 'chd_hana', 'Ibu Maria Tanoto', 'Ibu', '0812-0002-0001', 'Wali utama', 1, ?)`).run(now);
    db.prepare(`INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_at) VALUES ('pkp_hana_2', 'chd_hana', 'Oma Ruth Tanoto', 'Nenek', '0812-0002-8899', 'Biasanya mengenakan kacamata', 1, ?)`).run(now);
    db.prepare(`INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_at) VALUES ('pkp_noah_1', 'chd_noah', 'Ibu Maria Tanoto', 'Ibu', '0812-0002-0001', 'Wali utama', 1, ?)`).run(now);
    db.prepare(`INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_at) VALUES ('pkp_mika_1', 'chd_mika', 'Bapak Andreas Surya', 'Ayah', '0812-0002-0002', 'Wali utama', 1, ?)`).run(now);
    db.prepare(`INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_at) VALUES ('pkp_joel_1', 'chd_joel', 'Bapak Andreas Surya', 'Ayah', '0812-0002-0002', 'Wali utama', 1, ?)`).run(now);

    // Enrollments
    db.prepare(`INSERT INTO class_enrollments (id, child_id, class_id, school_year_id, status, started_at) VALUES ('enr_1', 'chd_hana', 'cls_cahaya_1', 'sy_2026', 'ACTIVE', '2026-07-12')`).run();
    db.prepare(`INSERT INTO class_enrollments (id, child_id, class_id, school_year_id, status, started_at) VALUES ('enr_2', 'chd_noah', 'cls_tunas_1', 'sy_2026', 'ACTIVE', '2026-07-12')`).run();
    db.prepare(`INSERT INTO class_enrollments (id, child_id, class_id, school_year_id, status, started_at) VALUES ('enr_3', 'chd_mika', 'cls_bintang_barat', 'sy_2026', 'ACTIVE', '2026-07-12')`).run();
    db.prepare(`INSERT INTO class_enrollments (id, child_id, class_id, school_year_id, status, started_at) VALUES ('enr_4', 'chd_joel', 'cls_cahaya_1', 'sy_2026', 'ACTIVE', '2026-07-12')`).run();

    // 9. Curriculum
    db.prepare(
      `INSERT INTO curricula (
        id, church_id, age_group_id, location_id, month_label, title, learning_objective, bible_reference,
        teaching_summary, class_activity, discussion_questions_json, home_activity, approval_status,
        created_by_user_id, approved_by_user_id, approved_at, created_at, updated_at
      ) VALUES (?, 'ch_demo', 'age_cahaya', NULL, 'Desember 2026', ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', 'usr_coord', 'usr_admin', ?, ?, ?)`,
    ).run(
      'cur_kasih',
      'Belajar Mengasihi dan Menolong Sesama',
      'Anak memahami bahwa mengasihi Tuhan tampak melalui kepedulian sederhana kepada teman dan keluarga.',
      'Lukas 10:25–37',
      'Cerita Orang Samaria yang murah hati mengajak anak melihat bahwa setiap orang yang membutuhkan bantuan adalah sesama kita.',
      'Bermain peran "Menolong Teman" dan menulis satu kartu ucapan terima kasih.',
      JSON.stringify(['Siapa teman atau anggota keluarga yang pernah menolongmu minggu ini?', 'Tindakan kecil apa yang bisa kita lakukan di rumah?']),
      'Ajak anak memilih satu tindakan menolong sederhana di rumah bersama keluarga.',
      now,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO curricula (
        id, church_id, age_group_id, location_id, month_label, title, learning_objective, bible_reference,
        teaching_summary, class_activity, discussion_questions_json, home_activity, approval_status,
        created_by_user_id, created_at, updated_at
      ) VALUES (?, 'ch_demo', 'age_tunas', NULL, 'Januari 2027', ?, ?, ?, ?, ?, ?, ?, 'REVIEW', 'usr_coord', ?, ?)`,
    ).run(
      'cur_syukur',
      'Hati yang Suka Bersyukur',
      'Anak mengenal kebiasaan mengucapkan terima kasih kepada Tuhan dan orang di sekitar.',
      'Mazmur 136:1',
      'Mengajak anak menyebutkan hal-hal kecil yang mereka syukuri setiap hari.',
      'Menggambar tiga hal yang disyukuri minggu ini.',
      JSON.stringify(['Hal baik apa yang membuatmu tersenyum hari ini?']),
      'Berdoa ucapan syukur singkat sebelum tidur.',
      now,
      now,
    );

    // 10. Meetings (3 past Sundays + today/upcoming Sunday)
    const d1 = addDays(today, -21);
    const d2 = addDays(today, -14);
    const d3 = addDays(today, -7);
    const d4 = today;

    const meetings = [
      ['mtg_cahaya_1', 'loc_pusat', 'cls_cahaya_1', 'cur_kasih', d1, '08:00', 'Tuhan Mengasihi Semua Orang', 'COMPLETED'],
      ['mtg_cahaya_2', 'loc_pusat', 'cls_cahaya_1', 'cur_kasih', d2, '08:00', 'Mendengarkan dengan Hati', 'COMPLETED'],
      ['mtg_cahaya_3', 'loc_pusat', 'cls_cahaya_1', 'cur_kasih', d3, '08:00', 'Orang Samaria yang Baik Hati', 'COMPLETED'],
      ['mtg_cahaya_today', 'loc_pusat', 'cls_cahaya_1', 'cur_kasih', d4, '08:00', 'Berbagi Kasih Setiap Hari', 'OPEN'],
      ['mtg_tunas_today', 'loc_pusat', 'cls_tunas_1', null, d4, '08:00', 'Tuhan Menjaga Keluargaku', 'OPEN'],
      ['mtg_barat_today', 'loc_barat', 'cls_bintang_barat', 'cur_kasih', d4, '09:00', 'Menjadi Teman yang Peduli', 'OPEN'],
    ] as const;

    for (const [id, loc, cls, cur, date, time, topic, status] of meetings) {
      db.prepare(
        `INSERT INTO meetings (id, church_id, location_id, class_id, curriculum_id, meeting_date, service_time, topic_title, status, created_by_user_id, created_at)
         VALUES (?, 'ch_demo', ?, ?, ?, ?, ?, ?, ?, 'usr_admin', ?)`,
      ).run(id, loc, cls, cur, date, time, topic, status, now);
    }

    // Attendance history (Hana attended consistently; Joel absent 3 consecutive times -> triggers warm follow-up!)
    db.prepare(`INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method, checked_in_at, checked_out_at, pickup_person_id, pickup_person_name, pickup_verified) VALUES ('att_1', 'mtg_cahaya_1', 'chd_hana', 'CHECKED_OUT', 'QR', ?, ?, 'pkp_hana_1', 'Ibu Maria Tanoto (Ibu)', 1)`).run(d1 + 'T01:00:00Z', d1 + 'T02:30:00Z');
    db.prepare(`INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method, checked_in_at, checked_out_at, pickup_person_id, pickup_person_name, pickup_verified) VALUES ('att_2', 'mtg_cahaya_2', 'chd_hana', 'CHECKED_OUT', 'QR', ?, ?, 'pkp_hana_2', 'Oma Ruth Tanoto (Nenek)', 1)`).run(d2 + 'T01:05:00Z', d2 + 'T02:30:00Z');
    db.prepare(`INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method, checked_in_at, checked_out_at, pickup_person_id, pickup_person_name, pickup_verified) VALUES ('att_3', 'mtg_cahaya_3', 'chd_hana', 'CHECKED_OUT', 'SEARCH', ?, ?, 'pkp_hana_1', 'Ibu Maria Tanoto (Ibu)', 1)`).run(d3 + 'T00:55:00Z', d3 + 'T02:30:00Z');

    db.prepare(`INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method) VALUES ('att_j1', 'mtg_cahaya_1', 'chd_joel', 'ABSENT', 'MANUAL')`).run();
    db.prepare(`INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method) VALUES ('att_j2', 'mtg_cahaya_2', 'chd_joel', 'ABSENT', 'MANUAL')`).run();
    db.prepare(`INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method) VALUES ('att_j3', 'mtg_cahaya_3', 'chd_joel', 'ABSENT', 'MANUAL')`).run();

    // Evaluate consecutive absence follow-up flag for Joel
    evaluateConsecutiveAbsenceFlags(db, 'ch_demo', 'cls_cahaya_1', 'chd_joel');

    // 11. Class journal with STRICT separation between parent_summary & internal_followup_notes!
    db.prepare(
      `INSERT INTO class_journals (
        id, meeting_id, class_id, author_user_id, taught_material, activities_done,
        class_response, parent_summary, internal_followup_notes, submitted_at, updated_at
      ) VALUES ('jrn_1', 'mtg_cahaya_3', 'cls_cahaya_1', 'usr_guru_1', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'Orang Samaria yang Baik Hati (Lukas 10:25–37)',
      'Bercerita dengan gambar, bermain peran menolong teman, dan berdoa bersama.',
      'Anak-anak antusias menjawab siapa saja yang bisa mereka tolong di rumah.',
      'Minggu ini anak-anak belajar tentang kebaikan hati melalui kisah Orang Samaria. Di rumah, mari berbincang tentang satu tindakan sederhana untuk membantu anggota keluarga minggu ini.',
      'INTERNAL_ONLY_RAHASIA: Tim guru perlu menghubungi keluarga Joel minggu ini dengan sapaan hangat karena sudah 3 kali belum sempat hadir. Jangan dibagikan ke portal orang tua.',
      d3 + 'T03:00:00Z',
      d3 + 'T03:00:00Z',
    );

    // 12. Narrative Growth Observations (INTERNAL vs SHARED, TEACHER vs PARENT)
    db.prepare(
      `INSERT INTO growth_observations (
        id, child_id, class_id, author_user_id, author_source, observation_date, area_key,
        context, concrete_behavior, next_step, visibility, created_at, updated_at
      ) VALUES ('obs_1', 'chd_hana', 'cls_cahaya_1', 'usr_guru_1', 'TEACHER', ?, 'CARE_FOR_OTHERS', ?, ?, ?, 'SHARED', ?, ?)`,
    ).run(
      d3,
      'Aktivitas kelompok menggambar kartu ucapan',
      'Dalam aktivitas kelompok, Hana menawarkan pensil warna dan membantu teman yang kesulitan menulis nama.',
      'Apresiasi inisiatif kecilnya saat di rumah dan ajak bercerita perasaannya setelah menolong.',
      now,
      now,
    );

    db.prepare(
      `INSERT INTO growth_observations (
        id, child_id, class_id, author_user_id, author_source, observation_date, area_key,
        context, concrete_behavior, next_step, visibility, created_at, updated_at
      ) VALUES ('obs_internal_1', 'chd_hana', 'cls_cahaya_1', 'usr_guru_1', 'TEACHER', ?, 'WORSHIP_PRAYER', ?, ?, ?, 'INTERNAL', ?, ?)`,
    ).run(
      d2,
      'Catatan internal rapat guru sebelum kelas dimulai',
      'INTERNAL_RAHASIA_GURU: Hana terlihat agak lelah di pagi hari, kami beri jeda minum air sebelum bernyanyi bersama.',
      'Pantau kenyamanan duduk minggu depan secara lembut.',
      now,
      now,
    );

    db.prepare(
      `INSERT INTO growth_observations (
        id, child_id, class_id, author_user_id, author_source, observation_date, area_key,
        context, concrete_behavior, next_step, visibility, created_at, updated_at
      ) VALUES ('obs_parent_1', 'chd_hana', NULL, 'usr_parent_1', 'PARENT', ?, 'GRATITUDE', ?, ?, ?, 'SHARED', ?, ?)`,
    ).run(
      addDays(today, -3),
      'Waktu makan malam di rumah',
      'Hana berinisiatif memimpin doa syukur singkat dan berterima kasih kepada Oma yang datang berkunjung.',
      'Kami akan terus memberi ruang Hana berdoa dengan kalimatnya sendiri.',
      now,
      now,
    );

    // 13. Weekly Parent Report
    db.prepare(
      `INSERT INTO parent_reports (
        id, meeting_id, child_id, class_id, author_user_id, attendance_status, theme_title,
        key_message, home_question, simple_activity, individual_note, status, sent_at, created_at
      ) VALUES ('rpt_1', 'mtg_cahaya_3', 'chd_hana', 'cls_cahaya_1', 'usr_guru_1', 'CHECKED_OUT', ?, ?, ?, ?, ?, 'SENT', ?, ?)`,
    ).run(
      'Orang Samaria yang Baik Hati',
      'Minggu ini kita belajar bahwa kasih terlihat lewat tindakan sederhana kepada siapa pun yang membutuhkan pertolongan.',
      'Siapa satu orang yang ingin kita bantu atau doakan minggu ini?',
      'Ajak anak membantu merapikan meja makan lalu mengucap syukur bersama.',
      'Hana terlihat ceria dan sangat peduli saat aktivitas kelompok minggu ini.',
      d3 + 'T04:00:00Z',
      d3 + 'T04:00:00Z',
    );

    // 14. Child-linked Conversation
    db.prepare(
      `INSERT INTO conversations (id, church_id, child_id, class_id, subject, status, assigned_teacher_id, last_message_at, created_at)
       VALUES ('cnv_1', 'ch_demo', 'chd_hana', 'cls_cahaya_1', 'Pokok doa & kabar alergi Hana', 'UNREAD', 'usr_guru_1', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_user_id, sender_role, body, message_kind, visibility, created_at)
       VALUES ('msg_1', 'cnv_1', 'usr_parent_1', 'PARENT', 'Halo Kak Sarah, minggu ini Hana sudah sehat kembali. Mohon bantuan untuk tetap memperhatikan snack bebas kacang ya. Terima kasih banyak!', 'TEXT', 'FAMILY_AND_ASSIGNED', ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_user_id, sender_role, body, message_kind, visibility, created_at)
       VALUES ('msg_internal_1', 'cnv_1', 'usr_guru_1', 'TEACHER', 'INTERNAL_TIM_GURU: Snack bebas kacang sudah disiapkan untuk kelas Cahaya Pagi A.', 'FOLLOWUP', 'INTERNAL_ONLY', ?)`,
    ).run(now);

    // 15. Devotionals ("Bertumbuh di Rumah": published vs draft/review!)
    db.prepare(
      `INSERT INTO devotionals (
        id, church_id, age_group_id, curriculum_id, title, bible_reference, licensed_scripture_text,
        short_reading, conversation_question, simple_action, short_prayer, approach_type,
        activity_category, status, publish_date, created_by_user_id, approved_by_user_id, approved_at, created_at, updated_at
      ) VALUES ('dev_pub_1', 'ch_demo', 'age_cahaya', 'cur_kasih', ?, ?, '', ?, ?, ?, ?, 'YOUNG_CHILD', 'HELP_SOMEONE', 'PUBLISHED', ?, 'usr_coord', 'usr_admin', ?, ?, ?)`,
    ).run(
      'Tangan Kecil yang Siap Menolong',
      'Galatia 6:2',
      'Tuhan Yesus menyukai hati yang peduli. Menolong tidak harus melakukan hal besar—senyum ramah, membantu membereskan mainan, atau berbagi alat tulis sudah menjadi cara indah menunjukkan kasih.',
      'Siapa anggota keluarga atau teman yang bisa kita bantu hari ini?',
      'Pilih satu tugas kecil di rumah dan lakukan bersama sambil tersenyum.',
      'Tuhan Yesus, terima kasih karena Engkau selalu mengasihi kami. Ajari kami punya mata dan hati yang peduli untuk menolong orang di sekitar kami. Amin.',
      today,
      now,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO devotionals (
        id, church_id, age_group_id, curriculum_id, title, bible_reference, licensed_scripture_text,
        short_reading, conversation_question, simple_action, short_prayer, approach_type,
        activity_category, status, publish_date, created_by_user_id, approved_by_user_id, approved_at, created_at, updated_at
      ) VALUES ('dev_pub_2', 'ch_demo', 'age_bintang', 'cur_kasih', ?, ?, '', ?, ?, ?, ?, 'OLDER_CHILD', 'GRATITUDE', 'PUBLISHED', ?, 'usr_coord', 'usr_admin', ?, ?, ?)`,
    ).run(
      'Mengucap Syukur di Tengah Kesibukan',
      '1 Tesalonika 5:18',
      'Kadang kita mudah terburu-buru hingga lupa melihat kebaikan Tuhan setiap hari. Luangkan 3 menit bersama keluarga untuk bercerita hal kecil yang membuat hati bersyukur.',
      'Apa satu hal yang terjadi minggu ini yang membuatmu merasa diperhatikan oleh Tuhan?',
      'Tulis atau gambar satu ucapan syukur untuk ditempel di meja makan keluarga.',
      'Bapa di surga, terima kasih atas keluarga dan hari yang Engkau berikan. Tolong kami belajar melihat kebaikan-Mu dalam hal-hal sederhana. Amin.',
      addDays(today, -2),
      now,
      now,
      now,
    );

    // Unpublished DRAFT devotional — MUST NOT appear to parents!
    db.prepare(
      `INSERT INTO devotionals (
        id, church_id, age_group_id, curriculum_id, title, bible_reference, licensed_scripture_text,
        short_reading, conversation_question, simple_action, short_prayer, approach_type,
        activity_category, status, publish_date, created_by_user_id, created_at, updated_at
      ) VALUES ('dev_draft_1', 'ch_demo', 'age_cahaya', 'cur_kasih', ?, ?, '', ?, ?, ?, ?, 'YOUNG_CHILD', 'DRAW_STORY', 'DRAFT', NULL, 'usr_guru_1', ?, ?)`,
    ).run(
      'DRAF_RAHASIA_BELUM_TERBIT',
      'Mazmur 23:1',
      'Draf renungan ini belum ditinjau dan belum boleh tampil di halaman orang tua.',
      'Apa arti Tuhan sebagai gembala?',
      'Gambar seekor domba kecil.',
      'Tuhan, terima kasih Engkau menjaga kami. Amin.',
      now,
      now,
    );

    // 16. Announcements & In-app notifications
    db.prepare(
      `INSERT INTO announcements (id, church_id, location_id, title, body, audience, published_at, created_by_user_id)
       VALUES ('ann_1', 'ch_demo', NULL, 'Selamat Datang di Pelayanan Sekolah Minggu', 'Orang tua kini dapat memakai QR Check-in dari tab Anak Saya untuk mempercepat proses kedatangan hari Minggu tanpa membagikan data pribadi di dalam kode QR.', 'ALL', ?, 'usr_admin')`,
    ).run(now);

    db.prepare(
      `INSERT INTO notifications (id, church_id, user_id, type, title, body, link_path, channel, is_read, created_at)
       VALUES ('ntf_1', 'ch_demo', 'usr_parent_1', 'WEEKLY_REPORT_SENT', 'Laporan Mingguan Hana Tersedia', 'Ringkasan kelas "Orang Samaria yang Baik Hati" sudah dapat Anda baca dan tanggapi.', '/parent/children', 'IN_APP', 0, ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO notifications (id, church_id, user_id, type, title, body, link_path, channel, is_read, created_at)
       VALUES ('ntf_2', 'ch_demo', 'usr_admin', 'REGISTRATION_PENDING', '1 Pendaftaran & 1 Wali Menunggu Verifikasi', 'Silakan tinjau antrean verifikasi pendaftaran dan undangan wali tambahan.', '/admin/children', 'IN_APP', 0, ?)`,
    ).run(now);
  });

  tx();
  console.log('Seed data sintetis Bertumbuh selesai dibuat.');
}

// Run when executed directly
if (process.argv[1]?.includes('seed')) {
  const db = getDb();
  seedDatabase(db);
  closeDb();
}
