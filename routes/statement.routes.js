const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/statement.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);

// Owner/FM/Agent can view any customer; Customer can view own
router.get('/customer/:customer_id', (req, res, next) => {
  if (req.user.role === 'customer' && req.user.id !== req.params.customer_id) {
    return res.status(403).json({ error: 'Forbidden: you can only view your own transactions' });
  }
  if (!['owner', 'finance_manager', 'agent', 'customer'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}, ctrl.customerTransactions);

router.get('/agent/me', authorize('agent'), ctrl.agentTransactions);
router.get('/all', authorize('owner', 'finance_manager'), ctrl.allTransactions);
router.get('/ledger/:ref', authorize('owner', 'finance_manager', 'agent'), ctrl.ledgerByRef);

module.exports = router;
