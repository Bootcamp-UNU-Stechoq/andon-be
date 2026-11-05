import { parseWith } from '../utils/helpers.js';

// Memvalidasi req.body dengan schema Zod. Gagal → 400 VALIDATION_ERROR,
// details berisi isu Zod (FE memetakan path[0] ke field form).
export default function validate(schema) {
  return (req, res, next) => {
    try {
      req.body = parseWith(schema, req.body);
      next();
    } catch (err) {
      next(err);
    }
  };
}
