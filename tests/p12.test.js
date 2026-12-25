import http from 'node:http';
import crypto from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { io as connectSocket } from 'socket.io-client';
import app from '../src/app.js';
import { attachRealtime } from '../src/realtime/index.js';
import {
  AuditLog, Defect, IngestError, Machine, MachineConnection, OeeHourly, OeeShift, RefreshToken, ShiftSession, WorkOrder, WorkOrderHistory,
} from '../src/models/index.js';
import * as connectionRepo from '../src/repositories/connection.repository.js';
import { diff } from '../src/services/audit.service.js';
import { overdueInfo, shiftEndAfter } from '../src/services/overview.service.js';
import * as oeeService from '../src/services/oee.service.js';
import { cleanOnce } from '../src/workers/housekeeping.js';

// Kasus uji P12 (kelas produksi):
//   1. keamanan: header, batas percobaan login, ganti kata sandi, admin terkunci
//   2. audit perubahan masterdata
//   3. papan seluruh mesin (REST dan Socket.IO) dan ringkasan beranda
//   4. akhiri paksa shift yang lupa ditutup
//   5. pembersihan harian

const api = request(app);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const signIn = (email, password = 'password123') => api.post('/api/v1/auth/login').send({ email, password });
const login = async (email, password) => (await signIn(email, password)).body.data.accessToken;
const cookieOf = (res) => res.headers['set-cookie'][0].split(';')[0];
const HOUR = 3_600_000;

let admin;
let supervisor;
let operator;
let display;

beforeAll(async () => {
  [admin, supervisor, operator, display] = await Promise.all(
    ['admin', 'supervisor', 'operator', 'display'].map((name) => login(`${name}@contoh.id`)),
  );
});

/** Pengguna Operator baru agar akun seeder tidak berubah untuk tes lain. */
let sequence = 0;
async function createUser(extra = {}) {
  sequence += 1;
  const res = await api.post('/api/v1/users').set(bearer(admin)).send({
    nik: `P12-${sequence}`, name: `Uji ${sequence}`, email: `uji${sequence}@contoh.id`, password: 'rahasia-lama', roleId: 3, ...extra,
  });
  expect(res.status).toBe(201);
  return res.body.data;
}

describe('keamanan HTTP', () => {
  it('header keamanan terpasang, x-powered-by tidak ada, API tidak disimpan cache', async () => {
    const res = await api.get('/api/v1/auth/me').set(bearer(admin));
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeTruthy();
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('body terlalu besar 413, alamat rusak 400; bukan 500', async () => {
    const big = await api.post('/api/v1/auth/login').send({ email: 'a@contoh.id', password: 'x'.repeat(200_000) });
    expect([big.status, big.body.error.code]).toEqual([413, 'PAYLOAD_TOO_LARGE']);
    const bad = await api.get('/api/v1/shifts/%E0%A4%A').set(bearer(admin));
    expect([bad.status, bad.body.error.code]).toEqual([400, 'BAD_REQUEST']);
  });

  it('login gagal ke-11 ditolak 429 dengan Retry-After, akun lain tidak ikut terkunci', async () => {
    const { email } = await createUser();
    for (let i = 0; i < 10; i += 1) expect((await signIn(email, 'salah')).status).toBe(401);
    const blocked = await signIn(email, 'rahasia-lama');
    expect([blocked.status, blocked.body.error.code]).toEqual([429, 'TOO_MANY_ATTEMPTS']);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await signIn('operator@contoh.id')).status).toBe(200);
  });
});

