const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/float.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.post('/requests', authorize('agent'), ctrl.createFloatRequest);
router.get('/requests/my', authorize('agent'), ctrl.myFloatRequests);
router.get('/requests', authorize('owner', 'finance_manager'), ctrl.listFloatRequests);
router.post('/requests/:id/approve', authorize('owner', 'finance_manager'), ctrl.approveFloatRequest);
router.post('/requests/:id/reject', authorize('owner', 'finance_manager'), ctrl.rejectFloatRequest);

module.exports = router;
