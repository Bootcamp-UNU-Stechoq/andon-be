import { z } from 'zod';
import { TIME_PATTERN, durationMinutes } from '../services/shiftTime.js';

// Aturan sama dengan form di FE (src/pages/masterdata/*.vue), karena BE
// tetap harus memeriksa sendiri: siapa pun bisa memanggil API tanpa FE.
// Field yang tidak tercantum dibuang oleh Zod (termasuk id dan createdAt).

const isActive = z.boolean({ error: 'Status aktif harus true atau false' }).default(true);
const required = (message) => z.string({ error: message }).trim().min(1, message);
const prefixedCode = (label, prefix) => required(`Kode ${label} wajib diisi`)
  .refine((value) => value.startsWith(prefix), `Kode harus diawali ${prefix}`);

export const loginSchema = z.object({
  email: z.email('Masukkan email yang valid'),
  password: z.string({ error: 'Kata sandi wajib diisi' }).min(1, 'Kata sandi wajib diisi'),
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
  isActive,
});

export const productionSetupSchema = z.object({
  code: prefixedCode('setup produksi', 'ST-'),
  name: required('Nama setup produksi wajib diisi'),
  isActive,
});

export const defectSchema = z.object({
  code: prefixedCode('defect', 'DF-'),
  name: required('Nama defect wajib diisi'),
  isActive,
});

export const roleSchema = z.object({
  name: required('Nama peran wajib diisi'),
  description: z.string().trim().max(200, 'Keterangan maksimal 200 karakter').nullish(),
  isActive,
});

const userBase = {
  name: required('Nama wajib diisi'),
  email: z.email('Format email tidak valid').transform((value) => value.toLowerCase()),
  roleId: z.number({ error: 'Peran wajib dipilih' }).int(),
  machineIds: z.array(z.number().int()).default([]),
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
