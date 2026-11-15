import * as monthlyPlanService from '../services/monthlyPlan.service.js';
import { buildTemplate } from '../services/planWorkbook.js';
import { sendSuccess } from '../utils/helpers.js';

export async function preview(req, res) {
  const { rows, meta } = await monthlyPlanService.preview(req.file, req.body);
  sendSuccess(res, rows, { meta });
}

export async function commit(req, res) {
  sendSuccess(res, await monthlyPlanService.commit(req.user, req.file, req.body), { status: 201 });
}

export async function list(req, res) {
  const { rows, meta } = await monthlyPlanService.list(req.query);
  sendSuccess(res, rows, { meta });
}

/** Templat .xlsx kosong dengan judul kolom yang benar. */
export async function template(req, res) {
  res.attachment('templat-rencana-bulanan.xlsx');
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(await buildTemplate());
}
