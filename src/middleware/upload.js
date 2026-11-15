import multer from 'multer';
import { AppError } from '../utils/helpers.js';

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

// Berkas disimpan di memori (bukan disk) karena hanya dibaca lalu dibuang.
// Batas 2 MB cukup untuk ribuan baris rencana.
const parser = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

/**
 * Satu berkas multipart di field `name` → req.file; field teks lain → req.body.
 * Error multer diubah menjadi bentuk error kontrak FE.
 */
export default function uploadSingle(name) {
  const handler = parser.single(name);
  return (req, res, next) => handler(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(new AppError(400, 'INVALID_FILE', `Ukuran berkas maksimal ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`));
    }
    if (err instanceof multer.MulterError) {
      return next(new AppError(400, 'VALIDATION_ERROR', 'Data tidak valid', [
        { path: [name], message: `Kirim satu berkas di field ${name}`, code: 'custom' },
      ]));
    }
    return next(err);
  });
}
