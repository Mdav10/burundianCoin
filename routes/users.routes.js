const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/users.controller');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.post('/', authorize('owner', 'finance_manager'), ctrl.createUser);
router.get('/', authorize('owner', 'finance_manager'), ctrl.listUsers);
router.get('/:id', authorize('owner', 'finance_manager'), ctrl.getUser);
router.patch('/:id/status', authorize('owner', 'finance_manager'), ctrl.updateUserStatus);

module.exports = router;
