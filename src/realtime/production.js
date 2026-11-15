import { ZodError } from 'zod';
import * as userRepo from '../repositories/user.repository.js';
import * as permissionRepo from '../repositories/permission.repository.js';
import * as shiftSessionService from '../services/shiftSession.service.js';
import { joinSchema, shootSchema } from '../validators/index.js';
import { requirePermission } from './socketAuth.js';

/*
 * Namespace /production untuk Operator Playground (P6; P7 menambah `state`).
 *
 *   klien → server              ack sukses
 *   join  { shiftSessionId }    { ok: true, output, state, since }
 *   shoot { messageId,          { ok: true, output }  output = jumlah mutlak, bukan selisih
 *           shiftSessionId,     kiriman ulang messageId yang sama:
 *           occurredAt }        { ok: true, output, duplicate: true }
 *
 *   ack gagal: { ok: false, error: { code, message } }
 *     VALIDATION_ERROR, NOT_FOUND, SESSION_CLOSED, MACHINE_NOT_RUNNING,
 *     INVALID_TIME, LATE_EVENT, FORBIDDEN, INTERNAL_ERROR
 *
 * Ack baru dikirim setelah data tersimpan (COMMIT). Tanpa ack, klien tidak
 * tahu apakah Shoot sudah tercatat.
 *
 * Room `session:<id>` hilang saat koneksi putus, jadi Playground mengirim
 * join lagi setiap kali tersambung. Room dipakai untuk mengetahui mesin mana
 * yang Playground-nya sedang tersambung (layar Andon P9).
 */

const ok = (data = {}) => ({ ok: true, ...data });
const fail = (code, message) => ({ ok: false, error: { code, message } });

/** Mesin yang Playground-nya sedang tersambung: machineId → jumlah socket. */
const connectedMachines = new Map();

export function isMachineConnected(machineId) {
  return (connectedMachines.get(machineId) ?? 0) > 0;
}

function markConnected(socket, machineId) {
  if (socket.data.machineIds?.has(machineId)) return;
  socket.data.machineIds ??= new Set();
  socket.data.machineIds.add(machineId);
  connectedMachines.set(machineId, (connectedMachines.get(machineId) ?? 0) + 1);
}

function markDisconnected(socket) {
  for (const machineId of socket.data.machineIds ?? []) {
    const left = (connectedMachines.get(machineId) ?? 1) - 1;
    if (left > 0) connectedMachines.set(machineId, left);
    else connectedMachines.delete(machineId);
  }
}

/** Jalankan handler, lalu ubah hasil/error menjadi bentuk ack. */
async function toAck(handler) {
  try {
    return ok(await handler());
  } catch (err) {
    if (err instanceof ZodError) return fail('VALIDATION_ERROR', err.issues[0]?.message ?? 'Data tidak valid');
    if (err instanceof shiftSessionService.AckError) return fail(err.code, err.message);
    console.error('[production]', err);
    return fail('INTERNAL_ERROR', 'Terjadi kesalahan pada server');
  }
}

export default function setupProduction(io) {
  const nsp = io.of('/production');
  nsp.use(requirePermission('production:operate'));

  nsp.on('connection', (socket) => {
    const { sub: userId } = socket.data.user;
    const reply = (ack) => (typeof ack === 'function' ? ack : () => {});

    // Mesin yang dipegang dibaca ulang di setiap join, sehingga perubahan
    // penugasan oleh admin berlaku saat Playground menyambung ulang
    let machineIds = null;

    socket.on('join', async (payload, ack) => {
      reply(ack)(await toAck(async () => {
        const { shiftSessionId } = joinSchema.parse(payload ?? {});
        const owned = await permissionRepo.findForUser(userId);
        if (!owned?.has('production:operate')) throw new shiftSessionService.AckError('FORBIDDEN', 'Anda tidak berhak melakukan aksi ini');
        machineIds = await userRepo.findMachineIds(userId);

        const { session, output, state, since } = await shiftSessionService.joinInfo(machineIds, shiftSessionId);
        await socket.join(`session:${session.id}`);
        markConnected(socket, session.machineId);
        return { output, state, since };
      }));
    });

    socket.on('shoot', async (payload, ack) => {
      reply(ack)(await toAck(async () => {
        const shoot = shootSchema.parse(payload ?? {});
        machineIds ??= await userRepo.findMachineIds(userId);
        return shiftSessionService.recordShoot(machineIds, shoot);
      }));
    });

    socket.on('disconnect', () => markDisconnected(socket));
  });

  return nsp;
}
