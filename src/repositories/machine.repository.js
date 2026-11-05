import { MachineItem } from '../models/index.js';

/** Ganti seluruh daftar item yang boleh diproduksi sebuah mesin. */
export async function replaceItemIds(machineId, itemIds, { transaction } = {}) {
  await MachineItem.destroy({ where: { machineId }, transaction });
  if (itemIds.length > 0) {
    await MachineItem.bulkCreate(itemIds.map((itemId) => ({ machineId, itemId })), { transaction });
  }
}
