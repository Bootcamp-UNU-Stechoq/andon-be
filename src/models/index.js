import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import { CAUSE_GROUPS, DEFECT_ACTIONS, WO_STATUSES, MACHINE_STATES, DOWNTIME_TYPES } from '../constants.js';

// Semua model di satu berkas agar relasinya terlihat sekaligus.
// underscored: kolom snake_case di basis data, atribut camelCase di kode dan JSON.
const common = { underscored: true };

// Kolom kode masterdata (abnormality, setup produksi, defect) berpola sama
// PostgreSQL mengembalikan DECIMAL sebagai string; FE butuh angka
const decimal = (name, precision = 8) => ({
  type: DataTypes.DECIMAL(precision, 2),
  get() {
    const value = this.getDataValue(name);
    return value === null || value === undefined ? value : Number(value);
  },
});

const codeColumns = {
  code: { type: DataTypes.STRING(20), allowNull: false, unique: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
};

export const Role = sequelize.define('Role', {
  name: { type: DataTypes.STRING(50), allowNull: false, unique: true },
  description: { type: DataTypes.STRING(200) },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, { ...common, tableName: 'roles' });

export const RolePermission = sequelize.define('RolePermission', {
  roleId: { type: DataTypes.INTEGER, allowNull: false },
  permission: { type: DataTypes.STRING(50), allowNull: false },
}, { ...common, tableName: 'role_permissions', timestamps: false });

export const User = sequelize.define('User', {
  // Nomor induk karyawan, unik, disimpan huruf besar
  nik: { type: DataTypes.STRING(20), allowNull: false, unique: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  email: { type: DataTypes.STRING(150), allowNull: false, unique: true },
  passwordHash: { type: DataTypes.STRING(100), allowNull: false },
  roleId: { type: DataTypes.INTEGER, allowNull: false },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, {
  ...common,
  tableName: 'users',
  // Hash tidak pernah ikut terbaca kecuali diminta lewat scope withPassword
  defaultScope: { attributes: { exclude: ['passwordHash'] } },
  scopes: { withPassword: { attributes: { include: ['passwordHash'] } } },
});

export const UserMachine = sequelize.define('UserMachine', {
  userId: { type: DataTypes.INTEGER, primaryKey: true },
  machineId: { type: DataTypes.INTEGER, primaryKey: true },
}, { ...common, tableName: 'user_machines', timestamps: false });

export const Shift = sequelize.define('Shift', {
  name: { type: DataTypes.STRING(50), allowNull: false, unique: true },
  startTime: { type: DataTypes.STRING(5), allowNull: false },
  endTime: { type: DataTypes.STRING(5), allowNull: false },
  breakMinutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, { ...common, tableName: 'shifts' });

export const Machine = sequelize.define('Machine', {
  code: { type: DataTypes.STRING(20), allowNull: false, unique: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  line: { type: DataTypes.STRING(50), allowNull: false },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, { ...common, tableName: 'machines' });

export const Item = sequelize.define('Item', {
  partNumber: { type: DataTypes.STRING(50), allowNull: false, unique: true },
  partName: { type: DataTypes.STRING(100), allowNull: false },
  plannedCtSec: { ...decimal('plannedCtSec'), allowNull: false },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, { ...common, tableName: 'items' });

export const Abnormality = sequelize.define('Abnormality', {
  ...codeColumns,
  // Kelompok penyebab dari daftar tetap (4M + 1E)
  causeGroup: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [CAUSE_GROUPS] } },
}, { ...common, tableName: 'abnormalities' });

export const ProductionSetup = sequelize.define('ProductionSetup', {
  ...codeColumns,
  // Waktu standar setup dalam menit, > 0
  standardMinutes: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
}, { ...common, tableName: 'production_setups' });

export const Defect = sequelize.define('Defect', {
  ...codeColumns,
  // Tindakan atas part cacat, dari daftar tetap
  action: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [DEFECT_ACTIONS] } },
}, { ...common, tableName: 'defects' });

// Item yang boleh diproduksi di sebuah mesin
export const MachineItem = sequelize.define('MachineItem', {
  machineId: { type: DataTypes.INTEGER, primaryKey: true },
  itemId: { type: DataTypes.INTEGER, primaryKey: true },
}, { ...common, tableName: 'machine_items', timestamps: false });

// Rencana bulanan dari Excel (P6): target per tanggal, mesin, item, dan shift
export const MonthlyPlan = sequelize.define('MonthlyPlan', {
  month: { type: DataTypes.CHAR(7), allowNull: false },
  productionDate: { type: DataTypes.DATEONLY, allowNull: false },
  machineId: { type: DataTypes.INTEGER, allowNull: false },
  itemId: { type: DataTypes.INTEGER, allowNull: false },
  shiftId: { type: DataTypes.INTEGER, allowNull: false },
  plannedQty: { type: DataTypes.INTEGER, allowNull: false },
  plannedCtSec: { ...decimal('plannedCtSec'), allowNull: false },
  plannedDandoriMin: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  createdBy: { type: DataTypes.INTEGER },
}, { ...common, tableName: 'monthly_plans' });

export const WorkOrder = sequelize.define('WorkOrder', {
  // PROD-YYYYMMDD-NNNN, dibuat BE (services/workOrder.service.js)
  number: { type: DataTypes.STRING(30), allowNull: false, unique: true },
  productionDate: { type: DataTypes.DATEONLY, allowNull: false },
  shiftId: { type: DataTypes.INTEGER },
  machineId: { type: DataTypes.INTEGER, allowNull: false },
  itemId: { type: DataTypes.INTEGER, allowNull: false },
  monthlyPlanId: { type: DataTypes.INTEGER },
  planQty: { type: DataTypes.INTEGER, allowNull: false },
  plannedCtSec: { ...decimal('plannedCtSec'), allowNull: false },
  plannedDandoriMin: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'DRAFT', validate: { isIn: [WO_STATUSES] } },
  // Alasan tolak/batal terakhir
  statusReason: { type: DataTypes.TEXT },
}, { ...common, tableName: 'work_orders' });

export const WorkOrderHistory = sequelize.define('WorkOrderHistory', {
  workOrderId: { type: DataTypes.INTEGER, allowNull: false },
  action: { type: DataTypes.STRING(20), allowNull: false },
  fromStatus: { type: DataTypes.STRING(20) },
  toStatus: { type: DataTypes.STRING(20), allowNull: false },
  reason: { type: DataTypes.TEXT },
  userId: { type: DataTypes.INTEGER },
}, { ...common, tableName: 'work_order_histories', updatedAt: false });

// Satu kali start shift sampai finish shift untuk satu WO di satu mesin
export const ShiftSession = sequelize.define('ShiftSession', {
  workOrderId: { type: DataTypes.INTEGER, allowNull: false },
  machineId: { type: DataTypes.INTEGER, allowNull: false },
  operatorId: { type: DataTypes.INTEGER },
  startedAt: { type: DataTypes.DATE, allowNull: false },
  finishedAt: { type: DataTypes.DATE },
  state: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'RUNNING', validate: { isIn: [MACHINE_STATES] } },
  stateSince: { type: DataTypes.DATE, allowNull: false },
  output: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  lastCycleAt: { type: DataTypes.DATE },
}, { ...common, tableName: 'shift_sessions' });

// Satu baris = satu Shoot
export const ProductionCycle = sequelize.define('ProductionCycle', {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  shiftSessionId: { type: DataTypes.INTEGER, allowNull: false },
  messageId: { type: DataTypes.UUID, allowNull: false, unique: true },
  occurredAt: { type: DataTypes.DATE, allowNull: false },
  receivedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  outputAfter: { type: DataTypes.INTEGER, allowNull: false },
  // P6 menyimpan selisih dengan Shoot sebelumnya. Sejak P7 tidak diisi lagi:
  // CT aktual dibaca dari view v_cycle_ct (Shoot terlambat tidak merusak CT lain)
  ctSec: decimal('ctSec', 10),
  // Segmen RUNNING (machine_state_logs) tempat Shoot ini jatuh (P7)
  stateLogId: { type: DataTypes.BIGINT },
}, { ...common, tableName: 'production_cycles', timestamps: false });

// P7: satu baris = satu keadaan mesin; endedAt kosong = keadaan yang sedang berjalan
export const MachineStateLog = sequelize.define('MachineStateLog', {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  machineId: { type: DataTypes.INTEGER, allowNull: false },
  shiftSessionId: { type: DataTypes.INTEGER, allowNull: false },
  state: { type: DataTypes.STRING(10), allowNull: false, validate: { isIn: [MACHINE_STATES] } },
  startedAt: { type: DataTypes.DATE, allowNull: false },
  endedAt: { type: DataTypes.DATE },
  messageId: { type: DataTypes.UUID, unique: true },
}, { ...common, tableName: 'machine_state_logs', updatedAt: false });

// P7: satu baris = satu jeda. Total satu sesi = jumlah durationSec + jeda berjalan
export const DowntimeLog = sequelize.define('DowntimeLog', {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  machineId: { type: DataTypes.INTEGER, allowNull: false },
  shiftSessionId: { type: DataTypes.INTEGER, allowNull: false },
  type: { type: DataTypes.STRING(12), allowNull: false, validate: { isIn: [DOWNTIME_TYPES] } },
  abnormalityId: { type: DataTypes.INTEGER },
  productionSetupId: { type: DataTypes.INTEGER },
  startedAt: { type: DataTypes.DATE, allowNull: false },
  endedAt: { type: DataTypes.DATE },
  durationSec: decimal('durationSec', 10),
}, { ...common, tableName: 'downtime_logs', updatedAt: false });

// P7: input NG dari Playground
export const DefectLog = sequelize.define('DefectLog', {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  shiftSessionId: { type: DataTypes.INTEGER, allowNull: false },
  machineId: { type: DataTypes.INTEGER, allowNull: false },
  defectId: { type: DataTypes.INTEGER, allowNull: false },
  qty: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  note: { type: DataTypes.STRING(500) },
  reportedBy: { type: DataTypes.INTEGER },
  occurredAt: { type: DataTypes.DATE, allowNull: false },
}, { ...common, tableName: 'defect_logs', updatedAt: false });

// P7: Playground mesin itu sedang tersambung (dipakai Andon P9)
export const MachineConnection = sequelize.define('MachineConnection', {
  machineId: { type: DataTypes.INTEGER, primaryKey: true },
  isConnected: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  lastSeenAt: { type: DataTypes.DATE, allowNull: false },
}, { ...common, tableName: 'machine_connections', timestamps: false });

// P7: event socket yang ditolak, agar QA bisa menelusurinya
export const IngestError = sequelize.define('IngestError', {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  event: { type: DataTypes.STRING(20), allowNull: false },
  payload: { type: DataTypes.JSONB },
  code: { type: DataTypes.STRING(40), allowNull: false },
  message: { type: DataTypes.TEXT, allowNull: false },
  userId: { type: DataTypes.INTEGER },
}, { ...common, tableName: 'ingest_errors', updatedAt: false });

export const RefreshToken = sequelize.define('RefreshToken', {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  familyId: { type: DataTypes.UUID, allowNull: false },
  tokenHash: { type: DataTypes.CHAR(64), allowNull: false, unique: true },
  expiresAt: { type: DataTypes.DATE, allowNull: false },
  revokedAt: { type: DataTypes.DATE },
  replacedById: { type: DataTypes.BIGINT },
  userAgent: { type: DataTypes.TEXT },
}, { ...common, tableName: 'refresh_tokens', updatedAt: false });

// ---------------------------------------------------------------------------
// Relasi
// ---------------------------------------------------------------------------

Role.hasMany(RolePermission, { foreignKey: 'roleId', as: 'permissions' });
RolePermission.belongsTo(Role, { foreignKey: 'roleId' });

Role.hasMany(User, { foreignKey: 'roleId' });
User.belongsTo(Role, { foreignKey: 'roleId', as: 'role' });

User.belongsToMany(Machine, { through: UserMachine, foreignKey: 'userId', otherKey: 'machineId', as: 'machines' });
Machine.belongsToMany(User, { through: UserMachine, foreignKey: 'machineId', otherKey: 'userId' });

Machine.belongsToMany(Item, { through: MachineItem, foreignKey: 'machineId', otherKey: 'itemId', as: 'items' });
Item.belongsToMany(Machine, { through: MachineItem, foreignKey: 'itemId', otherKey: 'machineId', as: 'machines' });

MonthlyPlan.belongsTo(Machine, { foreignKey: 'machineId', as: 'machine' });
MonthlyPlan.belongsTo(Item, { foreignKey: 'itemId', as: 'item' });
MonthlyPlan.belongsTo(Shift, { foreignKey: 'shiftId', as: 'shift' });

WorkOrder.belongsTo(Machine, { foreignKey: 'machineId', as: 'machine' });
WorkOrder.belongsTo(Item, { foreignKey: 'itemId', as: 'item' });
WorkOrder.belongsTo(Shift, { foreignKey: 'shiftId', as: 'shift' });
WorkOrder.belongsTo(MonthlyPlan, { foreignKey: 'monthlyPlanId', as: 'monthlyPlan' });
WorkOrder.hasMany(WorkOrderHistory, { foreignKey: 'workOrderId', as: 'history' });
WorkOrderHistory.belongsTo(User, { foreignKey: 'userId', as: 'user' });

ShiftSession.belongsTo(WorkOrder, { foreignKey: 'workOrderId', as: 'workOrder' });
ShiftSession.belongsTo(Machine, { foreignKey: 'machineId', as: 'machine' });
ShiftSession.hasMany(ProductionCycle, { foreignKey: 'shiftSessionId', as: 'cycles' });
ShiftSession.hasMany(MachineStateLog, { foreignKey: 'shiftSessionId', as: 'stateLogs' });
ShiftSession.hasMany(DowntimeLog, { foreignKey: 'shiftSessionId', as: 'downtimes' });
ShiftSession.hasMany(DefectLog, { foreignKey: 'shiftSessionId', as: 'defectLogs' });
DowntimeLog.belongsTo(Abnormality, { foreignKey: 'abnormalityId', as: 'abnormality' });
DowntimeLog.belongsTo(ProductionSetup, { foreignKey: 'productionSetupId', as: 'productionSetup' });
DefectLog.belongsTo(Defect, { foreignKey: 'defectId', as: 'defect' });

RefreshToken.belongsTo(User, { foreignKey: 'userId' });

export { sequelize };
