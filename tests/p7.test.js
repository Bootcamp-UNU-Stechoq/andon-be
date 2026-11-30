import http from 'node:http';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { io as connectSocket } from 'socket.io-client';
import app from '../src/app.js';
import { attachRealtime } from '../src/realtime/index.js';
import { RULES, transition } from '../src/services/machineState.js';
import { stateSchema } from '../src/validators/index.js';
import {
  sequelize, ProductionCycle, MachineStateLog, DowntimeLog, DefectLog, IngestError, MachineConnection, ShiftSession,
} from '../src/models/index.js';

// Kasus uji P7: mesin keadaan (event `state`), idempotensi, urutan, CT aktual,
// input NG, dan status koneksi. Data uji di mesin MC-01 (item P-001) tanggal
// 2027-04, agar tidak bentrok dengan tes P6 (MC-02, 2027-03).

const api = request(app);
const PASSWORD = 'password123';
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

async function login(email) {
  const res = await api.post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return res.body.data.accessToken;
}

let supervisor;
let operator;
let server;
let baseUrl;
const sockets = [];
let woDay = 1;

beforeAll(async () => {
  [supervisor, operator] = await Promise.all(['supervisor@contoh.id', 'operator@contoh.id'].map(login));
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

function connect(token = operator) {
  const socket = connectSocket(`${baseUrl}/production`, {
    auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true,
  });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

const at = (offsetSec = 0) => new Date(Date.now() + offsetSec * 1000).toISOString();
const emit = (socket, event, payload) => socket.timeout(5000).emitWithAck(event, payload);
const shoot = (socket, shiftSessionId, extra = {}) => emit(socket, 'shoot', {
  messageId: crypto.randomUUID(), shiftSessionId, occurredAt: at(), ...extra,
});
const state = (socket, shiftSessionId, event, extra = {}) => emit(socket, 'state', {
  messageId: crypto.randomUUID(), shiftSessionId, event, occurredAt: at(), ...extra,
});

/** Sesi baru di MC-01: buat WO, ajukan, setujui, start shift, lalu join. */
async function freshSession(socket) {
  const productionDate = `2027-04-${String(woDay++).padStart(2, '0')}`;
  const created = await api.post('/api/v1/work-orders').set(bearer(supervisor))
    .send({ productionDate, shiftId: 1, machineId: 1, itemId: 1, planQty: 100 });
  expect(created.status).toBe(201);
  for (const action of ['submit', 'approve']) {
    await api.post(`/api/v1/work-orders/${created.body.data.id}/${action}`).set(bearer(supervisor)).send({});
  }
  const started = await api.post('/api/v1/shift-sessions').set(bearer(operator)).send({ workOrderId: created.body.data.id });
  expect(started.status).toBe(201);
  const session = started.body.data;
  expect((await emit(socket, 'join', { shiftSessionId: session.id })).ok).toBe(true);
  return session;
}

const finish = (session) => api.post(`/api/v1/shift-sessions/${session.id}/finish`).set(bearer(operator));
const reportNg = (session, body, token = operator) => api.post(`/api/v1/shift-sessions/${session.id}/defects`).set(bearer(token)).send(body);

// ---------------------------------------------------------------------------
// Tabel transisi (tanpa basis data)
// ---------------------------------------------------------------------------

describe('RULES: tabel perpindahan keadaan', () => {
  const STATES = ['IDLE', 'RUNNING', 'STOP', 'BREAK', 'SETUP'];
  const EXPECTED = {
    ABNORMALITY_START: ['RUNNING', 'STOP'],
    ABNORMALITY_END: ['STOP', 'RUNNING'],
    BREAK_START: ['RUNNING', 'BREAK'],
    BREAK_END: ['BREAK', 'RUNNING'],
    SETUP_START: ['RUNNING', 'SETUP'],
    SETUP_END: ['SETUP', 'RUNNING'],
  };

  it('enam event, masing-masing satu keadaan asal dan tujuan', () => {
    expect(Object.keys(RULES).sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const [event, [from, to]] of Object.entries(EXPECTED)) {
      expect(RULES[event]).toMatchObject({ from, to });
    }
  });

  it('hanya sah dari keadaan asalnya; dari keadaan lain null', () => {
    for (const [event, [from]] of Object.entries(EXPECTED)) {
      for (const current of STATES) {
        expect(transition(current, event) !== null).toBe(current === from);
      }
    }
    expect(transition('RUNNING', 'TIDAK_ADA')).toBeNull();
  });

  it('jeda hanya bisa dimasuki dari RUNNING, jadi dua jeda tidak bisa bersamaan', () => {
    for (const paused of ['STOP', 'BREAK', 'SETUP']) {
      for (const start of ['ABNORMALITY_START', 'BREAK_START', 'SETUP_START']) {
        expect(transition(paused, start)).toBeNull();
      }
    }
  });

  it('event START membuka downtime berjenis sesuai; event END tidak', () => {
    expect(RULES.ABNORMALITY_START.downtimeType).toBe('ABNORMALITY');
    expect(RULES.BREAK_START.downtimeType).toBe('BREAK');
    expect(RULES.SETUP_START.downtimeType).toBe('SETUP');
    for (const end of ['ABNORMALITY_END', 'BREAK_END', 'SETUP_END']) expect(RULES[end].downtimeType).toBeUndefined();
  });

  it('ABNORMALITY_START wajib abnormalityId, SETUP_START wajib productionSetupId', () => {
    const base = { messageId: crypto.randomUUID(), shiftSessionId: 1, occurredAt: at() };
    expect(stateSchema.safeParse({ ...base, event: 'ABNORMALITY_START' }).error.issues[0].path).toEqual(['abnormalityId']);
    expect(stateSchema.safeParse({ ...base, event: 'SETUP_START' }).error.issues[0].path).toEqual(['productionSetupId']);
    expect(stateSchema.safeParse({ ...base, event: 'BREAK_START' }).success).toBe(true);
    expect(stateSchema.safeParse({ ...base, event: 'MAKAN_SIANG' }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Event state lewat Socket.IO
// ---------------------------------------------------------------------------

describe('Event state: transisi, idempotensi, penolakan', () => {
  let socket;
  let session;

  beforeAll(async () => {
    socket = await connect();
    session = await freshSession(socket);
  });

  afterAll(() => finish(session));

  it('start shift membuka satu log RUNNING', async () => {
    const logs = await MachineStateLog.findAll({ where: { shiftSessionId: session.id } });
    expect(logs.map((l) => [l.state, l.endedAt])).toEqual([['RUNNING', null]]);
  });

  it('ABNORMALITY_START: ack { state: STOP, since }, satu downtime ABNORMALITY terbuka', async () => {
    const ack = await state(socket, session.id, 'ABNORMALITY_START', { abnormalityId: 1 });
    expect(ack).toMatchObject({ ok: true, state: 'STOP' });
    expect(ack.since).toBeTypeOf('string');
    const open = await DowntimeLog.findAll({ where: { shiftSessionId: session.id, endedAt: null } });
    expect(open.map((d) => [d.type, d.abnormalityId])).toEqual([['ABNORMALITY', 1]]);
  });

  it('BREAK_START saat Stop: INVALID_TRANSITION, tercatat di ingest_errors, keadaan tidak berubah', async () => {
    const before = await IngestError.count({ where: { code: 'INVALID_TRANSITION' } });
    const ack = await state(socket, session.id, 'BREAK_START');
    expect(ack).toMatchObject({ ok: false, error: { code: 'INVALID_TRANSITION' } });
    expect(await IngestError.count({ where: { code: 'INVALID_TRANSITION' } })).toBe(before + 1);
    expect((await ShiftSession.findByPk(session.id)).state).toBe('STOP');
  });

  it('shoot saat bukan Running: MACHINE_NOT_RUNNING', async () => {
    expect((await shoot(socket, session.id)).error.code).toBe('MACHINE_NOT_RUNNING');
  });

  it('ABNORMALITY_END menutup downtime dengan durasi', async () => {
    expect(await state(socket, session.id, 'ABNORMALITY_END')).toMatchObject({ ok: true, state: 'RUNNING' });
    const closed = await DowntimeLog.findOne({ where: { shiftSessionId: session.id, type: 'ABNORMALITY' } });
    expect(closed.endedAt).not.toBeNull();
    expect(closed.durationSec).toBeGreaterThanOrEqual(0);
  });

  it('ABNORMALITY_START dua kali dengan messageId sama: satu baris log, kedua ack ok', async () => {
    const messageId = crypto.randomUUID();
    const payload = { messageId, shiftSessionId: session.id, event: 'ABNORMALITY_START', abnormalityId: 2, occurredAt: at() };
    const first = await emit(socket, 'state', payload);
    const again = await emit(socket, 'state', payload);
    expect(first).toMatchObject({ ok: true, state: 'STOP' });
    expect(again).toMatchObject({ ok: true, state: 'STOP', since: first.since, duplicate: true });
    expect(await MachineStateLog.count({ where: { messageId } })).toBe(1);
    expect(await DowntimeLog.count({ where: { shiftSessionId: session.id, endedAt: null } })).toBe(1);
    await state(socket, session.id, 'ABNORMALITY_END');
  });

  it('kejadian lebih awal dari keadaan berjalan: LATE_EVENT', async () => {
    const ack = await state(socket, session.id, 'BREAK_START', { occurredAt: at(-30) });
    expect(ack.error.code).toBe('LATE_EVENT');
  });

  it('jam tablet di masa depan: INVALID_TIME', async () => {
    const ack = await state(socket, session.id, 'BREAK_START', { occurredAt: at(600) });
    expect(ack.error.code).toBe('INVALID_TIME');
  });

  it('SETUP_START tanpa productionSetupId: VALIDATION_ERROR; id tidak ada: NOT_FOUND', async () => {
    const missing = await state(socket, session.id, 'SETUP_START');
    expect(missing.error).toMatchObject({ code: 'VALIDATION_ERROR', details: [{ path: ['productionSetupId'] }] });
    const unknown = await state(socket, session.id, 'SETUP_START', { productionSetupId: 9999 });
    expect(unknown.error.code).toBe('NOT_FOUND');
    expect((await ShiftSession.findByPk(session.id)).state).toBe('RUNNING');
  });

  it('event tanpa ack diabaikan (tidak ada yang tersimpan)', async () => {
    const messageId = crypto.randomUUID();
    socket.emit('state', { messageId, shiftSessionId: session.id, event: 'BREAK_START', occurredAt: at() });
    await emit(socket, 'join', { shiftSessionId: session.id }); // tunggu satu putaran
    expect(await MachineStateLog.count({ where: { messageId } })).toBe(0);
  });

  it('join dan GET sesi membawa keadaan, NG, dan total jeda yang sudah selesai', async () => {
    const joined = await emit(socket, 'join', { shiftSessionId: session.id });
    expect(joined).toMatchObject({ ok: true, state: 'RUNNING', ng: 0 });
    expect(joined.totals.STOP).toBeGreaterThanOrEqual(0);
    expect(Object.keys(joined.totals).sort()).toEqual(['BREAK', 'SETUP', 'STOP']);

    const res = await api.get(`/api/v1/shift-sessions/${session.id}`).set(bearer(operator));
    expect(res.body.data).toMatchObject({ state: 'RUNNING', ng: 0, totals: { BREAK: 0, SETUP: 0 } });
  });
});

describe('Finish shift saat jeda berjalan', () => {
  it('log keadaan dan downtime yang terbuka ditutup; event sesudahnya SESSION_CLOSED', async () => {
    const socket = await connect();
    const session = await freshSession(socket);
    expect((await state(socket, session.id, 'SETUP_START', { productionSetupId: 1 })).state).toBe('SETUP');

    const res = await finish(session);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ state: 'IDLE' });
    expect(res.body.data.totals.SETUP).toBeGreaterThanOrEqual(0);
    expect(await MachineStateLog.count({ where: { shiftSessionId: session.id, endedAt: null } })).toBe(0);
    const setup = await DowntimeLog.findOne({ where: { shiftSessionId: session.id } });
    expect(setup).toMatchObject({ type: 'SETUP', productionSetupId: 1 });
    expect(setup.durationSec).not.toBeNull();

    expect((await state(socket, session.id, 'SETUP_END')).error.code).toBe('SESSION_CLOSED');
  });
});

// ---------------------------------------------------------------------------
// Shoot: urutan, CT aktual
// ---------------------------------------------------------------------------

describe('Shoot: urutan dan CT aktual', () => {
  it('10 shoot bersamaan tanpa menunggu ack: 10 baris, ack berurutan, ack terakhir output 10', async () => {
    const socket = await connect();
    const session = await freshSession(socket);
    const acks = await Promise.all(Array.from({ length: 10 }, () => shoot(socket, session.id)));
    expect(acks.map((a) => a.output)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(await ProductionCycle.count({ where: { shiftSessionId: session.id } })).toBe(10);
    await finish(session);
  });

  it('event state dan shoot yang dikirim beruntun diproses sesuai urutan datang', async () => {
    const socket = await connect();
    const session = await freshSession(socket);
    const base = { shiftSessionId: session.id, occurredAt: at() };
    const [start, end, after] = await Promise.all([
      emit(socket, 'state', { ...base, messageId: crypto.randomUUID(), event: 'BREAK_START' }),
      emit(socket, 'state', { ...base, messageId: crypto.randomUUID(), event: 'BREAK_END', occurredAt: at(1) }),
      shoot(socket, session.id, { occurredAt: at(2) }),
    ]);
    expect([start.state, end.state, after.output]).toEqual(['BREAK', 'RUNNING', 1]);
    await finish(session);
  });

  it('shoot 3 kali, abnormality, shoot 2 kali: v_cycle_ct shoot pertama dan keempat NULL', async () => {
    const socket = await connect();
    const session = await freshSession(socket);
    // occurredAt dari tablet boleh sampai 60 detik ke depan: dipakai untuk
    // meniru abnormality sekitar 20 detik tanpa menunggu
    for (const sec of [1, 3, 6]) expect((await shoot(socket, session.id, { occurredAt: at(sec) })).ok).toBe(true);
    await state(socket, session.id, 'ABNORMALITY_START', { abnormalityId: 1, occurredAt: at(8) });
    await state(socket, session.id, 'ABNORMALITY_END', { occurredAt: at(28) });
    for (const sec of [30, 34]) expect((await shoot(socket, session.id, { occurredAt: at(sec) })).ok).toBe(true);

    const [rows] = await sequelize.query(
      'SELECT ct_actual_sec FROM v_cycle_ct WHERE shift_session_id = :id ORDER BY occurred_at',
      { replacements: { id: session.id } },
    );
    const ct = rows.map((r) => (r.ct_actual_sec === null ? null : Math.round(Number(r.ct_actual_sec))));
    expect(ct).toEqual([null, 2, 3, null, 4]);

    const logs = await ProductionCycle.findAll({ where: { shiftSessionId: session.id }, order: [['occurredAt', 'ASC']] });
    expect(new Set(logs.map((c) => c.stateLogId)).size).toBe(2);
    await finish(session);
  });
});

// ---------------------------------------------------------------------------
// Input NG (REST)
// ---------------------------------------------------------------------------

describe('POST /shift-sessions/:id/defects', () => {
  let socket;
  let session;

  beforeAll(async () => {
    socket = await connect();
    session = await freshSession(socket);
    for (let i = 0; i < 3; i += 1) await shoot(socket, session.id);
  });

  it('NG 5 saat actual 3: 422 NG_EXCEEDS_ACTUAL dengan sisa maksimal', async () => {
    const res = await reportNg(session, { defectId: 1, qty: 5 });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'NG_EXCEEDS_ACTUAL', details: { actual: 3, ng: 0, maxQty: 3 } });
    expect(res.body.error.message).toContain('3 pcs');
  });

  it('NG 2: 201 tersimpan; NG 2 lagi: 422 dengan sisa 1', async () => {
    const ok = await reportNg(session, { defectId: 1, qty: 2, note: '  flash di sisi kiri ' });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ defectId: 1, qty: 2, note: 'flash di sisi kiri', ngTotal: 2, defect: { code: 'DF-01' } });

    const over = await reportNg(session, { defectId: 2, qty: 2 });
    expect(over.body.error.details.maxQty).toBe(1);
    expect(await DefectLog.sum('qty', { where: { shiftSessionId: session.id } })).toBe(2);
  });

  it('dua laporan bersamaan tidak sama-sama lolos', async () => {
    const [a, b] = await Promise.all([reportNg(session, { defectId: 1, qty: 1 }), reportNg(session, { defectId: 1, qty: 1 })]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
  });

  it('body tidak valid: 400 per field; defect tidak ada: 400 defectId', async () => {
    const bad = await reportNg(session, { qty: 0 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d) => d.path[0]).sort()).toEqual(['defectId', 'qty']);
    const unknown = await reportNg(session, { defectId: 999, qty: 1 });
    expect(unknown.body.error).toMatchObject({ code: 'VALIDATION_ERROR', details: [{ path: ['defectId'] }] });
  });

  it('Supervisor: 403; sesi ditutup: 409 SESSION_CLOSED; join sesudahnya memuat NG', async () => {
    expect((await reportNg(session, { defectId: 1, qty: 1 }, supervisor)).status).toBe(403);
    const detail = await api.get(`/api/v1/shift-sessions/${session.id}`).set(bearer(operator));
    expect(detail.body.data.ng).toBe(3);

    await finish(session);
    const closed = await reportNg(session, { defectId: 1, qty: 1 });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('SESSION_CLOSED');
  });
});

// ---------------------------------------------------------------------------
// Status koneksi
// ---------------------------------------------------------------------------

describe('machine_connections', () => {
  const waitFor = async (check) => {
    for (let i = 0; i < 50; i += 1) {
      if (await check()) return true;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return false;
  };
  const isConnected = async () => (await MachineConnection.findByPk(1))?.isConnected;

  it('join menandai tersambung; socket terakhir putus menandai terputus', async () => {
    // Socket tes sebelumnya masih berada di room mesin yang sama
    for (const socket of sockets) socket.disconnect();
    const first = await connect();
    const session = await freshSession(first);
    expect(await isConnected()).toBe(true);

    // Tablet kedua di mesin yang sama: satu putus, mesin tetap tersambung
    const second = await connect();
    await emit(second, 'join', { shiftSessionId: session.id });
    first.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await isConnected()).toBe(true);

    second.disconnect();
    expect(await waitFor(async () => (await isConnected()) === false)).toBe(true);
    await finish(session);
  });
});