describe('ganti kata sandi sendiri', () => {
  const change = (token, body) => api.post('/api/v1/auth/change-password').set(bearer(token)).send(body);

  it('kata sandi lama salah atau baru terlalu pendek: 400 per field', async () => {
    const { email } = await createUser();
    const token = await login(email, 'rahasia-lama');
    const wrong = await change(token, { currentPassword: 'salah', newPassword: 'rahasia-baru' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details[0].path).toEqual(['currentPassword']);
    const short = await change(token, { currentPassword: 'rahasia-lama', newPassword: 'pendek' });
    expect(short.body.error.details[0].path).toEqual(['newPassword']);
    const same = await change(token, { currentPassword: 'rahasia-lama', newPassword: 'rahasia-lama' });
    expect(same.body.error.details[0].path).toEqual(['newPassword']);
  });

  it('berhasil: sesi ini mendapat token baru, sesi di perangkat lain dicabut', async () => {
    const { email, id } = await createUser();
    const other = await signIn(email, 'rahasia-lama');
    const res = await change(await login(email, 'rahasia-lama'), { currentPassword: 'rahasia-lama', newPassword: 'rahasia-baru' });
    expect(res.status).toBe(200);
    expect((await api.get('/api/v1/auth/me').set(bearer(res.body.data.accessToken))).status).toBe(200);

    expect((await api.post('/api/v1/auth/refresh').set('Cookie', cookieOf(res))).status).toBe(200);
    expect((await api.post('/api/v1/auth/refresh').set('Cookie', cookieOf(other))).status).toBe(401);
    expect((await signIn(email, 'rahasia-lama')).status).toBe(401);
    expect((await signIn(email, 'rahasia-baru')).status).toBe(200);

    const log = await AuditLog.findOne({ where: { entity: 'users', entityId: id, action: 'UPDATE' } });
    expect(log.userId).toBe(id);
    expect(log.changes).toEqual([{ field: 'password', from: null, to: null }]);
  });

  it('wajib login', async () => {
    expect((await api.post('/api/v1/auth/change-password').send({})).status).toBe(401);
  });
});

describe('admin tidak bisa mengunci dirinya sendiri', () => {
  it('menonaktifkan akun atau mengubah peran sendiri: 409 SELF_LOCKOUT', async () => {
    for (const body of [{ isActive: false }, { roleId: 3 }]) {
      const res = await api.patch('/api/v1/users/1').set(bearer(admin)).send(body);
      expect([res.status, res.body.error.code]).toEqual([409, 'SELF_LOCKOUT']);
    }
    expect((await api.patch('/api/v1/users/1').set(bearer(admin)).send({ name: 'Admin Pabrik' })).status).toBe(200);
  });
});

describe('audit', () => {
  it('diff hanya memuat field yang berubah, tanpa id dan waktu', () => {
    expect(diff({ id: 1, name: 'A', itemIds: [1], updatedAt: 1 }, { id: 1, name: 'B', itemIds: [1], updatedAt: 2 }))
      .toEqual([{ field: 'name', from: 'A', to: 'B' }]);
  });

  it('buat dan ubah tercatat beserta pelaku; PATCH tanpa perubahan dan yang ditolak tidak', async () => {
    const created = (await api.post('/api/v1/defects').set(bearer(admin)).send({ code: 'DF-P12', name: 'Uji audit', action: 'SCRAP' })).body.data;
    const patch = (body) => api.patch(`/api/v1/defects/${created.id}`).set(bearer(admin)).send(body);
    await patch({ name: 'Uji audit 2' });
    await patch({ name: 'Uji audit 2' });
    expect((await patch({ code: 'SALAH' })).status).toBe(400);

    const res = await api.get(`/api/v1/audit-logs?entity=defects&entityId=${created.id}`).set(bearer(admin));
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(2);
    expect(res.body.data[0]).toMatchObject({
      action: 'UPDATE', entityLabel: 'DF-P12', user: { id: 1 }, changes: [{ field: 'name', from: 'Uji audit', to: 'Uji audit 2' }],
    });
    expect(res.body.data[1].action).toBe('CREATE');
  });

  it('reset kata sandi oleh admin tercatat tanpa hash', async () => {
    const user = await createUser();
    await api.patch(`/api/v1/users/${user.id}`).set(bearer(admin)).send({ password: 'rahasia-baru' });
    const [log] = (await api.get(`/api/v1/audit-logs?entity=users&entityId=${user.id}`).set(bearer(admin))).body.data;
    expect(log.changes).toEqual([{ field: 'password', from: null, to: null }]);
    expect(JSON.stringify(log)).not.toContain('$2');
  });

  it('hanya audit:read; filter salah 400', async () => {
    expect((await api.get('/api/v1/audit-logs').set(bearer(supervisor))).status).toBe(403);
    const bad = await api.get('/api/v1/audit-logs?from=2026-02-30').set(bearer(admin));
    expect([bad.status, bad.body.error.code]).toEqual([400, 'INVALID_FILTER']);
  });
});

describe('deteksi shift lupa ditutup (fungsi murni)', () => {
  const at = (value) => Date.parse(value);

  it('jam selesai pertama setelah mulai, termasuk shift malam', () => {
    expect(new Date(shiftEndAfter(at('2027-07-01T07:05:00+07:00'), '14:00')).toISOString()).toBe('2027-07-01T07:00:00.000Z');
    expect(new Date(shiftEndAfter(at('2027-07-01T22:10:00+07:00'), '06:00')).toISOString()).toBe('2027-07-01T23:00:00.000Z');
    // Terlambat mulai lewat tengah malam: selesai pagi itu juga, bukan keesokan harinya
    expect(new Date(shiftEndAfter(at('2027-07-02T00:30:00+07:00'), '06:00')).toISOString()).toBe('2027-07-01T23:00:00.000Z');
  });

  it('terlambat 2 jam setelah shift selesai; saran waktu tidak sebelum kejadian terakhir', () => {
    const startedAt = at('2027-07-01T07:00:00+07:00');
    const info = (now, lastEventAt = startedAt) => overdueInfo({ startedAt, lastEventAt, shiftEndTime: '14:00', now: at(now) });
    expect(info('2027-07-01T15:59:00+07:00').overdue).toBe(false);
    expect(info('2027-07-01T16:01:00+07:00')).toEqual({ overdue: true, suggestedFinishAt: '2027-07-01T07:00:00.000Z' });
    expect(info('2027-07-01T16:01:00+07:00', at('2027-07-01T14:20:00+07:00')).suggestedFinishAt).toBe('2027-07-01T07:20:00.000Z');
  });

  it('tanpa shift: batas 12 jam', () => {
    const startedAt = at('2027-07-01T07:00:00+07:00');
    const info = (hours) => overdueInfo({ startedAt, lastEventAt: startedAt, shiftEndTime: null, now: startedAt + hours * HOUR });
    expect(info(11.9).overdue).toBe(false);
    expect(info(12.1).overdue).toBe(true);
  });
});

/** Sesi baru di MC-02 lewat alur biasa. */
async function startShift() {
  const machine = await Machine.findOne({ where: { code: 'MC-02' }, include: ['items'] });
  const created = await api.post('/api/v1/work-orders').set(bearer(supervisor)).send({
    productionDate: new Date(Date.now() + 7 * HOUR).toISOString().slice(0, 10), shiftId: 1, machineId: machine.id, itemId: machine.items[0].id, planQty: 100,
  });
  const { id } = created.body.data;
  await api.post(`/api/v1/work-orders/${id}/submit`).set(bearer(supervisor));
  await api.post(`/api/v1/work-orders/${id}/approve`).set(bearer(supervisor));
  const started = await api.post('/api/v1/shift-sessions').set(bearer(operator)).send({ workOrderId: id });
  expect(started.status).toBe(201);
  return started.body.data;
}

describe('papan seluruh mesin dan beranda', () => {
  let server;
  let url;
  const sockets = [];

  beforeAll(async () => {
    server = http.createServer(app);
    server.realtime = attachRealtime(server);
    await new Promise((resolve) => { server.listen(0, resolve); });
    url = `http://localhost:${server.address().port}`;
  });
  afterAll(async () => {
    for (const socket of sockets) socket.close();
    await new Promise((resolve) => { server.realtime.close(() => resolve()); });
  });

  function connect(namespace, token) {
    const socket = connectSocket(`${url}${namespace}`, { auth: { token }, transports: ['websocket'], reconnection: false });
    sockets.push(socket);
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  }
  const next = (socket, event, test) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`tidak ada ${event}`)), 4000);
    socket.on(event, function listen(payload) {
      if (!test(payload)) return;
      clearTimeout(timer);
      socket.off(event, listen);
      resolve(payload);
    });
  });

  it('REST: semua mesin aktif, mesin tanpa shift IDLE; Operator 403', async () => {
    const res = await api.get('/api/v1/andon/overview').set(bearer(display));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(await Machine.count({ where: { isActive: true } }));
    const idle = res.body.data.find((row) => row.machine.code === 'MC-02');
    expect(idle).toMatchObject({ state: 'IDLE', session: null, workOrder: null, kpi: null, abnormality: null });
    expect((await api.get('/api/v1/andon/overview').set(bearer(operator))).status).toBe(403);
  });

  it('socket: papan menerima start shift, Shoot, abnormality, lalu berhenti setelah unsubscribe', async () => {
    const screen = await connect('/andon', display);
    const first = await screen.timeout(3000).emitWithAck('overview:subscribe');
    expect(first.ok).toBe(true);
    expect(first.machines.map((row) => row.machine.code)).toContain('MC-02');

    const isMine = (test) => (row) => row.machine.code === 'MC-02' && test(row);
    const running = next(screen, 'overview:change', isMine((row) => row.state === 'RUNNING'));
    const session = await startShift();
    expect(await running).toMatchObject({ session: { id: session.id, output: 0, overdue: false }, workOrder: { plannedQty: 100 } });

    const tablet = await connect('/production', operator);
    await tablet.timeout(3000).emitWithAck('join', { shiftSessionId: session.id });
    const event = (extra) => ({ messageId: crypto.randomUUID(), shiftSessionId: session.id, occurredAt: new Date().toISOString(), ...extra });
    const counted = next(screen, 'overview:change', isMine((row) => row.session.output === 2 && row.isConnected));
    await tablet.timeout(3000).emitWithAck('shoot', event());
    await tablet.timeout(3000).emitWithAck('shoot', event());
    // Shift baru beberapa detik: jatah break 60 menit belum boleh mengosongkan OEE
    expect((await counted).kpi).toMatchObject({ quality: 1, insufficientData: false });

    const stopped = next(screen, 'overview:change', isMine((row) => row.state === 'STOP'));
    await tablet.timeout(3000).emitWithAck('state', event({ event: 'ABNORMALITY_START', abnormalityId: 1 }));
    expect((await stopped).abnormality.code).toBe('AB-01');

    screen.emit('overview:unsubscribe');
    let late = false;
    screen.on('overview:change', () => { late = true; });
    await tablet.timeout(3000).emitWithAck('state', event({ event: 'ABNORMALITY_END' }));
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    expect(late).toBe(false);

    // Mesin yang sedang berjalan tidak bisa dinonaktifkan
    const res = await api.patch(`/api/v1/machines/${session.machineId}`).set(bearer(admin)).send({ isActive: false });
    expect([res.status, res.body.error.code]).toEqual([409, 'MACHINE_IN_USE']);
  });

  it('server menyala lagi: sisa status tersambung dihapus, waktu terakhir terlihat tetap', async () => {
    const machine = await Machine.findOne({ where: { code: 'MC-03' } });
    await connectionRepo.markConnected(machine.id);
    const before = await MachineConnection.findByPk(machine.id);
    await connectionRepo.resetAll();
    const after = await MachineConnection.findByPk(machine.id);
    expect(after.isConnected).toBe(false);
    expect(after.lastSeenAt).toEqual(before.lastSeenAt);
  });

  it('beranda: hari ini termasuk shift berjalan, OEE 7 hari sama dengan laporan', async () => {
    const res = await api.get('/api/v1/dashboard').set(bearer(supervisor));
    expect(res.status).toBe(200);
    const { data } = res.body;
    expect(data.production.actual).toBeGreaterThanOrEqual(2);
    expect(data.production.plan).toBeGreaterThanOrEqual(100);
    expect(data.workOrders.today.IN_PROGRESS).toBeGreaterThanOrEqual(1);
    expect(data.workOrders.waitingApproval).toBe(await WorkOrder.count({ where: { status: 'WAITING_APPROVAL' } }));
    const report = await api.get(`/api/v1/reports/oee?from=${data.oee.from}&to=${data.oee.to}`).set(bearer(supervisor));
    expect(data.oee.summary).toEqual(report.body.data.summary);
    expect((await api.get('/api/v1/dashboard').set(bearer(operator))).status).toBe(403);
  });

  it('akun dinonaktifkan: socket yang sudah tersambung diputus server', async () => {
    const user = await createUser({ roleId: 4 });
    const screen = await connect('/andon', await login(user.email, 'rahasia-lama'));
    const gone = new Promise((resolve) => { screen.once('disconnect', resolve); });
    await api.patch(`/api/v1/users/${user.id}`).set(bearer(admin)).send({ isActive: false });
    expect(await gone).toBe('io server disconnect');
  });
});

