const express = require("express");
const auth = require("../../../middleware/auth.middleware");
const {
    createBooking, listBookings, updateBookingStatus, updateVisitStatus,
    createRazorpayOrderForBooking,
    razorpayWebhook, updateCodPaymentStatus
} = require("./booking.controller");
const router = express.Router();

router.post("/", createBooking);
router.post("/webhook/razorpay", razorpayWebhook);
router.post("/payment/order", createRazorpayOrderForBooking);
router.get("/admin/list", auth, listBookings);
router.post("/admin/manual", auth, require("./booking.controller").createAdminBooking);
router.put("/admin/:id/edit", auth, require("./booking.controller").updateAdminBooking);
router.patch("/admin/:id/status", auth, updateBookingStatus);
router.patch("/admin/:id/visit-status", auth, updateVisitStatus);
router.patch("/admin/:id/payment-status", auth, updateCodPaymentStatus);

module.exports = router;