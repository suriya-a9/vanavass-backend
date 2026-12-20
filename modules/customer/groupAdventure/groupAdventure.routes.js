const express = require("express");
const auth = require("../../../middleware/auth.middleware");
const controller = require("./groupAdventure.controller");
const router = express.Router();

router.get("/package", controller.getPublicPackage);
router.get("/availability", controller.checkAvailability);
router.post("/payment/order", controller.createPaymentOrder);
router.post("/confirm", controller.confirmBooking);
router.get("/admin/settings", auth, controller.getAdminSettings);
router.put("/admin/settings", auth, controller.updateAdminSettings);
router.get("/admin/bookings", auth, controller.listAdminBookings);
router.post("/admin/bookings", auth, controller.createAdminBooking);
router.put("/admin/bookings/:id", auth, controller.updateAdminBooking);
router.patch("/admin/bookings/:id/status", auth, controller.updateAdminBookingStatus);

module.exports = router;
