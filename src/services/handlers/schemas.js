import { joinSchema, shootSchema, stateSchema } from '../../validators/index.js';
import { AppError, zodDetails } from '../../utils/helpers.js';

// Skema Zod per event socket /production. Bentuk salah → 400 VALIDATION_ERROR,
// dengan pesan isu pertama agar terbaca langsung di toast Playground.
const SCHEMAS = { join: joinSchema, shoot: shootSchema, state: stateSchema };

export function parse(event, payload) {
  const result = SCHEMAS[event].safeParse(payload ?? {});
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', result.error.issues[0]?.message ?? 'Data tidak valid', zodDetails(result.error));
  }
  return result.data;
}
