// Daftar tetap yang dipakai model, validator, dan dokumentasi.
// Mengubah daftar ini juga butuh migrasi baru untuk CHECK constraint di basis data.

/** Kelompok penyebab abnormality (4M + 1E). */
export const CAUSE_GROUPS = ['MAN', 'MACHINE', 'MATERIAL', 'METHOD', 'ENVIRONMENT'];

/** Tindakan atas part cacat. */
export const DEFECT_ACTIONS = ['REWORK', 'SCRAP'];

/** Status work order (P6). Ditulis ulang di migrasi …16000002 untuk CHECK constraint. */
export const WO_STATUSES = ['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'REJECTED', 'IN_PROGRESS', 'FINISHED', 'CANCELLED'];

export const WO_STATUS_LABELS = {
  DRAFT: 'Draft',
  WAITING_APPROVAL: 'Menunggu persetujuan',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
  IN_PROGRESS: 'Berjalan',
  FINISHED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

/**
 * Aksi work order lewat POST /work-orders/:id/<aksi>. Satu tabel untuk route
 * (izin), service (dari status mana, ke status apa), dan pesan error.
 * FE menyalin tabel yang sama di src/config/workOrder.js.
 *
 * IN_PROGRESS dan FINISHED tidak ada di sini: keduanya hanya dicapai lewat
 * start dan finish shift di Playground (POST /shift-sessions).
 */
export const WO_ACTIONS = {
  submit: { from: ['DRAFT'], to: 'WAITING_APPROVAL', permission: 'workorder:write', verb: 'diajukan' },
  approve: { from: ['WAITING_APPROVAL'], to: 'APPROVED', permission: 'workorder:approve', verb: 'disetujui' },
  reject: { from: ['WAITING_APPROVAL'], to: 'REJECTED', permission: 'workorder:approve', verb: 'ditolak', needsReason: true },
  cancel: {
    from: ['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'IN_PROGRESS'],
    to: 'CANCELLED',
    permission: 'workorder:approve',
    verb: 'dibatalkan',
    needsReason: true,
  },
};

/** Keadaan mesin selama sesi shift. P6 hanya RUNNING (setelah start) dan IDLE (setelah finish). */
export const MACHINE_STATES = ['IDLE', 'RUNNING', 'STOP', 'BREAK', 'SETUP'];
