const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/txn.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.post('/deposit', authorize('agent'), ctrl.deposit);
router.post('/withdraw', authorize('agent'), ctrl.withdraw);
router.post('/transfer/agent', authorize('agent'), ctrl.transferAgent);
router.post('/transfer/customer', authorize('customer'), ctrl.transferCustomer);
router.post('/payment', authorize('agent'), ctrl.payment);

module.exports = router;
