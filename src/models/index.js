import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import { CAUSE_GROUPS, DEFECT_ACTIONS } from '../constants.js';

// Semua model di satu berkas agar relasinya terlihat sekaligus.
// underscored: kolom snake_case di basis data, atribut camelCase di kode dan JSON.
const common = { underscored: true };

// Kolom kode masterdata (abnormality, setup produksi, defect) berpola sama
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
  plannedCtSec: {
    type: DataTypes.DECIMAL(8, 2),
    allowNull: false,
    // PostgreSQL mengembalikan DECIMAL sebagai string; FE butuh angka
    get() {
      const value = this.getDataValue('plannedCtSec');
      return value === null || value === undefined ? value : Number(value);
    },
  },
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

export const WorkOrder = sequelize.define('WorkOrder', {
  number: { type: DataTypes.STRING(30), allowNull: false, unique: true },
  productionDate: { type: DataTypes.DATEONLY, allowNull: false },
  machineId: { type: DataTypes.INTEGER, allowNull: false },
  itemId: { type: DataTypes.INTEGER, allowNull: false },
  planQty: { type: DataTypes.INTEGER, allowNull: false },
  status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'DRAFT' },
}, { ...common, tableName: 'work_orders' });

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

WorkOrder.belongsTo(Machine, { foreignKey: 'machineId', as: 'machine' });
WorkOrder.belongsTo(Item, { foreignKey: 'itemId', as: 'item' });

RefreshToken.belongsTo(User, { foreignKey: 'userId' });

export { sequelize };
