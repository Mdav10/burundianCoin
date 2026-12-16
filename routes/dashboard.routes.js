const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/dashboard.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.get('/owner', authorize('owner','finance_manager'), ctrl.ownerDashboard);
router.get('/agent', authorize('agent'), ctrl.agentDashboard);
router.get('/customer', authorize('customer'), ctrl.customerDashboard);

module.exports = router;
