import { describe, it, expect } from 'vitest';
import { durationMinutes, toRanges, shiftsOverlap } from '../src/services/shiftTime.js';

const shift = (startTime, endTime) => ({ startTime, endTime });

describe('durationMinutes', () => {
  it('shift biasa', () => expect(durationMinutes('06:00', '14:00')).toBe(480));
  it('shift lintas tengah malam', () => expect(durationMinutes('22:00', '06:00')).toBe(480));
});

describe('toRanges', () => {
  it('shift biasa tetap satu rentang', () => {
    expect(toRanges(shift('06:00', '14:00'))).toEqual([{ start: 360, end: 840 }]);
  });
  it('22:00–06:00 dipecah menjadi 1320–1440 dan 0–360', () => {
    expect(toRanges(shift('22:00', '06:00'))).toEqual([{ start: 1320, end: 1440 }, { start: 0, end: 360 }]);
  });
  it('berakhir tepat tengah malam', () => {
    expect(toRanges(shift('16:00', '00:00'))).toEqual([{ start: 960, end: 1440 }, { start: 0, end: 0 }]);
  });
});

describe('shiftsOverlap', () => {
  const malam = shift('22:00', '06:00');

  it('21:00–23:00 bentrok dengan 22:00–06:00 (kasus uji wajib P5)', () => {
    expect(shiftsOverlap(shift('21:00', '23:00'), malam)).toBe(true);
  });
  it('05:00–07:00 bentrok dengan 22:00–06:00 di bagian pagi', () => {
    expect(shiftsOverlap(shift('05:00', '07:00'), malam)).toBe(true);
  });
  it('dua shift lintas tengah malam selalu bentrok', () => {
    expect(shiftsOverlap(shift('23:00', '01:00'), malam)).toBe(true);
  });
  it('bersambung tidak dianggap bentrok (06:00–14:00 setelah 22:00–06:00)', () => {
    expect(shiftsOverlap(shift('06:00', '14:00'), malam)).toBe(false);
  });
  it('celah 14:00–22:00 di data awal boleh dipakai', () => {
    expect(shiftsOverlap(shift('14:00', '22:00'), malam)).toBe(false);
    expect(shiftsOverlap(shift('14:00', '22:00'), shift('06:00', '14:00'))).toBe(false);
  });
  it('simetris', () => {
    expect(shiftsOverlap(malam, shift('21:00', '23:00'))).toBe(true);
  });
});
