// Daftar tetap yang dipakai model, validator, dan dokumentasi.
// Mengubah daftar ini juga butuh migrasi baru untuk CHECK constraint di basis data.

/** Kelompok penyebab abnormality (4M + 1E). */
export const CAUSE_GROUPS = ['MAN', 'MACHINE', 'MATERIAL', 'METHOD', 'ENVIRONMENT'];

/** Tindakan atas part cacat. */
export const DEFECT_ACTIONS = ['REWORK', 'SCRAP'];
