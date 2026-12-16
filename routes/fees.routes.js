const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/fees.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.post('/', authorize('owner', 'finance_manager'), ctrl.createFee);
router.get('/current', ctrl.getCurrentFees);
router.get('/history', authorize('owner', 'finance_manager'), ctrl.getFeeHistory);
router.post('/float-purchase', authorize('owner', 'finance_manager'), ctrl.updateFloatPurchaseFee);

module.exports = router;
