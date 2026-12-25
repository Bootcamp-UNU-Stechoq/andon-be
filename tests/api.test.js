import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import config from '../src/config/env.js';
import { sequelize } from '../src/models/index.js';

// Kasus uji wajib modul P5 + kontrak FE (docs/KONTRAK-API.md di repo FE).
// Kasus P6 (work order, rencana bulanan, sesi shift, Socket.IO) di p6.test.js.
// Data awal dari seeders/: kata sandi semua akun password123.

const api = request(app);
const PASSWORD = 'password123';

async function login(email) {
  const res = await api.post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const cookie = res.headers['set-cookie'].find((value) => value.startsWith('refresh_token='));
  return { token: res.body.data.accessToken, cookie: cookie.split(';')[0], body: res.body };
}

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

let admin;
let operator;
let display;

beforeAll(async () => {
  admin = await login('admin@contoh.id');
  operator = await login('operator@contoh.id');
  display = await login('display@contoh.id');
});

afterAll(async () => {
  await sequelize.close();
});

describe('Autentikasi', () => {
  it('login benar: 200 berisi accessToken dan token; cookie refresh_token HttpOnly', async () => {
    const res = await api.post('/api/v1/auth/login').send({ email: 'admin@contoh.id', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTypeOf('string');
    expect(res.body.data.token).toBe(res.body.data.accessToken);
    expect(res.body.data.user).toEqual({ id: 1, name: 'Admin Pabrik', role: 'Admin' });
    const cookie = res.headers['set-cookie'].find((value) => value.startsWith('refresh_token='));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/);
  });

  it('payload JWT berisi sub dan role saja', () => {
    const payload = jwt.decode(admin.token);
    expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'role', 'sub']);
    expect(payload).toMatchObject({ sub: 1, role: 'Admin' });
  });

  it('kata sandi salah: 401 INVALID_CREDENTIALS', async () => {
    const res = await api.post('/api/v1/auth/login').send({ email: 'admin@contoh.id', password: 'salah123' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('body login tidak valid: 400 VALIDATION_ERROR dengan isu Zod', async () => {
    const res = await api.post('/api/v1/auth/login').send({ email: 'bukan-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((issue) => issue.path[0]).sort()).toEqual(['email', 'password']);
  });

  it('request tanpa token: 401 UNAUTHENTICATED', async () => {
    const res = await api.get('/api/v1/items');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('access token kedaluwarsa: 401 TOKEN_EXPIRED', async () => {
    const expired = jwt.sign({ sub: 1, role: 'Admin' }, config.jwtAccessSecret, { expiresIn: -10 });
    const res = await api.get('/api/v1/items').set(bearer(expired));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('token dengan tanda tangan salah: 401 TOKEN_INVALID', async () => {
    const forged = jwt.sign({ sub: 1, role: 'Admin' }, 'kunci-palsu');
    const res = await api.get('/api/v1/items').set(bearer(forged));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('GET /auth/me mengirim izin', async () => {
    const res = await api.get('/api/v1/auth/me').set(bearer(operator.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      id: 3, name: 'Budi Operator', email: 'operator@contoh.id', nik: '10003', role: 'Operator',
      permissions: ['masterdata:read', 'production:operate', 'workorder:read'],
    });
  });
});

describe('Refresh token', () => {
  it('refresh dengan cookie sah: 200 accessToken baru dan cookie berganti', async () => {
    const session = await login('supervisor@contoh.id');
    const res = await api.post('/api/v1/auth/refresh').set('Cookie', session.cookie);
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTypeOf('string');
    const next = res.headers['set-cookie'][0].split(';')[0];
    expect(next).not.toBe(session.cookie);
  });

  it('cookie lama dipakai lagi: 401 REFRESH_REUSED dan token terbaru ikut mati', async () => {
    const session = await login('supervisor@contoh.id');
    const first = await api.post('/api/v1/auth/refresh').set('Cookie', session.cookie);
    const newest = first.headers['set-cookie'][0].split(';')[0];

    const reused = await api.post('/api/v1/auth/refresh').set('Cookie', session.cookie);
    expect(reused.status).toBe(401);
    expect(reused.body.error.code).toBe('REFRESH_REUSED');

    // Bukti pencabutan keluarga tidak ikut di-rollback
    const after = await api.post('/api/v1/auth/refresh').set('Cookie', newest);
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('REFRESH_REUSED');
  });

  it('refresh tanpa cookie: 401 REFRESH_MISSING', async () => {
    const res = await api.post('/api/v1/auth/refresh');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_MISSING');
  });

  it('logout lalu refresh: 401', async () => {
    const session = await login('supervisor@contoh.id');
    const out = await api.post('/api/v1/auth/logout').set('Cookie', session.cookie);
    expect(out.status).toBe(204);
    expect(out.headers['set-cookie'][0]).toMatch(/refresh_token=;/);
    const res = await api.post('/api/v1/auth/refresh').set('Cookie', session.cookie);
    expect(res.status).toBe(401);
  });

  it('user dinonaktifkan lalu refresh: 401 USER_INACTIVE', async () => {
    const created = await api.post('/api/v1/users').set(bearer(admin.token)).send({
      nik: '20001', name: 'Calon Nonaktif', email: 'nonaktif@contoh.id', password: PASSWORD, roleId: 2, machineIds: [],
    });
    expect(created.status).toBe(201);
    const session = await login('nonaktif@contoh.id');

    const off = await api.patch(`/api/v1/users/${created.body.data.id}`).set(bearer(admin.token)).send({ isActive: false });
    expect(off.status).toBe(200);

    const res = await api.post('/api/v1/auth/refresh').set('Cookie', session.cookie);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('USER_INACTIVE');

    // Access token yang belum kedaluwarsa juga langsung ditolak
    const read = await api.get('/api/v1/items').set(bearer(session.token));
    expect(read.status).toBe(401);
    expect(read.body.error.code).toBe('USER_INACTIVE');
  });

  it('kata sandi diganti: refresh token lama dicabut, kata sandi baru bisa login', async () => {
    const created = await api.post('/api/v1/users').set(bearer(admin.token)).send({
      nik: '20002', name: 'Ganti Sandi', email: 'ganti@contoh.id', password: PASSWORD, roleId: 2,
    });
    expect(created.status).toBe(201);
    const session = await login('ganti@contoh.id');

    const changed = await api.patch(`/api/v1/users/${created.body.data.id}`).set(bearer(admin.token))
      .send({ password: 'sandibaru123' });
    expect(changed.status).toBe(200);

    expect((await api.post('/api/v1/auth/refresh').set('Cookie', session.cookie)).status).toBe(401);
    const relogin = await api.post('/api/v1/auth/login').send({ email: 'ganti@contoh.id', password: 'sandibaru123' });
    expect(relogin.status).toBe(200);
  });
});

describe('Hak akses', () => {
  it('Operator POST /items: 403 FORBIDDEN', async () => {
    const res = await api.post('/api/v1/items').set(bearer(operator.token))
      .send({ partNumber: 'P-900', partName: 'Coba', plannedCtSec: 10 });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('Admin POST /items valid: 201', async () => {
    const res = await api.post('/api/v1/items').set(bearer(admin.token))
      .send({ partNumber: 'P-005', partName: 'Bracket', plannedCtSec: 20.5 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ partNumber: 'P-005', plannedCtSec: 20.5, isActive: true });
  });

  it('Display boleh GET /machines (andon:read) tetapi tidak boleh GET /items', async () => {
    expect((await api.get('/api/v1/machines').set(bearer(display.token))).status).toBe(200);
    expect((await api.get('/api/v1/items').set(bearer(display.token))).status).toBe(403);
  });

  it('daftar pengguna butuh user:read: Operator dan Supervisor 403, Admin 200', async () => {
    const supervisor = await login('supervisor@contoh.id');
    expect((await api.get('/api/v1/users').set(bearer(operator.token))).status).toBe(403);
    expect((await api.get('/api/v1/users/1').set(bearer(supervisor.token))).status).toBe(403);
    expect((await api.get('/api/v1/users').set(bearer(admin.token))).status).toBe(200);
  });

  it('DELETE ditolak 405: masterdata dinonaktifkan, bukan dihapus', async () => {
    const res = await api.delete('/api/v1/items/1').set(bearer(admin.token));
    expect(res.status).toBe(405);
    expect(res.body.error.code).toBe('METHOD_NOT_ALLOWED');
  });
});

describe('Filter baris work order', () => {
  it('Operator hanya menerima work order mesinnya, ?machineId diabaikan', async () => {
    const res = await api.get('/api/v1/work-orders?machineId=3&limit=100').set(bearer(operator.token));
    expect(res.status).toBe(200);
    // Operator memegang MC-01 (id 1) dan MC-02 (id 2); MC-03 tidak pernah ikut
    expect(new Set(res.body.data.map((row) => row.machineId))).toEqual(new Set([1, 2]));
    expect(res.body.data[0].machine).toHaveProperty('code');
    expect(res.body.data[0].item.plannedCtSec).toBeTypeOf('number');
  });

  it('Operator membuka work order mesin lain: 404, bukan 403', async () => {
    const res = await api.get('/api/v1/work-orders/3').set(bearer(operator.token));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('mengganti nama peran Operator tidak membuka work order semua mesin', async () => {
    const rename = (name) => api.patch('/api/v1/roles/3').set(bearer(admin.token)).send({ name });
    expect((await rename('Operator Line A')).status).toBe(200);
    try {
      // Token lama (nama peran lama) dan token baru sama-sama tetap dibatasi
      for (const token of [operator.token, (await login('operator@contoh.id')).token]) {
        const res = await api.get('/api/v1/work-orders?limit=100').set(bearer(token));
        expect(res.status).toBe(200);
        expect(new Set(res.body.data.map((row) => row.machineId))).toEqual(new Set([1, 2]));
      }
    } finally {
      await rename('Operator');
    }
  });

  it('Supervisor boleh memfilter dengan machineId dan status', async () => {
    const supervisor = await login('supervisor@contoh.id');
    const res = await api.get('/api/v1/work-orders?machineId=1&status=APPROVED&limit=100').set(bearer(supervisor.token));
    expect(res.body.data.map((row) => row.id)).toContain(1);
    expect(res.body.data.every((row) => row.machineId === 1 && row.status === 'APPROVED')).toBe(true);
  });
});

describe('Masterdata', () => {
  it('daftar dengan search, active, dan paginasi sesuai amplop { data, meta }', async () => {
    const res = await api.get('/api/v1/shifts?active=true&limit=1&page=2').set(bearer(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 2, limit: 1, total: 2 });
    expect(res.body.data).toHaveLength(1);
  });

  it('GET /users/:id tidak berisi passwordHash', async () => {
    const res = await api.get('/api/v1/users/3').set(bearer(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.data).not.toHaveProperty('passwordHash');
    expect(res.body.data).not.toHaveProperty('password');
    expect(res.body.data.machineIds).toEqual([1, 2]);
    expect(res.body.data.nik).toBe('10003');
  });

  it('shift 21:00–23:00 saat ada 22:00–06:00: 409 SHIFT_OVERLAP', async () => {
    const res = await api.post('/api/v1/shifts').set(bearer(admin.token))
      .send({ name: 'Sore', startTime: '21:00', endTime: '23:00', breakMinutes: 0 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SHIFT_OVERLAP');
  });

  it('shift Siang 14:00–22:00 mengisi celah: 201', async () => {
    const res = await api.post('/api/v1/shifts').set(bearer(admin.token))
      .send({ name: 'Siang', startTime: '14:00', endTime: '22:00', breakMinutes: 30 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Siang', isActive: true });
  });

  it('nama shift ganda (beda huruf besar/kecil): 409 SHIFT_NAME_TAKEN', async () => {
    const res = await api.post('/api/v1/shifts').set(bearer(admin.token))
      .send({ name: 'pagi', startTime: '01:00', endTime: '02:00', breakMinutes: 0 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SHIFT_NAME_TAKEN');
  });

  it('mengaktifkan Non-shift yang bentrok: 409 SHIFT_OVERLAP', async () => {
    const res = await api.patch('/api/v1/shifts/3').set(bearer(admin.token)).send({ isActive: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SHIFT_OVERLAP');
  });

  it('istirahat lebih lama dari shift: 400 dengan path breakMinutes', async () => {
    const res = await api.patch('/api/v1/shifts/1').set(bearer(admin.token)).send({ breakMinutes: 600 });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toEqual(['breakMinutes']);
  });

  it('PATCH sebagian field mempertahankan field lain', async () => {
    const res = await api.patch('/api/v1/machines/3').set(bearer(admin.token)).send({ name: 'Press 03 Baru' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ code: 'MC-03', name: 'Press 03 Baru', line: 'Line B' });
  });

  it('kode duplikat memakai kode khusus entitas', async () => {
    const cases = [
      ['/machines', { code: 'mc-01', name: 'X', line: 'L' }, 400], // awalan harus MC- (huruf besar)
      ['/machines', { code: 'MC-01', name: 'X', line: 'L' }, 'MACHINE_CODE_TAKEN'],
      ['/items', { partNumber: 'p-001', partName: 'X', plannedCtSec: 1 }, 'ITEM_PART_NUMBER_TAKEN'],
      ['/abnormalities', { code: 'AB-01', name: 'X', causeGroup: 'MAN' }, 'ABNORMALITY_CODE_TAKEN'],
      ['/production-setups', { code: 'ST-01', name: 'X', standardMinutes: 5 }, 'PRODUCTION_SETUP_CODE_TAKEN'],
      ['/defects', { code: 'DF-01', name: 'X', action: 'SCRAP' }, 'DEFECT_CODE_TAKEN'],
      ['/users', { nik: '29999', name: 'X', email: 'ADMIN@contoh.id', password: PASSWORD, roleId: 1 }, 'USER_EMAIL_TAKEN'],
      ['/users', { nik: '10001', name: 'X', email: 'baru@contoh.id', password: PASSWORD, roleId: 1 }, 'USER_NIK_TAKEN'],
    ];
    for (const [path, body, expected] of cases) {
      const res = await api.post(`/api/v1${path}`).set(bearer(admin.token)).send(body);
      if (typeof expected === 'number') expect(res.status, path).toBe(expected);
      else expect([res.status, res.body.error.code], path).toEqual([409, expected]);
    }
  });

  it('menonaktifkan peran yang masih dipakai: 409 ROLE_IN_USE', async () => {
    const res = await api.patch('/api/v1/roles/3').set(bearer(admin.token)).send({ isActive: false });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ROLE_IN_USE');
  });

  it('pengguna baru: email disimpan huruf kecil, mesin tersimpan, bisa login', async () => {
    const res = await api.post('/api/v1/users').set(bearer(admin.token)).send({
      nik: 'op-0042', name: 'Operator Baru', email: 'Op.Baru@Contoh.id', password: PASSWORD, roleId: 3, machineIds: [3],
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ nik: 'OP-0042', email: 'op.baru@contoh.id', machineIds: [3] });
    await login('op.baru@contoh.id');
  });

  it('ubah pengguna tanpa kata sandi tidak menimpa kata sandi lama', async () => {
    const res = await api.patch('/api/v1/users/3').set(bearer(admin.token)).send({ name: 'Budi O.', password: '' });
    expect(res.status).toBe(200);
    await login('operator@contoh.id');
  });

  it('peran atau mesin yang tidak ada: 400 dengan path field', async () => {
    const res = await api.post('/api/v1/users').set(bearer(admin.token)).send({
      nik: '29998', name: 'X', email: 'x@contoh.id', password: PASSWORD, roleId: 99, machineIds: [99],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((issue) => issue.path[0])).toEqual(['roleId', 'machineIds']);
  });

  it('ID bukan angka: 400, data tidak ada: 404', async () => {
    expect((await api.get('/api/v1/items/abc').set(bearer(admin.token))).status).toBe(400);
    expect((await api.get('/api/v1/items/9999').set(bearer(admin.token))).status).toBe(404);
  });
});

describe('Aturan masterdata per entitas', () => {
  it('mesin menyimpan daftar item (machine_items)', async () => {
    const seeded = await api.get('/api/v1/machines/1').set(bearer(admin.token));
    expect(seeded.body.data.itemIds).toEqual([1, 2]);

    const created = await api.post('/api/v1/machines').set(bearer(admin.token))
      .send({ code: 'MC-50', name: 'Press 50', line: 'Line C', itemIds: [3, 1, 3] });
    expect(created.status).toBe(201);
    expect(created.body.data.itemIds).toEqual([1, 3]);

    // PATCH sebagian field tidak menghapus daftar item
    const renamed = await api.patch(`/api/v1/machines/${created.body.data.id}`).set(bearer(admin.token))
      .send({ name: 'Press 50 Baru' });
    expect(renamed.body.data.itemIds).toEqual([1, 3]);

    const missing = await api.post('/api/v1/machines').set(bearer(admin.token))
      .send({ code: 'MC-51', name: 'X', line: 'L', itemIds: [999] });
    expect(missing.status).toBe(400);
    expect(missing.body.error.details[0].path).toEqual(['itemIds']);
  });

  it('abnormality: kelompok penyebab dari daftar tetap', async () => {
    const bad = await api.post('/api/v1/abnormalities').set(bearer(admin.token))
      .send({ code: 'AB-50', name: 'Hujan', causeGroup: 'CUACA' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0].path).toEqual(['causeGroup']);

    const ok = await api.post('/api/v1/abnormalities').set(bearer(admin.token))
      .send({ code: 'AB-50', name: 'Operator belum terlatih', causeGroup: 'MAN' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.causeGroup).toBe('MAN');
  });

  it('defect: tindakan dari daftar tetap', async () => {
    const bad = await api.post('/api/v1/defects').set(bearer(admin.token))
      .send({ code: 'DF-50', name: 'Gores', action: 'BUANG' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0].path).toEqual(['action']);

    const seeded = await api.get('/api/v1/defects/2').set(bearer(operator.token));
    expect(seeded.body.data.action).toBe('REWORK');
  });

  it('setup produksi: waktu standar > 0', async () => {
    for (const standardMinutes of [0, -5, 2.5]) {
      const res = await api.post('/api/v1/production-setups').set(bearer(admin.token))
        .send({ code: 'ST-50', name: 'Ganti nozzle', standardMinutes });
      expect(res.status, String(standardMinutes)).toBe(400);
      expect(res.body.error.details[0].path).toEqual(['standardMinutes']);
    }
    const ok = await api.post('/api/v1/production-setups').set(bearer(admin.token))
      .send({ code: 'ST-50', name: 'Ganti nozzle', standardMinutes: 20 });
    expect(ok.status).toBe(201);
  });

  it('pengguna: NIK wajib dan hanya huruf, angka, tanda -', async () => {
    const res = await api.post('/api/v1/users').set(bearer(admin.token))
      .send({ nik: '12 34', name: 'X', email: 'nik@contoh.id', password: PASSWORD, roleId: 3 });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toEqual(['nik']);
  });
});

describe('CORS', () => {
  it('origin FE diizinkan dengan credentials; origin lain tidak', async () => {
    const ok = await api.options('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'POST');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');

    const other = await api.options('/api/v1/auth/refresh')
      .set('Origin', 'http://jahat.example').set('Access-Control-Request-Method', 'POST');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });
});
