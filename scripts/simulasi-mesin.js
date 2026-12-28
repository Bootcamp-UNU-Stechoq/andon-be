// Menjalankan satu mesin seperti operator sungguhan (REST + Socket.IO), agar
// layar Andon dan beranda bergerak selama demo: Shoot mengikuti CT rencana,
// sesekali abnormality, sesekali NG. Berhenti dengan Ctrl+C.
//
//   npm run demo:simulasi
//
//   API_URL             bawaan http://localhost:3000
//   SIMULASI_EMAIL      bawaan operator2@contoh.id (MC-03, dibuat npm run demo:siap)
//   SIMULASI_PASSWORD   bawaan password123
//
// Memakai shift yang sedang terbuka di mesin akun itu, atau memulai WO siap
// pertama. Shift dibiarkan terbuka saat berhenti, jadi bisa dilanjutkan.
import crypto from 'node:crypto';
import { io } from 'socket.io-client';

const API_URL = (process.env.API_URL || 'http://localhost:3000').replace(/\/+$/, '');
const email = process.env.SIMULASI_EMAIL || 'operator2@contoh.id';
const password = process.env.SIMULASI_PASSWORD || 'password123';
const STOP_EVERY_MS = [120_000, 240_000]; // jarak antar abnormality
const STOP_FOR_MS = [15_000, 40_000];
const NG_CHANCE = 0.02;

const between = ([min, max]) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const log = (text) => console.log(`${new Date().toLocaleTimeString('id-ID')}  ${text}`);

let stopping = false;
let wake = () => {};
const sleep = (ms) => new Promise((resolve) => {
  if (stopping) { resolve(); return; }
  const timer = setTimeout(resolve, ms);
  wake = () => { clearTimeout(timer); resolve(); };
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; wake(); });

let token;
async function login() {
  const { accessToken } = await api('/auth/login', { method: 'POST', body: { email, password } });
  token = accessToken;
  return token;
}

/** Token habis (15 menit) → login ulang sekali. */
async function api(path, { method = 'GET', body, retry = true } = {}) {
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (res.status === 401 && retry && path !== '/auth/login') {
    await login();
    return api(path, { method, body, retry: false });
  }
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json?.error?.message ?? ''}`);
  return json.data;
}

async function openSession() {
  const [open] = await api('/shift-sessions?open=true');
  if (open) return open;
  const [workOrder] = await api('/work-orders?status=APPROVED&limit=1');
  if (!workOrder) throw new Error('Tidak ada shift terbuka atau work order siap. Jalankan npm run demo:siap lebih dulu');
  return api('/shift-sessions', { method: 'POST', body: { workOrderId: workOrder.id } });
}

async function main() {
  await login();
  const session = await openSession();
  const abnormalities = await api('/abnormalities?active=true');
  const defects = await api('/defects?active=true');
  const ctMs = Number(session.workOrder.plannedCtSec) * 1000;

  // Setiap sambungan (ulang) memakai token baru; room hilang saat putus, jadi join lagi
  const socket = io(`${API_URL}/production`, {
    transports: ['websocket'],
    auth: (callback) => login().then((fresh) => callback({ token: fresh }), () => callback({ token })),
  });
  // Handshake yang ditolak tidak dicoba ulang otomatis oleh Socket.IO
  socket.on('connect_error', (err) => {
    log(`belum tersambung: ${err.message}`);
    if (!socket.active && !stopping) setTimeout(() => socket.connect(), 5000);
  });
  let joined = false;
  let state = session.state;
  socket.on('disconnect', () => { joined = false; log('koneksi putus'); });
  socket.on('connect', async () => {
    const ack = await socket.timeout(5000).emitWithAck('join', { shiftSessionId: session.id }).catch(() => null);
    if (!ack?.ok) {
      log(`join ditolak: ${ack?.error?.message ?? 'server tidak menjawab'}`);
      if (ack?.error?.code === 'SESSION_CLOSED' || ack?.error?.code === 'NOT_FOUND') { stopping = true; wake(); }
      return;
    }
    state = ack.state;
    joined = true;
    log(`tersambung ke ${session.workOrder.machine.code}, WO ${session.workOrder.number}, output ${ack.output}`);
  });

  /** Kirim sampai dijawab, dengan messageId yang sama (aturan antrean Playground). */
  async function send(event, data) {
    const payload = { messageId: crypto.randomUUID(), shiftSessionId: session.id, occurredAt: new Date().toISOString(), ...data };
    while (!stopping) {
      if (joined) {
        const ack = await socket.timeout(5000).emitWithAck(event, payload).catch(() => null);
        if (ack?.ok) return ack;
        if (ack) {
          if (ack.error.code === 'SESSION_CLOSED' || ack.error.code === 'NOT_FOUND') { log('shift sudah diakhiri'); stopping = true; }
          else log(`${event} ditolak: ${ack.error.message}`);
          return null;
        }
      }
      await sleep(1000);
    }
    return null;
  }

  const END_EVENT = { STOP: 'ABNORMALITY_END', BREAK: 'BREAK_END', SETUP: 'SETUP_END' };
  async function resume() {
    if (!END_EVENT[state]) return;
    const ack = await send('state', { event: END_EVENT[state] });
    if (ack) { state = ack.state; log('produksi berjalan lagi'); }
  }

  while (!joined && !stopping) await sleep(200);
  await resume();
  let nextStop = Date.now() + between(STOP_EVERY_MS);
  while (!stopping) {
    await sleep(ctMs * (1 + Math.random() * 0.2));
    if (stopping) break;
    if (Date.now() >= nextStop && abnormalities.length) {
      const abnormality = pick(abnormalities);
      const ack = await send('state', { event: 'ABNORMALITY_START', abnormalityId: abnormality.id });
      if (ack) {
        state = ack.state;
        log(`berhenti: ${abnormality.name}`);
        await sleep(between(STOP_FOR_MS));
        // Ctrl+C saat berhenti: mesin tetap dikembalikan ke Produksi
        const wasStopping = stopping;
        stopping = false;
        await resume();
        stopping = wasStopping || stopping;
      }
      nextStop = Date.now() + between(STOP_EVERY_MS);
      continue;
    }
    const ack = await send('shoot');
    if (ack && ack.output % 10 === 0) log(`output ${ack.output}`);
    if (ack && defects.length && Math.random() < NG_CHANCE) {
      const defect = pick(defects);
      await api(`/shift-sessions/${session.id}/defects`, { method: 'POST', body: { defectId: defect.id, qty: 1 } })
        .then(() => log(`NG 1 pcs: ${defect.name}`), (err) => log(err.message));
    }
  }
  socket.close();
  log('simulasi berhenti; shift dibiarkan terbuka');
}

main().then(() => process.exit(0), (err) => {
  console.error(err.message);
  process.exit(1);
});
