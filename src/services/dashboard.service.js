import * as dashboardRepo from '../repositories/dashboard.repository.js';
import * as reportService from './report.service.js';
import { round4 } from './oee.calc.js';
import { wibDate } from './machineState.js';

// Ringkasan beranda (P12) untuk Supervisor dan Admin. Berbeda dari laporan P10:
//   production  HARI INI termasuk shift yang masih berjalan
//   oee         tujuh hari terakhir, hanya shift terkunci (sumbernya sama
//               dengan halaman Analitik, jadi angkanya pasti sama)
// Keadaan mesin tidak ada di sini: beranda mengambilnya dari /andon/overview
// atau socket `overview:subscribe` agar bergerak seketika.

const DAY_MS = 86_400_000;
const TREND_DAYS = 7;

export async function summary({ now = Date.now() } = {}) {
  const date = wibDate(now);
  const from = wibDate(now - (TREND_DAYS - 1) * DAY_MS);
  const [production, statusCounts, waitingApproval, oee] = await Promise.all([
    dashboardRepo.production(date, new Date(now)),
    dashboardRepo.workOrderCounts(date),
    dashboardRepo.waitingApproval(),
    reportService.oee({ from, to: date }),
  ]);
  const { actual, plan, ng } = production;
  return {
    date,
    production: {
      ...production,
      achievement: plan > 0 ? round4(actual / plan) : null,
      okRatio: actual > 0 ? round4((actual - ng) / actual) : null,
    },
    workOrders: { today: statusCounts, waitingApproval },
    oee: { from, to: date, summary: oee.summary, series: oee.series },
  };
}
