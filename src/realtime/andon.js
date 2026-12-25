import * as andonService from '../services/andon.service.js';
import { AppError } from '../utils/helpers.js';
import * as overviewService from '../services/overview.service.js';
import { andonRoom, OVERVIEW_ROOM, userRoom } from './hub.js';
import { requirePermission } from './socketAuth.js';
import logger from '../logger.js';

/*
 * Namespace /andon untuk layar Andon (P9): keadaan penuh lalu perubahan.
 * Izin baca saja, andon:read (peran Display, Supervisor, Admin).
 *
 *   klien → server   andon:subscribe 'MC-01'
 *                    ack sukses: keadaan penuh { ok: true, machine, workOrder, output, ... }
 *                    ack gagal:  { ok: false, error: { code, message } }
 *                                VALIDATION_ERROR, MACHINE_NOT_FOUND, INTERNAL_ERROR
 *
 *                    andon:unsubscribe 'MC-01'      keluar dari room mesin itu
 *                    overview:subscribe (P12)
 *                    ack: { ok: true, machines: [baris per mesin], serverTime }
 *                    overview:unsubscribe
 *
 *   server → klien   overview:change  satu baris papan yang berubah (services/overview.service.js)
 *                    andon:change ke room andon:<kode mesin>, selalu NILAI MUTLAK
 *                    (output: 431, bukan output: +1):
 *     { type: 'cycle',      machineCode, output, lastCtSec, occurredAt, serverTime }  handler shoot
 *     { type: 'state',      machineCode, state, since, serverTime }                   handler state, start/finish shift
 *     { type: 'hourly',     machineCode, rows, downtimeSec, planning, serverTime }    cron 5 menit, input NG
 *     { type: 'connection', machineCode, isConnected, serverTime }                    join/disconnect Playground
 *
 *   server → semua   alert:line  { machineCode, machineName, abnormalityCode, abnormalityName, since, serverTime }
 *
 * Pengirimnya realtime/hub.js, dipanggil dari services/andon.service.js
 * (publish*) setelah data tersimpan.
 *
 * Satu layar melanggan satu mesin. Subscribe ke mesin lain mengeluarkan socket
 * dari room sebelumnya. Room hilang saat koneksi putus dan perubahan selama
 * putus tidak pernah terkirim; layar wajib subscribe ulang setiap kali
 * tersambung, dan keadaan penuh memperbaiki yang terlewat.
 */

const fail = ({ code, message }) => ({ ok: false, error: { code, message } });

export default function setupAndon(io) {
  const nsp = io.of('/andon');
  // Autentikasi handshake + izin, middleware yang sama dengan /production
  nsp.use(requirePermission('andon:read'));

  nsp.on('connection', (socket) => {
    socket.join(userRoom(socket.data.user.sub));

    socket.on('overview:subscribe', async (ack) => {
      if (typeof ack !== 'function') return;
      try {
        await socket.join(OVERVIEW_ROOM); // sebelum membaca, alasannya sama dengan andon:subscribe
        ack({ ok: true, machines: await overviewService.list(), serverTime: new Date().toISOString() });
      } catch (err) {
        logger.error({ err, event: 'overview:subscribe' }, 'subscribe papan mesin gagal');
        ack(fail({ code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server' }));
      }
    });
    socket.on('overview:unsubscribe', () => socket.leave(OVERVIEW_ROOM));
    socket.on('andon:unsubscribe', (machineCode) => {
      if (typeof machineCode === 'string') socket.leave(andonRoom(machineCode.toUpperCase()));
    });

    socket.on('andon:subscribe', async (machineCode, ack) => {
      if (typeof ack !== 'function') return;
      try {
        const machine = await andonService.findMachine(machineCode);
        const target = andonRoom(machine.code);
        for (const room of socket.rooms) {
          if (room.startsWith('andon:') && room !== target) socket.leave(room);
        }
        // Masuk room SEBELUM keadaan penuh disusun: perubahan yang terjadi di
        // antaranya tetap sampai, dan keadaan penuh yang menyusul sudah memuatnya
        await socket.join(target);
        ack(await andonService.snapshot(machine));
      } catch (err) {
        if (err instanceof AppError && err.statusCode < 500) return ack(fail(err));
        logger.error({ err, event: 'andon:subscribe', machineCode }, 'subscribe layar Andon gagal');
        ack(fail({ code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server' }));
      }
    });
  });

  return nsp;
}
