const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/accounts.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.post('/', authorize('owner', 'finance_manager'), ctrl.createPaymentAccount);
router.get('/', authorize('owner', 'finance_manager', 'agent'), ctrl.listPaymentAccounts);
router.patch('/:id', authorize('owner', 'finance_manager'), ctrl.updatePaymentAccount);

module.exports = router;
