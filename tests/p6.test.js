import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as connectSocket } from 'socket.io-client';
import app from '../src/app.js';
import config from '../src/config/env.js';
import { attachRealtime } from '../src/realtime/index.js';
import { buildTemplate } from '../src/services/planWorkbook.js';
import { sequelize, ProductionCycle } from '../src/models/index.js';

// Kasus uji P6: rencana bulanan, work order harian, sesi shift, Socket.IO /production.
// Data uji memakai bulan 2027-03 agar tidak bentrok dengan data contoh kelas
// (2026-11/2026-12) dan tidak bergantung pada urutan berkas tes.

const api = request(app);
const PASSWORD = 'password123';
const SAMPLES = path.join(import.meta.dirname, '..', 'docs', 'contoh');

async function login(email) {
  const res = await api.post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return res.body.data.accessToken;
}
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

let admin;
let supervisor;
let operator;
let server;
let baseUrl;
const sockets = [];

beforeAll(async () => {
  [admin, supervisor, operator] = await Promise.all(
    ['admin@contoh.id', 'supervisor@contoh.id', 'operator@contoh.id'].map(login),
  );
  server = http.createServer(app);
  attachRealtime(server);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}`;
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  await new Promise((resolve) => server.close(resolve));
  await sequelize.close();
});

// ---------------------------------------------------------------------------
// Bantuan
// ---------------------------------------------------------------------------

const upload = (url, token, { buffer, name = 'rencana.xlsx', month = '2027-03' } = {}) => {
  const req = api.post(url).set(bearer(token));
  if (month !== null) req.field('month', month);
  return buffer ? req.attach('file', buffer, name) : req;
};

const xlsx = (rows) => buildTemplate(rows);
const sample = (name) => fs.readFileSync(path.join(SAMPLES, `rencana-2026-12-${name}.xlsx`));

/** WO baru berstatus tertentu di mesin MC-02 (item P-002), lewat API. */
async function workOrderWithStatus(status, { productionDate = '2027-03-20', machineId = 2, itemId = 2 } = {}) {
  const created = await api.post('/api/v1/work-orders').set(bearer(supervisor))
    .send({ productionDate, shiftId: 1, machineId, itemId, planQty: 100 });
  expect(created.status).toBe(201);
  const wo = created.body.data;
  const steps = { DRAFT: [], WAITING_APPROVAL: ['submit'], APPROVED: ['submit', 'approve'] }[status];
  for (const action of steps) {
    const res = await api.post(`/api/v1/work-orders/${wo.id}/${action}`).set(bearer(supervisor)).send({});
    expect(res.status).toBe(200);
  }
  return wo;
}

function socketFor(token, { namespace = '/production' } = {}) {
  const socket = connectSocket(`${baseUrl}${namespace}`, {
    auth: token === undefined ? {} : { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  sockets.push(socket);
  return socket;
}

const connected = (socket) => new Promise((resolve, reject) => {
  socket.once('connect', () => resolve(socket));
  socket.once('connect_error', reject);
});

const rejection = (socket) => new Promise((resolve) => {
  socket.once('connect_error', (err) => resolve(err));
});

const shoot = (socket, shiftSessionId, extra = {}) => socket.timeout(5000).emitWithAck('shoot', {
  messageId: crypto.randomUUID(), shiftSessionId, occurredAt: new Date().toISOString(), ...extra,
});

// ---------------------------------------------------------------------------
// Rencana bulanan
// ---------------------------------------------------------------------------

describe('Rencana bulanan: pratinjau dan simpan', () => {
  const MARCH = [
    [new Date(Date.UTC(2027, 2, 1)), 'MC-01', 'P-001', 'Pagi', 800, 30, 15],
    [new Date(Date.UTC(2027, 2, 1)), 'MC-02', 'P-002', 'Pagi', 500, null, null], // CT dan dandori kosong
    ['2027-03-02', 'mc-01', 'p-002', 'malam', 600, 45, 0], // teks; huruf kecil tetap cocok
    ['03/03/2027', 'MC-03', 'P-003', 'Pagi', 6000, 4, 10], // DD/MM/YYYY
  ];

  it('tanpa berkas: 400 VALIDATION_ERROR dengan path file', async () => {
    const res = await upload('/api/v1/monthly-plans/preview', supervisor);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toEqual(['file']);
  });

  it('bulan tidak valid: 400 VALIDATION_ERROR dengan path month', async () => {
    const res = await upload('/api/v1/monthly-plans/preview', supervisor, { buffer: await xlsx(MARCH), month: '2027-13' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toEqual(['month']);
  });

  it('bukan .xlsx, rusak, atau judul kolom kurang: 400 INVALID_FILE', async () => {
    const csv = await upload('/api/v1/monthly-plans/preview', supervisor, { buffer: Buffer.from('a,b'), name: 'rencana.csv' });
    expect(csv.body.error.code).toBe('INVALID_FILE');
    const broken = await upload('/api/v1/monthly-plans/preview', supervisor, { buffer: Buffer.from('bukan zip') });
    expect(broken.body.error.code).toBe('INVALID_FILE');

    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('x').addRow(['Tanggal', 'Mesin']);
    const noHeader = await upload('/api/v1/monthly-plans/preview', supervisor, { buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
    expect(noHeader.status).toBe(400);
    expect(noHeader.body.error.code).toBe('INVALID_FILE');
    expect(noHeader.body.error.message).toMatch(/Part, Shift, Rencana/);
  });

  it('Operator tidak boleh mengunggah rencana: 403', async () => {
    const res = await upload('/api/v1/monthly-plans/preview', operator, { buffer: await xlsx(MARCH) });
    expect(res.status).toBe(403);
  });

  it('berkas contoh bermasalah: setiap baris salah ditandai dengan pesannya, tidak ada yang tersimpan', async () => {
    const res = await upload('/api/v1/monthly-plans/preview', supervisor, { buffer: sample('bermasalah'), month: '2026-12' });
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ month: '2026-12', total: 81, errorCount: 8 });

    const errorsAt = Object.fromEntries(res.body.data.filter((r) => r.errors.length).map((r) => [r.line, r.errors]));
    expect(errorsAt).toEqual({
      5: ['Mesin MC-09 tidak ditemukan'],
      9: ['Part P-003 tidak terdaftar di mesin MC-02'],
      14: ['Tanggal 2027-01-02 di luar bulan 2026-12'],
      20: ['Rencana harus bilangan bulat lebih dari 0'],
      26: ['Shift Sore tidak ditemukan'],
      31: ['Part P-004 nonaktif'],
      37: ['CT harus lebih dari 0 detik'],
      42: ['Duplikat dengan baris 40 (tanggal, mesin, dan shift sama)'],
    });
    // Nilai sel yang tidak bisa dibaca ditampilkan apa adanya
    expect(res.body.data.find((r) => r.line === 37).plannedCtSec).toBe('cepat');
    expect(res.body.data[0]).toEqual({
      line: 2, date: '2026-12-01', machineCode: 'MC-01', partNumber: 'P-001', shiftName: 'Pagi',
      plannedQty: 800, plannedCtSec: 30, plannedDandoriMin: 15, errors: [],
    });

    const commit = await upload('/api/v1/monthly-plans/commit', supervisor, { buffer: sample('bermasalah'), month: '2026-12' });
    expect(commit.status).toBe(422);
    expect(commit.body.error.code).toBe('PLAN_HAS_ERRORS');
    expect(commit.body.error.details.errorCount).toBe(8);
    expect(commit.body.error.details.rows[0]).toEqual({ line: 5, errors: ['Mesin MC-09 tidak ditemukan'] });

    const list = await api.get('/api/v1/monthly-plans?month=2026-12').set(bearer(supervisor));
    expect(list.body.meta.total).toBe(0);
  });

  it('berkas contoh bersih: pratinjau tanpa error', async () => {
    const res = await upload('/api/v1/monthly-plans/preview', supervisor, { buffer: sample('bersih'), month: '2026-12' });
    expect(res.body.meta).toEqual({ month: '2026-12', total: 81, errorCount: 0 });
  });

  it('simpan berkas bersih: CT kosong = CT item, format tanggal teks diterima, simpan ulang menimpa', async () => {
    const preview = await upload('/api/v1/monthly-plans/preview', supervisor, { buffer: await xlsx(MARCH) });
    expect(preview.body.meta.errorCount).toBe(0);
    expect(preview.body.data[1]).toMatchObject({ plannedCtSec: 45, plannedDandoriMin: 0 });
    expect(preview.body.data[3]).toMatchObject({ date: '2027-03-03' });

    const first = await upload('/api/v1/monthly-plans/commit', supervisor, { buffer: await xlsx(MARCH) });
    expect(first.status).toBe(201);
    expect(first.body.data).toEqual({ month: '2027-03', rowCount: 4, replacedCount: 0 });

    const again = await upload('/api/v1/monthly-plans/commit', supervisor, { buffer: await xlsx(MARCH) });
    expect(again.body.data).toEqual({ month: '2027-03', rowCount: 4, replacedCount: 4 });

    const list = await api.get('/api/v1/monthly-plans?month=2027-03').set(bearer(supervisor));
    expect(list.body.meta.total).toBe(4);
    expect(list.body.data[0]).toMatchObject({
      productionDate: '2027-03-01', plannedQty: 800, plannedCtSec: 30, machine: { code: 'MC-01' }, item: { partNumber: 'P-001' }, shift: { name: 'Pagi' },
    });
  });

  it('templat kosong bisa diunduh', async () => {
    const res = await api.get('/api/v1/monthly-plans/template').set(bearer(supervisor)).buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/templat-rencana-bulanan\.xlsx/);
  });
});

// ---------------------------------------------------------------------------
// Work order harian
// ---------------------------------------------------------------------------

describe('Work order: bentuk dari rencana, buat, dan alur status', () => {
  it('bentuk WO dari rencana: DRAFT bernomor PROD-YYYYMMDD-NNNN; dipanggil ulang tidak menggandakan', async () => {
    const first = await api.post('/api/v1/work-orders/generate').set(bearer(supervisor)).send({ productionDate: '2027-03-01' });
    expect(first.status).toBe(201);
    expect(first.body.meta).toEqual({ created: 2, skipped: 0 });
    expect(first.body.data.map((wo) => wo.number)).toEqual(['PROD-20270301-0001', 'PROD-20270301-0002']);
    expect(first.body.data[0]).toMatchObject({
      status: 'DRAFT', planQty: 800, plannedCtSec: 30, plannedDandoriMin: 15,
      machine: { code: 'MC-01' }, item: { partNumber: 'P-001' }, shift: { name: 'Pagi' }, statusReason: null,
    });
    expect(first.body.data[0].monthlyPlanId).toBeTypeOf('number');

    const again = await api.post('/api/v1/work-orders/generate').set(bearer(supervisor)).send({ productionDate: '2027-03-01' });
    expect(again.body.meta).toEqual({ created: 0, skipped: 2 });
  });

  it('buat WO manual: item yang tidak terdaftar di mesin ditolak di field itemId', async () => {
    const res = await api.post('/api/v1/work-orders').set(bearer(supervisor))
      .send({ productionDate: '2027-03-21', shiftId: 1, machineId: 2, itemId: 3, planQty: 10 });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toEqual(['itemId']);

    const operatorTry = await api.post('/api/v1/work-orders').set(bearer(operator))
      .send({ productionDate: '2027-03-21', shiftId: 1, machineId: 2, itemId: 2, planQty: 10 });
    expect(operatorTry.status).toBe(403);
  });

  it('Approve WO berstatus Draft: 409 INVALID_TRANSITION', async () => {
    const wo = await workOrderWithStatus('DRAFT');
    const res = await api.post(`/api/v1/work-orders/${wo.id}/approve`).set(bearer(supervisor)).send({});
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { status: 'DRAFT', action: 'approve' } });
  });

  it('tolak tanpa alasan: 400 REASON_REQUIRED; dengan alasan: REJECTED dan alasan tersimpan', async () => {
    const wo = await workOrderWithStatus('WAITING_APPROVAL');
    for (const body of [{}, { reason: '   ' }]) {
      const res = await api.post(`/api/v1/work-orders/${wo.id}/reject`).set(bearer(supervisor)).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('REASON_REQUIRED');
    }
    const rejected = await api.post(`/api/v1/work-orders/${wo.id}/reject`).set(bearer(supervisor)).send({ reason: ' Material belum datang ' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data).toMatchObject({ status: 'REJECTED', statusReason: 'Material belum datang' });

    const detail = await api.get(`/api/v1/work-orders/${wo.id}`).set(bearer(supervisor));
    expect(detail.body.data.history.map((h) => [h.action, h.fromStatus, h.toStatus])).toEqual([
      ['CREATE', null, 'DRAFT'], ['SUBMIT', 'DRAFT', 'WAITING_APPROVAL'], ['REJECT', 'WAITING_APPROVAL', 'REJECTED'],
    ]);
    expect(detail.body.data.history[2]).toMatchObject({ reason: 'Material belum datang', user: { name: 'Sari Supervisor' } });
  });

  it('Operator tidak boleh mengajukan atau menyetujui: 403', async () => {
    const wo = await workOrderWithStatus('WAITING_APPROVAL');
    for (const action of ['submit', 'approve']) {
      const res = await api.post(`/api/v1/work-orders/${wo.id}/${action}`).set(bearer(operator)).send({});
      expect(res.status).toBe(403);
    }
  });

  it('dua persetujuan bersamaan: satu berhasil, satu INVALID_TRANSITION', async () => {
    const wo = await workOrderWithStatus('WAITING_APPROVAL');
    const results = await Promise.all([supervisor, admin].map((token) => api.post(`/api/v1/work-orders/${wo.id}/approve`).set(bearer(token)).send({})));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('Admin membatalkan WO Disetujui dengan alasan', async () => {
    const wo = await workOrderWithStatus('APPROVED');
    const res = await api.post(`/api/v1/work-orders/${wo.id}/cancel`).set(bearer(admin)).send({ reason: 'Order dibatalkan pelanggan' });
    expect(res.body.data.status).toBe('CANCELLED');
  });

  it('pencarian mesin dan part mempertahankan pembatasan mesin Operator', async () => {
    const result = await api.get('/api/v1/work-orders').set(bearer(operator));
    const knownOrder = result.body.data[0];
    expect(knownOrder).toBeDefined();
    for (const search of [knownOrder.machine.code, knownOrder.item.partNumber]) {
      const res = await api.get('/api/v1/work-orders')
        .query({ search, limit: 100 }).set(bearer(operator));
      expect(res.status).toBe(200);
      expect(res.body.data.map((wo) => wo.id)).toContain(knownOrder.id);
      expect(res.body.data.every((wo) => [1, 2].includes(wo.machineId))).toBe(true);
    }
  });

  it('daftar WO bisa disaring status, tanggal, dan nomor', async () => {
    const res = await api.get('/api/v1/work-orders?productionDate=2027-03-01&search=20270301-0002&status=DRAFT').set(bearer(supervisor));
    expect(res.body.data.map((wo) => wo.number)).toEqual(['PROD-20270301-0002']);
  });
});

// ---------------------------------------------------------------------------
// Sesi shift dan Socket.IO /production
// ---------------------------------------------------------------------------

describe('Socket.IO /production: handshake', () => {
  it('tanpa token: connect_error UNAUTHENTICATED', async () => {
    const err = await rejection(socketFor(undefined));
    expect(err.message).toBe('UNAUTHENTICATED');
  });

  it('token rusak: TOKEN_INVALID; token habis: TOKEN_EXPIRED', async () => {
    expect((await rejection(socketFor('rusak'))).message).toBe('TOKEN_INVALID');
    const expired = jwt.sign({ sub: 3, role: 'Operator', exp: Math.floor(Date.now() / 1000) - 10 }, config.jwtAccessSecret);
    const err = await rejection(socketFor(expired));
    expect(err.message).toBe('TOKEN_EXPIRED');
    expect(err.data).toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('Supervisor tidak punya production:operate: FORBIDDEN', async () => {
    expect((await rejection(socketFor(supervisor))).message).toBe('FORBIDDEN');
  });
});

describe('Sesi shift: start, Shoot, finish', () => {
  let socket;
  let session;
  let workOrder;

  beforeAll(async () => {
    socket = await connected(socketFor(operator));
  });

  it('Supervisor tidak boleh start shift: 403', async () => {
    const res = await api.post('/api/v1/shift-sessions').set(bearer(supervisor)).send({ workOrderId: 1 });
    expect(res.status).toBe(403);
  });

  it('WO belum disetujui: 409 INVALID_TRANSITION; WO mesin lain: 404', async () => {
    const draft = await workOrderWithStatus('DRAFT');
    const res = await api.post('/api/v1/shift-sessions').set(bearer(operator)).send({ workOrderId: draft.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');

    const otherMachine = await workOrderWithStatus('APPROVED', { machineId: 3, itemId: 3 });
    const res404 = await api.post('/api/v1/shift-sessions').set(bearer(operator)).send({ workOrderId: otherMachine.id });
    expect(res404.status).toBe(404);
  });

  it('start shift: 201, keadaan RUNNING, output 0, WO menjadi Berjalan', async () => {
    workOrder = await workOrderWithStatus('APPROVED');
    const res = await api.post('/api/v1/shift-sessions').set(bearer(operator)).send({ workOrderId: workOrder.id });
    expect(res.status).toBe(201);
    session = res.body.data;
    expect(session).toMatchObject({
      workOrderId: workOrder.id, machineId: 2, operatorId: 3, state: 'RUNNING', output: 0, finishedAt: null,
    });
    expect(session.workOrder).toMatchObject({ status: 'IN_PROGRESS', number: workOrder.number });

    const open = await api.get('/api/v1/shift-sessions?open=true').set(bearer(operator));
    expect(open.body.data.map((s) => s.id)).toContain(session.id);
  });

  it('start shift WO kedua di mesin yang sama: 409 MACHINE_BUSY dengan id sesi terbuka', async () => {
    const second = await workOrderWithStatus('APPROVED');
    const res = await api.post('/api/v1/shift-sessions').set(bearer(operator)).send({ workOrderId: second.id });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'MACHINE_BUSY', details: { shiftSessionId: session.id } });
  });

  it('join: ack berisi output dan keadaan; sesi tidak ada: NOT_FOUND', async () => {
    const ack = await socket.timeout(5000).emitWithAck('join', { shiftSessionId: session.id });
    expect(ack).toMatchObject({ ok: true, output: 0, state: 'RUNNING' });
    const missing = await socket.timeout(5000).emitWithAck('join', { shiftSessionId: 999999 });
    expect(missing).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('Shoot 10 kali: output 10, sama dengan jumlah baris di basis data', async () => {
    let ack;
    for (let i = 0; i < 10; i += 1) ack = await shoot(socket, session.id);
    expect(ack).toEqual({ ok: true, output: 10 });
    expect(await ProductionCycle.count({ where: { shiftSessionId: session.id } })).toBe(10);
  });

  it('kiriman ulang messageId yang sama tidak dicatat dua kali', async () => {
    const messageId = crypto.randomUUID();
    const first = await shoot(socket, session.id, { messageId });
    const again = await shoot(socket, session.id, { messageId });
    expect(first).toEqual({ ok: true, output: 11 });
    expect(again).toEqual({ ok: true, output: 11, duplicate: true });
    expect(await ProductionCycle.count({ where: { shiftSessionId: session.id } })).toBe(11);
  });

  it('Shoot bersamaan diproses bergiliran: output unik dan berurutan', async () => {
    const acks = await Promise.all(Array.from({ length: 10 }, () => shoot(socket, session.id)));
    expect(acks.map((a) => a.output).sort((a, b) => a - b)).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  });

  it('Shoot tidak valid: VALIDATION_ERROR; waktu di masa depan: INVALID_TIME', async () => {
    const bad = await socket.timeout(5000).emitWithAck('shoot', { shiftSessionId: session.id });
    expect(bad.error.code).toBe('VALIDATION_ERROR');
    const future = await shoot(socket, session.id, { occurredAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(future.error.code).toBe('INVALID_TIME');
  });

  it('finish shift: WO Selesai; Shoot sesudahnya SESSION_CLOSED; finish ulang 409', async () => {
    const res = await api.post(`/api/v1/shift-sessions/${session.id}/finish`).set(bearer(operator));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ state: 'IDLE', output: 21, workOrder: { status: 'FINISHED' } });
    expect(res.body.data.finishedAt).toBeTypeOf('string');

    expect((await shoot(socket, session.id)).error.code).toBe('SESSION_CLOSED');
    const again = await api.post(`/api/v1/shift-sessions/${session.id}/finish`).set(bearer(operator));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('SESSION_CLOSED');

    const detail = await api.get(`/api/v1/work-orders/${workOrder.id}`).set(bearer(supervisor));
    expect(detail.body.data.history.map((h) => h.action)).toEqual(['CREATE', 'SUBMIT', 'APPROVE', 'START', 'FINISH']);
  });

  it('membatalkan WO yang sedang berjalan menutup sesinya', async () => {
    const wo = await workOrderWithStatus('APPROVED');
    const started = await api.post('/api/v1/shift-sessions').set(bearer(operator)).send({ workOrderId: wo.id });
    expect(started.status).toBe(201);

    const cancel = await api.post(`/api/v1/work-orders/${wo.id}/cancel`).set(bearer(supervisor)).send({ reason: 'Mesin harus dikalibrasi' });
    expect(cancel.body.data.status).toBe('CANCELLED');
    expect((await shoot(socket, started.body.data.id)).error.code).toBe('SESSION_CLOSED');
  });
});
