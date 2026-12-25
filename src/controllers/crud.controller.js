import { sendSuccess } from '../utils/helpers.js';

// Controller generik untuk service hasil crud.factory: membaca request,
// memanggil service, dan mengirim amplop { data, meta }.
export default function crudController(service) {
  return {
    async list(req, res) {
      const { rows, meta } = await service.list(req.query);
      sendSuccess(res, rows, { meta });
    },
    async get(req, res) {
      sendSuccess(res, await service.getById(req.params.id));
    },
    async create(req, res) {
      sendSuccess(res, await service.create(req.body, req.user), { status: 201 });
    },
    async update(req, res) {
      sendSuccess(res, await service.update(req.params.id, req.body, req.user));
    },
  };
}