describe('akhiri paksa shift', () => {
  const force = (token, id, body) => api.post(`/api/v1/shift-sessions/${id}/force-finish`).set(bearer(token)).send(body);

  it('mundur ke waktu tertentu: KPI terkunci, WO selesai, baris jam setelahnya hilang', async () => {
    const open = await ShiftSession.findOne({ where: { finishedAt: null }, include: [], order: [['id', 'DESC']] });
    const lastEvent = open.stateSince.getTime();
    // Seolah cron sudah menulis jam berikutnya
    const later = new Date(Math.ceil(Date.now() / HOUR) * HOUR);
    await oeeService.refreshHourly(open, { now: new Date(later.getTime() + 1000) });
    expect(await OeeHourly.count({ where: { shiftSessionId: open.id, hourStart: later } })).toBe(1);

    expect((await force(operator, open.id, { reason: 'x' })).status).toBe(403);
    expect((await force(supervisor, open.id, {})).body.error.code).toBe('REASON_REQUIRED');
    const early = await force(supervisor, open.id, { reason: 'Lupa', finishedAt: new Date(lastEvent - 1000).toISOString() });
    expect([early.status, early.body.error.code]).toEqual([422, 'INVALID_TIME']);

    const finishedAt = new Date(lastEvent + 100).toISOString();
    const res = await force(supervisor, open.id, { reason: 'Operator lupa finish shift', finishedAt });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ finishedAt, state: 'IDLE', workOrder: { status: 'FINISHED' } });
    expect(await OeeShift.count({ where: { shiftSessionId: open.id } })).toBe(1);
    expect(await OeeHourly.count({ where: { shiftSessionId: open.id, hourStart: later } })).toBe(0);
    const history = await WorkOrderHistory.findOne({ where: { workOrderId: open.workOrderId, action: 'FORCE_FINISH' } });
    expect(history).toMatchObject({ reason: 'Operator lupa finish shift', userId: 2, toStatus: 'FINISHED' });

    expect((await force(supervisor, open.id, { reason: 'lagi' })).body.error.code).toBe('SESSION_CLOSED');
    expect((await force(supervisor, 999999, { reason: 'x' })).status).toBe(404);
  });
});

