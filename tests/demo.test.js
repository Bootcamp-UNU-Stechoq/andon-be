import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../src/models/index.js';
import { generateReportData, removeReportData } from '../scripts/lib/dataLaporan.js';
import { currentShift } from '../scripts/lib/demo.js';

// Data demo (npm run demo:siap). prepareDemo sendiri tidak dijalankan di sini
// karena membatalkan WO lampau yang dipakai berkas tes lain.

const sql = (query, replacements) => sequelize.query(query, { replacements, type: QueryTypes.SELECT });
const wib = (text) => Date.parse(`${text}+07:00`);

describe('currentShift', () => {
  const pagi = { name: 'Pagi', startTime: '06:00', endTime: '14:00' };
  const malam = { name: 'Malam', startTime: '22:00', endTime: '06:00' };

  it('shift malam setelah tengah malam milik tanggal kemarin', () => {
    expect(currentShift([pagi, malam], wib('2027-09-02T10:00'))).toEqual({ shift: pagi, productionDate: '2027-09-02' });
    expect(currentShift([pagi, malam], wib('2027-09-02T02:00'))).toEqual({ shift: malam, productionDate: '2027-09-01' });
    expect(currentShift([pagi, malam], wib('2027-09-02T14:00'))).toBeNull();
  });
});

describe('generateReportData dengan now dan running', () => {
  const NOW = wib('2027-09-02T11:30');
  beforeAll(() => generateReportData({
    from: '2027-09-01', days: 3, machines: ['MC-02', 'MC-03'], shifts: ['Pagi', 'Malam'], prefix: 'TDEMO', now: NOW, running: ['MC-03'],
  }), 60_000);
  // Sesi terbuka tidak boleh tertinggal: berkas tes lain memulai shift di mesin yang sama
  afterAll(() => removeReportData('TDEMO'));

  it('tidak ada kejadian di masa depan; hanya mesin running yang punya sesi terbuka', async () => {
    const rows = await sql(`
      SELECT m.code, wo.number, wo.status, ss.finished_at, ss.state, ss.started_at, ss.output,
             (SELECT COUNT(*) FROM production_cycles c WHERE c.shift_session_id = ss.id) AS cycles,
             (SELECT MAX(occurred_at) FROM production_cycles c WHERE c.shift_session_id = ss.id) AS last_shot,
             (SELECT COUNT(*) FROM machine_state_logs l WHERE l.shift_session_id = ss.id AND l.ended_at IS NULL) AS open_logs,
             (SELECT COUNT(*) FROM downtime_logs d WHERE d.shift_session_id = ss.id AND d.ended_at IS NULL) AS open_downtime,
             (SELECT COUNT(*) FROM oee_shift o WHERE o.shift_session_id = ss.id) AS locked
      FROM shift_sessions ss JOIN work_orders wo ON wo.id = ss.work_order_id JOIN machines m ON m.id = ss.machine_id
      WHERE wo.number LIKE 'TDEMO-%'`);
    // 1 Sep Pagi + Malam di dua mesin, ditambah shift Pagi 2 Sep yang berjalan di MC-03
    expect(rows).toHaveLength(5);
    const open = rows.filter((row) => row.finished_at === null);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ code: 'MC-03', status: 'IN_PROGRESS', state: 'RUNNING', open_logs: '1', open_downtime: '0', locked: '0' });
    for (const row of rows) {
      expect(+row.last_shot).toBeLessThanOrEqual(NOW);
      expect(Number(row.cycles)).toBe(row.output);
    }
    expect(rows.filter((row) => row.finished_at).every((row) => row.locked === '1' && row.status === 'FINISHED')).toBe(true);
  });

  it('WO punya riwayat status lengkap', async () => {
    const rows = await sql(`
      SELECT wo.status, string_agg(h.action, ',' ORDER BY h.id) AS actions FROM work_orders wo
      JOIN work_order_histories h ON h.work_order_id = wo.id WHERE wo.number LIKE 'TDEMO-%' GROUP BY wo.id`);
    for (const { status, actions } of rows) {
      expect(actions).toBe(status === 'FINISHED' ? 'CREATE,SUBMIT,APPROVE,START,FINISH' : 'CREATE,SUBMIT,APPROVE,START');
    }
  });
});
