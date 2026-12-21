// Uji asap setelah rilis (P11 bagian 3): apakah alur utama dari Shoot sampai
// laporan masih utuh? Menjalankan langkah 1–6, 8, 9, dan sebagian 10 dari
// daftar 11 langkah (docs/QA-P11.md); langkah 7, 10 (layar), dan 11 manual.
//
//   API_URL=https://andon-api.contoh.id SMOKE_PASSWORD=... npm run smoke
//
// Variabel:
//   API_URL                 akar BE, tanpa /api/v1 (wajib)
//   SMOKE_PASSWORD          kata sandi keempat akun (wajib), atau per akun:
//   SMOKE_<PERAN>_PASSWORD  ADMIN, SUPERVISOR, OPERATOR, DISPLAY
//   SMOKE_<PERAN>_EMAIL     bawaan akun seeder (admin@contoh.id, …); di
//                           produksi pakai akun uji khusus
//   SMOKE_MACHINE           mesin uji, bawaan MC-TEST
//
// Data uji tidak tercampur data demo: WO dibuat di mesin uji khusus dengan
// part P-TEST. Bila mesin/part itu belum ada, Admin membuatnya, dan Operator
// uji ditugaskan ke mesin itu (penugasan lain tidak diubah). Sesi lama yang
// tertinggal di mesin uji (uji asap sebelumnya terputus) diakhiri lebih dulu.
import crypto from 'node:crypto';
import { io } from 'socket.io-client';

const API_URL = process.env.API_URL?.replace(/\/+$/, '');
const MACHINE_CODE = process.env.SMOKE_MACHINE || 'MC-TEST';
const ITEM_CODE = 'P-TEST';
if (!API_URL || !process.env.SMOKE_PASSWORD) {
  console.error('Isi API_URL dan SMOKE_PASSWORD. Contoh: API_URL=http://localhost:3000 SMOKE_PASSWORD=password123 npm run smoke');
  process.exit(2);
}

const ROLES = ['admin', 'supervisor', 'operator', 'display'];
const account = (role) => ({
  email: process.env[`SMOKE_${role.toUpperCase()}_EMAIL`] || `${role}@contoh.id`,
  password: process.env[`SMOKE_${role.toUpperCase()}_PASSWORD`] || process.env.SMOKE_PASSWORD,
});

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}

let failed = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'LULUS' : 'GAGAL'}  ${name}${!ok && detail !== undefined ? `\n       ${JSON.stringify(detail)}` : ''}`);
  if (!ok) failed += 1;
  return ok;
}
/** Langkah yang menjadi syarat langkah berikutnya: gagal = berhenti. */
function must(name, ok, detail) {
  if (!check(name, ok, detail)) throw new Error(`Berhenti: ${name}`);
}
const skip = (name) => console.log(`MANUAL ${name}`);

/** Tanggal hari ini di WIB (tanggal produksi WO dan laporan). */
const todayWib = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

async function findByCode(path, field, code, token) {
  const res = await api(`${path}?search=${encodeURIComponent(code)}&limit=100`, { token });
  return res.body?.data?.find((row) => row[field] === code) ?? null;
}

/** Mesin dan part uji, serta penugasan Operator uji ke mesin itu. */
async function prepare(tokens) {
  const admin = tokens.admin;
  let item = await findByCode('/api/v1/items', 'partNumber', ITEM_CODE, admin);
  if (!item) {
    const res = await api('/api/v1/items', { method: 'POST', token: admin, body: { partNumber: ITEM_CODE, partName: 'Part uji asap', plannedCtSec: 1 } });
    must(`prasyarat: buat part ${ITEM_CODE}`, res.status === 201, res.body);
    item = res.body.data;
  }
  let machine = await findByCode('/api/v1/machines', 'code', MACHINE_CODE, admin);
  if (!machine) {
    const res = await api('/api/v1/machines', { method: 'POST', token: admin, body: { code: MACHINE_CODE, name: 'Mesin uji asap', line: 'Uji asap', itemIds: [item.id] } });
    must(`prasyarat: buat mesin ${MACHINE_CODE}`, res.status === 201, res.body);
    machine = res.body.data;
  } else if (!machine.itemIds.includes(item.id)) {
    const res = await api(`/api/v1/machines/${machine.id}`, { method: 'PATCH', token: admin, body: { itemIds: [...machine.itemIds, item.id] } });
    must(`prasyarat: daftarkan ${ITEM_CODE} di ${MACHINE_CODE}`, res.status === 200, res.body);
  }

  const { email } = account('operator');
  const users = await api(`/api/v1/users?search=${encodeURIComponent(email)}`, { token: admin });
  const operator = users.body?.data?.find((user) => user.email === email);
  must(`prasyarat: akun Operator uji ${email} ada`, Boolean(operator), users.body);
  if (!operator.machineIds.includes(machine.id)) {
    const res = await api(`/api/v1/users/${operator.id}`, { method: 'PATCH', token: admin, body: { machineIds: [...operator.machineIds, machine.id] } });
    must(`prasyarat: tugaskan Operator uji ke ${MACHINE_CODE}`, res.status === 200, res.body);
  }

  const shifts = await api('/api/v1/shifts?active=true', { token: admin });
  const shift = shifts.body?.data?.[0];
  must('prasyarat: ada shift aktif', Boolean(shift), shifts.body);
  return { machine, item, shift };
}

/** Sesi yang tertinggal di mesin uji dari uji asap sebelumnya. */
async function finishLeftover(token, machineId) {
  const open = await api('/api/v1/shift-sessions?open=true', { token });
  for (const session of open.body?.data ?? []) {
    if (session.machineId === machineId) {
      await api(`/api/v1/shift-sessions/${session.id}/finish`, { method: 'POST', token });
      console.log(`INFO   sesi lama #${session.id} di ${MACHINE_CODE} diakhiri`);
    }
  }
}