describe('riwayat shift Operator', () => {
  const list = async (token, query) => (await api.get('/api/v1/shift-sessions').query(query).set(bearer(token))).body;

  it('open=false hanya yang sudah diakhiri; mine=true hanya milik sendiri', async () => {
    const [all, closed, mine] = await Promise.all([list(operator, {}), list(operator, { open: 'false' }), list(operator, { open: 'false', mine: 'true' })]);
    expect(closed.data.length).toBeGreaterThan(0);
    expect(closed.data.every((row) => row.finishedAt)).toBe(true);
    expect(closed.meta.total).toBeLessThanOrEqual(all.meta.total);
    expect(mine.meta.total).toBe(closed.meta.total);
    expect(mine.data.every((row) => row.operatorId === 3)).toBe(true);

    // Rekan di mesin yang sama melihat sesi mesin itu, tetapi bukan sebagai miliknya
    const colleague = await createUser({ machineIds: [1, 2] });
    const token = await login(colleague.email, 'rahasia-lama');
    expect((await list(token, { open: 'false' })).meta.total).toBe(closed.meta.total);
    expect((await list(token, { open: 'false', mine: 'true' })).meta.total).toBe(0);
  });
});

describe('pembersihan harian', () => {
  it('menghapus token kedaluwarsa > 30 hari dan penolakan lama, menyimpan sisanya', async () => {
    const token = (days) => RefreshToken.create({
      userId: 3, familyId: crypto.randomUUID(), tokenHash: crypto.randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + days * 24 * HOUR),
    });
    const [old, recent, active] = [await token(-31), await token(-29), await token(5)];
    // Rantai rotasi: token lama menunjuk penggantinya
    const older = await token(-32);
    await older.update({ replacedById: old.id });
    const error = await IngestError.create({ event: 'shoot', code: 'NOT_FOUND', message: 'uji' });
    await IngestError.update({ createdAt: new Date(Date.now() - 91 * 24 * HOUR) }, { where: { id: error.id }, silent: true });

    const cleaned = await cleanOnce();
    expect(cleaned.refreshTokens).toBeGreaterThanOrEqual(2);
    expect(await RefreshToken.count({ where: { id: [old.id, older.id] } })).toBe(0);
    expect(await RefreshToken.count({ where: { id: [recent.id, active.id] } })).toBe(2);
    expect(await Defect.count()).toBeGreaterThan(0);
  });
});
