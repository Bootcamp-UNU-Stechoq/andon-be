import { Op, fn, col, where as sqlWhere } from 'sequelize';
import { sequelize } from '../models/index.js';
import { AppError, parsePagination, parseWith } from '../utils/helpers.js';

/**
 * Pola CRUD yang sama untuk semua masterdata, ditulis sekali (modul P5 bagian 3).
 * Aturan khusus tiap entitas masuk lewat hook.
 *
 * Opsi:
 *   label             nama untuk pesan error, misalnya 'Shift'
 *   schema            schema Zod untuk buat dan ubah (field tak dikenal dibuang)
 *   updateSchema      schema khusus ubah bila berbeda (misalnya kata sandi opsional)
 *   searchFields      kolom yang dicari oleh ?search=
 *   filters           filter tambahan dari query, misalnya { roleId: (v) => ({ roleId: Number(v) }) }
 *   unique            [{ field, code, message }] diperiksa tanpa peduli huruf besar/kecil → 409
 *   include, present  relasi yang ikut dibaca, dan cara membentuk JSON keluaran
 *   beforeCreate(data, t), beforeUpdate(row, data, t), beforeDeactivate(row, t), afterSave(row, data, t)
 *
 * Masterdata tidak dihapus. Menonaktifkan = PATCH { isActive: false },
 * dan saat itu hook beforeDeactivate dijalankan.
 */
export default function crud(Model, {
  label,
  schema,
  updateSchema = schema,
  searchFields = [],
  filters = {},
  unique = [],
  include = [],
  present = (row) => row.toJSON(),
  beforeCreate,
  beforeUpdate,
  beforeDeactivate,
  afterSave,
} = {}) {
  // Nilai unik dibandingkan tanpa peduli huruf besar/kecil: "pagi" bentrok dengan "Pagi"
  async function assertUnique(data, selfId, transaction) {
    for (const { field, code, message } of unique) {
      const value = data[field];
      if (typeof value !== 'string') continue;
      const column = Model.getAttributes()[field].field;
      const clash = await Model.findOne({
        where: {
          [Op.and]: [
            sqlWhere(fn('lower', col(column)), value.toLowerCase()),
            ...(selfId ? [{ id: { [Op.ne]: selfId } }] : []),
          ],
        },
        transaction,
      });
      if (clash) throw new AppError(409, code, message(value));
    }
  }

  async function findRow(id, transaction) {
    const row = await Model.findByPk(id, { include, transaction });
    if (!row) throw new AppError(404, 'NOT_FOUND', `${label} tidak ditemukan`);
    return row;
  }

  return {
    async list({ search, active, page, limit, ...query } = {}) {
      const pagination = parsePagination({ page, limit });
      const where = {};
      if (active === 'true' || active === 'false') where.isActive = active === 'true';
      if (search && searchFields.length > 0) {
        where[Op.or] = searchFields.map((field) => ({ [field]: { [Op.iLike]: `%${search}%` } }));
      }
      for (const [key, toWhere] of Object.entries(filters)) {
        if (query[key] !== undefined && query[key] !== '') Object.assign(where, toWhere(query[key]));
      }

      const { rows, count } = await Model.findAndCountAll({
        where,
        include,
        distinct: true, // agar count tidak terhitung ganda karena relasi
        limit: pagination.limit,
        offset: pagination.offset,
        order: [['id', 'ASC']],
      });
      return {
        rows: rows.map(present),
        meta: { page: pagination.page, limit: pagination.limit, total: count },
      };
    },

    async getById(id) {
      return present(await findRow(id));
    },

    async create(input) {
      const data = parseWith(schema, input);
      const row = await sequelize.transaction(async (t) => {
        await assertUnique(data, null, t);
        if (beforeCreate) await beforeCreate(data, t);
        const created = await Model.create(data, { transaction: t });
        if (afterSave) await afterSave(created, data, t);
        return created;
      });
      return present(await findRow(row.id));
    },

    // PATCH boleh mengirim sebagian field, jadi yang divalidasi adalah
    // gabungan data lama dan data baru
    async update(id, input) {
      await sequelize.transaction(async (t) => {
        const row = await findRow(id, t);
        const data = parseWith(updateSchema, { ...present(row), ...input });
        await assertUnique(data, row.id, t);
        if (row.isActive && data.isActive === false && beforeDeactivate) await beforeDeactivate(row, t);
        if (beforeUpdate) await beforeUpdate(row, data, t);
        await row.update(data, { transaction: t });
        if (afterSave) await afterSave(row, data, t);
      });
      return present(await findRow(id));
    },

    async deactivate(id) {
      return this.update(id, { isActive: false });
    },
  };
}
