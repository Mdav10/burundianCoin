const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/reward.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.get('/settings', authorize('owner','finance_manager'), ctrl.getSettings);
router.post('/settings', authorize('owner','finance_manager'), ctrl.updateSettings);
router.post('/scan', authorize('owner','finance_manager'), ctrl.scanEligible);
router.get('/requests', authorize('owner','finance_manager'), ctrl.listRewardRequests);
router.post('/requests/:id/approve', authorize('owner','finance_manager'), ctrl.approveReward);
router.post('/requests/:id/deny', authorize('owner','finance_manager'), ctrl.denyReward);
router.get('/my-progress', authorize('customer'), ctrl.customerProgress);

module.exports = router;
