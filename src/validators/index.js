import { z } from 'zod';
import { TIME_PATTERN, durationMinutes } from '../services/shiftTime.js';
import { CAUSE_GROUPS, DEFECT_ACTIONS, STATE_EVENTS, STATE_RULES } from '../constants.js';

// Aturan sama dengan form di FE (src/pages/masterdata/*.vue), karena BE
// tetap harus memeriksa sendiri: siapa pun bisa memanggil API tanpa FE.
// Field yang tidak tercantum dibuang oleh Zod (termasuk id dan createdAt).

const isActive = z.boolean({ error: 'Status aktif harus true atau false' }).default(true);
const required = (message) => z.string({ error: message }).trim().min(1, message);
const prefixedCode = (label, prefix) => required(`Kode ${label} wajib diisi`)
  .refine((value) => value.startsWith(prefix), `Kode harus diawali ${prefix}`);
const oneOf = (values, label) => z.enum(values, { error: `${label} harus salah satu dari: ${values.join(', ')}` });
const ids = z.array(z.number().int()).default([]);

export const loginSchema = z.object({
  email: z.email('Masukkan email yang valid'),
  password: z.string({ error: 'Kata sandi wajib diisi' }).min(1, 'Kata sandi wajib diisi'),
});

// bcrypt hanya membaca 72 byte pertama; lebih dari itu diam-diam terpotong
export const changePasswordSchema = z.object({
  currentPassword: z.string({ error: 'Kata sandi saat ini wajib diisi' }).min(1, 'Kata sandi saat ini wajib diisi'),
  newPassword: z.string({ error: 'Kata sandi baru wajib diisi' })
    .min(8, 'Kata sandi baru minimal 8 karakter').max(72, 'Kata sandi baru maksimal 72 karakter'),
}).refine((data) => data.currentPassword !== data.newPassword, {
  path: ['newPassword'], message: 'Kata sandi baru harus berbeda dari kata sandi saat ini',
});

export const forceFinishSchema = z.object({
  reason: z.string().trim().max(500, 'Alasan maksimal 500 karakter').optional(),
  // Kosong = sekarang
  finishedAt: z.iso.datetime({ offset: true, error: 'finishedAt harus waktu ISO 8601' }).optional(),
});

export const shiftSchema = z.object({
  name: required('Nama shift wajib diisi'),
  startTime: z.string({ error: 'Jam mulai wajib diisi' }).regex(TIME_PATTERN, 'Format jam harus HH:mm'),
  endTime: z.string({ error: 'Jam selesai wajib diisi' }).regex(TIME_PATTERN, 'Format jam harus HH:mm'),
  breakMinutes: z.number({ error: 'Istirahat wajib diisi' }).int('Harus bilangan bulat').min(0, 'Istirahat minimal 0 menit'),
  isActive,
}).superRefine((shift, ctx) => {
  if (shift.startTime === shift.endTime) {
    ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'Jam selesai tidak boleh sama dengan jam mulai' });
  } else if (shift.breakMinutes >= durationMinutes(shift.startTime, shift.endTime)) {
    ctx.addIssue({ code: 'custom', path: ['breakMinutes'], message: 'Istirahat harus lebih singkat dari durasi shift' });
  }
});

export const machineSchema = z.object({
  code: prefixedCode('mesin', 'MC-'),
  name: required('Nama mesin wajib diisi'),
  line: required('Line wajib diisi'),
  // Item yang boleh diproduksi di mesin ini (tabel machine_items)
  itemIds: ids,
  isActive,
});

export const itemSchema = z.object({
  partNumber: required('Part number wajib diisi'),
  partName: required('Nama part wajib diisi'),
  plannedCtSec: z.number({ error: 'Cycle time wajib diisi' }).positive('Cycle time harus lebih dari 0 detik'),
  isActive,
});

export const abnormalitySchema = z.object({
  code: prefixedCode('abnormality', 'AB-'),
  name: required('Nama abnormality wajib diisi'),
  causeGroup: oneOf(CAUSE_GROUPS, 'Kelompok penyebab'),
  isActive,
});

export const productionSetupSchema = z.object({
  code: prefixedCode('setup produksi', 'ST-'),
  name: required('Nama setup produksi wajib diisi'),
  standardMinutes: z.number({ error: 'Waktu standar wajib diisi' })
    .int('Waktu standar harus bilangan bulat (menit)')
    .positive('Waktu standar harus lebih dari 0 menit'),
  isActive,
});

export const defectSchema = z.object({
  code: prefixedCode('defect', 'DF-'),
  name: required('Nama defect wajib diisi'),
  action: oneOf(DEFECT_ACTIONS, 'Tindakan'),
  isActive,
});

