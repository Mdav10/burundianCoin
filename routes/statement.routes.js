const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/statement.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.get('/customer/:customer_id', authorize('owner', 'finance_manager', 'agent'), ctrl.customerTransactions);
router.get('/agent/me', authorize('agent'), ctrl.agentTransactions);
router.get('/all', authorize('owner', 'finance_manager'), ctrl.allTransactions);
router.get('/ledger/:ref', authorize('owner', 'finance_manager', 'agent'), ctrl.ledgerByRef);

module.exports = router;