function connect(namespace, token) {
  const socket = io(`${API_URL}${namespace}`, { auth: { token }, transports: ['websocket'], reconnection: false });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => reject(err));
  });
}

async function main() {
  console.log(`Uji asap ${API_URL}, mesin ${MACHINE_CODE}, ${new Date().toISOString()}\n`);

  // 1. /ready
  const ready = await api('/ready');
  check('1. GET /ready 200, semua checks sehat', ready.status === 200
    && Object.values(ready.body?.data?.checks ?? { x: 'fail' }).every((value) => value === 'ok' || value === 'off'), ready.body);

  // 2. Login keempat peran: access token + cookie refresh token
  const tokens = {};
  for (const role of ROLES) {
    const res = await api('/api/v1/auth/login', { method: 'POST', body: account(role) });
    const cookie = res.headers.get('set-cookie') ?? '';
    tokens[role] = res.body?.data?.accessToken;
    const secureOk = !API_URL.startsWith('https://') || /;\s*Secure/i.test(cookie);
    must(`2. login ${role}: access token + cookie refresh_token${API_URL.startsWith('https://') ? ' (Secure)' : ''}`,
      res.status === 200 && Boolean(tokens[role]) && cookie.includes('refresh_token=') && /HttpOnly/i.test(cookie) && secureOk,
      { status: res.status, error: res.body?.error });
  }

  // 3. Operator tidak boleh menulis masterdata
  const forbidden = await api('/api/v1/items', { method: 'POST', body: {}, token: tokens.operator });
  check('3. Operator POST /items → 403', forbidden.status === 403, forbidden.body);

  const { machine, item, shift } = await prepare(tokens);
  await finishLeftover(tokens.operator, machine.id);

  // 4. Supervisor membuat, mengajukan, dan menyetujui WO uji
  const created = await api('/api/v1/work-orders', {
    method: 'POST',
    token: tokens.supervisor,
    body: { productionDate: todayWib(), shiftId: shift.id, machineId: machine.id, itemId: item.id, planQty: 100 },
  });
  must('4a. WO uji dibuat', created.status === 201, created.body);
  const workOrder = created.body.data;
  await api(`/api/v1/work-orders/${workOrder.id}/submit`, { method: 'POST', token: tokens.supervisor });
  const approved = await api(`/api/v1/work-orders/${workOrder.id}/approve`, { method: 'POST', token: tokens.supervisor });
  must(`4. WO ${workOrder.number} berstatus APPROVED`, approved.body?.data?.status === 'APPROVED', approved.body);

  // 5. Operator start shift
  const started = await api('/api/v1/shift-sessions', { method: 'POST', token: tokens.operator, body: { workOrderId: workOrder.id } });
  must('5. start shift: sesi terbentuk, mesin RUNNING', started.status === 201 && started.body.data.state === 'RUNNING', started.body);
  const session = started.body.data;

  // 6. 10 Shoot lewat /production; layar Andon menerima output 10, tiap perubahan < 2 detik
  const display = await connect('/andon', tokens.display);
  const seen = new Map(); // output → ms sejak Shoot dikirim
  const sentAt = new Map();
  display.on('andon:change', (change) => {
    if (change.type === 'cycle' && sentAt.has(change.output)) seen.set(change.output, Date.now() - sentAt.get(change.output));
  });
  const subscribed = await display.timeout(5000).emitWithAck('andon:subscribe', MACHINE_CODE);
  check('6a. layar Andon subscribe mesin uji', subscribed.ok !== false, subscribed);

  const playground = await connect('/production', tokens.operator);
  const joined = await playground.timeout(5000).emitWithAck('join', { shiftSessionId: session.id });
  must('6b. Playground join sesi', joined.ok === true, joined);
  let last;
  for (let i = 1; i <= 10; i += 1) {
    sentAt.set(i, Date.now());
    last = await playground.timeout(5000).emitWithAck('shoot', {
      messageId: crypto.randomUUID(), shiftSessionId: session.id, occurredAt: new Date().toISOString(),
    });
  }
  must('6. 10 Shoot tersimpan (output 10)', last?.ok === true && last.output === 10, last);
  await new Promise((resolve) => { setTimeout(resolve, 2000); });
  const slowest = Math.max(...seen.values());
  check(`6c. Andon menerima 10 perubahan, terlama ${seen.size ? slowest : '-'} ms (< 2000)`, seen.size === 10 && slowest < 2000,
    { diterima: seen.size });
  playground.close();
  display.close();

  skip('7. abnormality 1 menit lalu selesai: Andon Stop → Running, downtime +1 menit');

  // 8. NG 2 pcs
  const defects = await api('/api/v1/defects?active=true', { token: tokens.operator });
  const defect = defects.body?.data?.[0];
  must('8a. ada jenis defect aktif', Boolean(defect), defects.body);
  const ng = await api(`/api/v1/shift-sessions/${session.id}/defects`, { method: 'POST', token: tokens.operator, body: { defectId: defect.id, qty: 2 } });
  check('8. lapor NG 2 pcs (NG sesi 2, OK 8 dari 10)', ng.status === 201 && ng.body.data.ngTotal === 2, ng.body);

  // 9. Finish shift → oee_shift terkunci, terbaca di laporan
  const finished = await api(`/api/v1/shift-sessions/${session.id}/finish`, { method: 'POST', token: tokens.operator });
  must('9a. finish shift', finished.status === 200 && finished.body.data.state === 'IDLE', finished.body);
  const date = todayWib();
  const sessions = await api(`/api/v1/reports/oee/sessions?from=${date}&to=${date}&machineIds=${machine.id}&limit=100`, { token: tokens.supervisor });
  const locked = sessions.body?.data?.find((row) => row.sessionId === session.id);
  must('9. oee_shift terisi dan terkunci (muncul di laporan OEE)', Boolean(locked?.lockedAt) && locked.actual === 10 && locked.ng === 2, sessions.body);

  // 10 (sebagian). Breakdown konsisten
  const breakdown = await api(`/api/v1/reports/oee/sessions/${session.id}/breakdown`, { token: tokens.supervisor });
  check('10. breakdown consistent: true', breakdown.body?.data?.consistent === true, breakdown.body?.data?.stored);
  skip('10. buka Analitik hari ini di dashboard: angka shift uji muncul');
  skip('11. restart layanan BE: tidak ada data ganda, Andon menyambung ulang sendiri');
}

try {
  await main();
} catch (err) {
  if (!err.message.startsWith('Berhenti:')) {
    failed += 1;
    console.log(`GAGAL  ${err.message}`);
  }
} finally {
  console.log(failed ? `\n${failed} langkah GAGAL` : '\nSemua langkah otomatis LULUS');
  process.exit(failed ? 1 : 0);
}
