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

/** Keadaan mesin selama sesi shift. RUNNING setelah start, IDLE setelah finish (P6); STOP/BREAK/SETUP lewat event `state` (P7). */
export const MACHINE_STATES = ['IDLE', 'RUNNING', 'STOP', 'BREAK', 'SETUP'];

export const MACHINE_STATE_LABELS = { IDLE: 'Idle', RUNNING: 'Produksi', STOP: 'Abnormality', BREAK: 'Break', SETUP: 'Dandori' };

/** Jenis jeda di downtime_logs. Break ikut dicatat, tetapi bukan downtime di OEE (terjadwal). */
export const DOWNTIME_TYPES = ['ABNORMALITY', 'BREAK', 'SETUP'];

/** Keadaan mesin selama jeda berjenis tertentu. */
export const DOWNTIME_STATE = { ABNORMALITY: 'STOP', BREAK: 'BREAK', SETUP: 'SETUP' };

/**
 * Tabel perpindahan keadaan mesin (P7), dipakai event socket `state`.
 * Start shift (→ RUNNING) dan finish shift (→ IDLE) lewat REST, tidak ada di sini.
 * STOP, BREAK, dan SETUP hanya bisa dimasuki dari RUNNING, jadi dua jeda
 * tidak mungkin berjalan bersamaan. FE menyalin aturan yang sama di
 * src/config/machineActions.js.
 *
 *   downtimeType  membuka satu baris downtime_logs
 *   requires      field wajib di payload (id masterdata aktif)
 */
export const STATE_RULES = {
  ABNORMALITY_START: { from: 'RUNNING', to: 'STOP', downtimeType: 'ABNORMALITY', requires: 'abnormalityId', label: 'Mulai abnormality' },
  ABNORMALITY_END: { from: 'STOP', to: 'RUNNING', label: 'Selesai abnormality' },
  BREAK_START: { from: 'RUNNING', to: 'BREAK', downtimeType: 'BREAK', label: 'Mulai break' },
  BREAK_END: { from: 'BREAK', to: 'RUNNING', label: 'Selesai break' },
  SETUP_START: { from: 'RUNNING', to: 'SETUP', downtimeType: 'SETUP', requires: 'productionSetupId', label: 'Mulai dandori' },
  SETUP_END: { from: 'SETUP', to: 'RUNNING', label: 'Selesai dandori' },
};

export const STATE_EVENTS = Object.keys(STATE_RULES);