export const roleSchema = z.object({
  name: required('Nama peran wajib diisi'),
  description: z.string().trim().max(200, 'Keterangan maksimal 200 karakter').nullish(),
  isActive,
});

const userBase = {
  nik: required('NIK wajib diisi')
    .max(20, 'NIK maksimal 20 karakter')
    .regex(/^[A-Za-z0-9-]+$/, 'NIK hanya boleh huruf, angka, dan tanda -')
    .transform((value) => value.toUpperCase()),
  name: required('Nama wajib diisi'),
  email: z.email('Format email tidak valid').transform((value) => value.toLowerCase()),
  roleId: z.number({ error: 'Peran wajib dipilih' }).int(),
  machineIds: ids,
  isActive,
};

// Buat: kata sandi wajib. Ubah: boleh tidak dikirim (kata sandi lama tetap).
export const userCreateSchema = z.object({
  ...userBase,
  password: z.string({ error: 'Kata sandi wajib diisi' }).min(8, 'Kata sandi minimal 8 karakter'),
});

export const userUpdateSchema = z.object({
  ...userBase,
  password: z.union([z.literal(''), z.string().min(8, 'Kata sandi minimal 8 karakter')]).optional(),
});

// ---------------------------------------------------------------------------
// P6: work order, rencana bulanan, sesi shift, event Playground
// ---------------------------------------------------------------------------

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** YYYY-MM-DD yang benar-benar ada di kalender (2026-02-30 ditolak). */
export function isCalendarDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const productionDate = z.string({ error: 'Tanggal produksi wajib diisi' })
  .refine(isCalendarDate, 'Tanggal produksi harus berformat YYYY-MM-DD');
const id = (message) => z.number({ error: message }).int(message);

export const workOrderCreateSchema = z.object({
  productionDate,
  shiftId: id('Shift wajib dipilih'),
  machineId: id('Mesin wajib dipilih'),
  itemId: id('Part wajib dipilih'),
  planQty: z.number({ error: 'Rencana wajib diisi' }).int('Rencana harus bilangan bulat').positive('Rencana harus lebih dari 0'),
  // Kosong = CT item
  plannedCtSec: z.number({ error: 'CT harus berupa angka' }).positive('CT harus lebih dari 0 detik').optional(),
  plannedDandoriMin: z.number({ error: 'Dandori harus berupa angka' }).int('Dandori harus bilangan bulat').min(0, 'Dandori minimal 0 menit').default(0),
});

export const workOrderGenerateSchema = z.object({ productionDate });

// Alasan kosong dijawab 400 REASON_REQUIRED (kontrak FE), bukan VALIDATION_ERROR,
// jadi di sini hanya dirapikan; pemeriksaannya di service.
export const reasonSchema = z.object({
  reason: z.string().trim().max(500, 'Alasan maksimal 500 karakter').optional().catch(undefined),
});

export const monthSchema = z.object({
  month: z.string({ error: 'Bulan wajib diisi' }).regex(MONTH_PATTERN, 'Bulan harus berformat YYYY-MM'),
});

export const startSessionSchema = z.object({ workOrderId: id('workOrderId wajib diisi') });

// Event Socket.IO /production
export const joinSchema = z.object({ shiftSessionId: id('shiftSessionId wajib berupa angka') });

const eventBase = {
  messageId: z.uuid('messageId harus UUID'),
  shiftSessionId: id('shiftSessionId wajib berupa angka'),
  occurredAt: z.iso.datetime({ offset: true, error: 'occurredAt harus waktu ISO 8601' }),
};

export const shootSchema = z.object(eventBase);

// P7: abnormality, break, dandori. ABNORMALITY_START wajib abnormalityId,
// SETUP_START wajib productionSetupId (tabel STATE_RULES di constants.js).
export const stateSchema = z.object({
  ...eventBase,
  event: oneOf(STATE_EVENTS, 'event'),
  abnormalityId: id('abnormalityId harus berupa angka').optional(),
  productionSetupId: id('productionSetupId harus berupa angka').optional(),
}).superRefine((msg, ctx) => {
  const field = STATE_RULES[msg.event]?.requires;
  if (field && msg[field] === undefined) {
    ctx.addIssue({ code: 'custom', path: [field], message: `${field} wajib diisi untuk ${msg.event}` });
  }
});

// P7: input NG dari Playground (REST, agar penolakan langsung terlihat operator)
export const defectReportSchema = z.object({
  defectId: id('Jenis defect wajib dipilih'),
  qty: z.number({ error: 'Jumlah NG wajib diisi' }).int('Jumlah NG harus bilangan bulat').positive('Jumlah NG minimal 1'),
  note: z.string({ error: 'Catatan harus berupa teks' }).trim().max(500, 'Catatan maksimal 500 karakter')
    .nullish()
    .transform((value) => value || null),
});
