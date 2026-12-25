import * as shiftSessionService from '../services/shiftSession.service.js';
import { sendSuccess } from '../utils/helpers.js';

export async function start(req, res) {
  sendSuccess(res, await shiftSessionService.start(req.user, req.body), { status: 201 });
}

export async function finish(req, res) {
  sendSuccess(res, await shiftSessionService.finish(req.user, req.params.id));
}

export async function forceFinish(req, res) {
  sendSuccess(res, await shiftSessionService.forceFinish(req.user, req.params.id, req.body));
}

export async function get(req, res) {
  sendSuccess(res, await shiftSessionService.getById(req.user, req.params.id));
}

export async function list(req, res) {
  const { rows, meta } = await shiftSessionService.list(req.user, req.query);
  sendSuccess(res, rows, { meta });
}

export async function reportDefect(req, res) {
  sendSuccess(res, await shiftSessionService.reportDefect(req.user, req.params.id, req.body), { status: 201 });
}
