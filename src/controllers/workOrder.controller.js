import * as workOrderService from '../services/workOrder.service.js';
import { sendSuccess } from '../utils/helpers.js';

export async function list(req, res) {
  const { rows, meta } = await workOrderService.list(req.user, req.permissions, req.query);
  sendSuccess(res, rows, { meta });
}

export async function get(req, res) {
  sendSuccess(res, await workOrderService.getById(req.user, req.permissions, req.params.id));
}
