const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/accounts_ledger.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.get('/all', authorize('owner', 'finance_manager'), ctrl.listAllAccounts);
router.get('/my', ctrl.getMyAccounts);

module.exports = router;
