import { UniqueConstraintError, ValidationError, ForeignKeyConstraintError, DatabaseError } from 'sequelize';
import { AppError } from '../utils/helpers.js';
import logger from '../logger.js';

const send = (res, status, code, message, details = null) =>
  res.status(status).json({ error: { code, message, details } });

// Route yang tidak ada → 404
export const notFound = (req, res, next) => {
  next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.originalUrl} tidak ditemukan`));
};

// Harus punya 4 parameter agar Express mengenalinya sebagai error handler
// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
  if (err instanceof AppError) {
    return send(res, err.statusCode, err.code, err.message, err.details);
  }
  // Cadangan bila pemeriksaan unik di service terlewat (misalnya dua request bersamaan)
  if (err instanceof UniqueConstraintError) {
    return send(res, 409, 'DUPLICATE', 'Data sudah ada',
      err.errors.map((e) => ({ path: [e.path], message: `${e.path} sudah dipakai` })));
  }
  if (err instanceof ValidationError) {
    return send(res, 400, 'VALIDATION_ERROR', 'Data tidak valid',
      err.errors.map((e) => ({ path: [e.path], message: e.message })));
  }
  if (err instanceof ForeignKeyConstraintError) {
    return send(res, 409, 'FOREIGN_KEY', 'Data terkait tidak ditemukan atau masih dipakai');
  }
  // 22P02: format tidak valid, misalnya ID bukan angka
  if (err instanceof DatabaseError && err.parent?.code === '22P02') {
    return send(res, 400, 'INVALID_INPUT', 'Format data tidak valid, misalnya ID bukan angka');
  }
  if (err.type === 'entity.parse.failed') {
    return send(res, 400, 'INVALID_JSON', 'Body JSON tidak valid');
  }
  if (err.type === 'entity.too.large') {
    return send(res, 413, 'PAYLOAD_TOO_LARGE', 'Ukuran data yang dikirim terlalu besar');
  }
  // Error 4xx lain dari Express (misalnya %-encoding rusak di alamat) adalah
  // kesalahan request, bukan server
  if (err.status >= 400 && err.status < 500) {
    return send(res, err.status, 'BAD_REQUEST', 'Request tidak valid');
  }

  // Error tak terduga: catat lengkap di server. req.log dari pino-http membawa
  // reqId, sehingga semua log request ini bisa dikumpulkan
  (req.log ?? logger).error({ err }, 'error tak terduga');
  return send(res, 500, 'INTERNAL_ERROR', 'Terjadi kesalahan pada server',
    process.env.NODE_ENV === 'development' ? err.message : null);
};
