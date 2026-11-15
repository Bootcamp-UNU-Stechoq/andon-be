import * as workOrderService from '../services/workOrder.service.js';
import { sendSuccess } from '../utils/helpers.js';

export async function list(req, res) {
  const { rows, meta } = await workOrderService.list(req.user, req.permissions, req.query);
  sendSuccess(res, rows, { meta });
}

export async function get(req, res) {
  sendSuccess(res, await workOrderService.getById(req.user, req.permissions, req.params.id));
}

export async function create(req, res) {
  sendSuccess(res, await workOrderService.create(req.user, req.body), { status: 201 });
}

export async function generate(req, res) {
  const { rows, meta } = await workOrderService.generate(req.user, req.body);
  sendSuccess(res, rows, { status: 201, meta });
}

/** Satu handler untuk submit, approve, reject, dan cancel. */
export const transition = (action) => async (req, res) => {
  sendSuccess(res, await workOrderService.transition(req.user, req.permissions, req.params.id, action, req.body));
};
