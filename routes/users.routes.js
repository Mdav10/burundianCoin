const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/users.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);

// Owner / Finance Manager
router.post('/', authorize('owner', 'finance_manager'), ctrl.createUser);
router.get('/', (req, res, next) => {
  // Agent can list customers only (for New Transaction dropdown)
  if (req.user.role === 'agent' && req.query.role === 'customer') {
    return ctrl.listUsers(req, res);
  }
  if (['owner', 'finance_manager'].includes(req.user.role)) {
    return ctrl.listUsers(req, res);
  }
  return res.status(403).json({ error: 'Forbidden' });
});
router.get('/:id', authorize('owner', 'finance_manager'), ctrl.getUser);
router.patch('/:id', authorize('owner', 'finance_manager'), ctrl.updateUser);
router.delete('/:id', authorize('owner', 'finance_manager'), ctrl.deleteUser);
router.patch('/:id/status', authorize('owner', 'finance_manager'), ctrl.updateUserStatus);

module.exports = router;
