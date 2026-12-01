const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/rbacMiddleware');
const { requireStepUpAuth } = require('../middlewares/stepUpAuthGuard');
const adminController = require('../controllers/adminController');

router.use(authMiddleware);
router.use(authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'));

// GET /api/admin/users
router.get('/users', adminController.getOrgUsers);

// POST /api/admin/users
router.post('/users', adminController.createDriver);

// POST /api/admin/assign
router.post('/assign', adminController.assignVehicleToDriver);

// PUT /api/admin/users/:id/role
router.put('/users/:id/role', requireStepUpAuth('admin.user.role'), adminController.updateUserRole);

// PUT /api/admin/users/:id/permissions
router.put('/users/:id/permissions', requireStepUpAuth('admin.user.permissions'), adminController.updateUserPermissions);

// PUT /api/admin/users/:id/password
router.put('/users/:id/password', requireStepUpAuth('admin.user.password'), adminController.resetUserPassword);

// PATCH /api/admin/users/:id/status
router.patch('/users/:id/status', requireStepUpAuth('admin.user.status'), adminController.updateUserStatus);

// DELETE /api/admin/assign/:arac_id
router.delete('/assign/:arac_id', adminController.unassignVehicle);

// GET /api/admin/organization
router.get('/organization', adminController.getOrganization);

// PUT /api/admin/organization (yalnız SYSTEM_ADMIN — OPUS-14)
router.put('/organization', authorizeRoles('SYSTEM_ADMIN'), requireStepUpAuth('admin.organization.update'), adminController.updateOrganization);

module.exports = router;
