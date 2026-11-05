// Fungsi murni untuk jam shift (tanpa basis data), supaya mudah diuji dengan Vitest.
//
// Jam diubah menjadi menit sejak tengah malam. Shift yang melewati tengah
// malam (22:00–06:00) dipecah menjadi dua rentang: [1320, 1440) dan [0, 360).
// Dua shift bertumpang tindih bila ADA pasangan rentang yang saling memotong:
//   a.start < b.end && b.start < a.end

export const MINUTES_PER_DAY = 1440;
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function toMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Durasi shift dalam menit; 22:00–06:00 = 480. */
export function durationMinutes(startTime, endTime) {
  const diff = toMinutes(endTime) - toMinutes(startTime);
  return diff < 0 ? diff + MINUTES_PER_DAY : diff;
}

/** Rentang menit sebuah shift; dua rentang bila melewati tengah malam. */
export function toRanges({ startTime, endTime }) {
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  if (start < end) return [{ start, end }];
  return [{ start, end: MINUTES_PER_DAY }, { start: 0, end }];
}

const rangesOverlap = (a, b) => a.start < b.end && b.start < a.end;

export function shiftsOverlap(a, b) {
  const rangesA = toRanges(a);
  const rangesB = toRanges(b);
  return rangesA.some((ra) => rangesB.some((rb) => rangesOverlap(ra, rb)));
}
