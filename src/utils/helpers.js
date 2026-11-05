// Error yang sengaja dilempar; status, kode, dan details-nya dibaca error handler.
export class AppError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

// Amplop respons sukses sesuai kontrak FE: { data } atau { data, meta }
export const sendSuccess = (res, data, { status = 200, meta } = {}) =>
  res.status(status).json(meta ? { data, meta } : { data });

// Express 5 sudah meneruskan error dari fungsi async ke error handler.
// Pembungkus ini tetap dipakai agar seragam dengan contoh di modul P5.
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// ?page=2&limit=10 → { page, limit, offset }, dengan batas aman (limit maksimal 100)
export const parsePagination = ({ page, limit } = {}) => {
  const p = Math.max(Number.parseInt(page, 10) || 1, 1);
  const l = Math.min(Math.max(Number.parseInt(limit, 10) || 20, 1), 100);
  return { page: p, limit: l, offset: (p - 1) * l };
};

// Isu Zod → details pada VALIDATION_ERROR (FE membaca path[0] sebagai nama field)
export const zodDetails = (error) =>
  error.issues.map((issue) => ({ path: issue.path, message: issue.message, code: issue.code }));

// Validasi dengan schema Zod; gagal → 400 VALIDATION_ERROR
export const parseWith = (schema, value) => {
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Data tidak valid', zodDetails(result.error));
  }
  return result.data;
};
