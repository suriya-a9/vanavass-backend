const express = require("express");
const auth = require("../../../middleware/auth.middleware");
const {
    createBooking, listBookings, updateBookingStatus, updateVisitStatus,
    createRazorpayOrder, verifyRazorpayPayment, markRazorpayPaymentFailed,
    razorpayWebhook, updateCodPaymentStatus
} = require("./booking.controller");
const router = express.Router();

router.post("/", createBooking);
router.post("/webhook/razorpay", razorpayWebhook);
router.post("/:id/payment/order", createRazorpayOrder);
router.post("/:id/payment/verify", verifyRazorpayPayment);
router.post("/:id/payment/failed", markRazorpayPaymentFailed);
router.get("/admin/list", auth, listBookings);
router.patch("/admin/:id/status", auth, updateBookingStatus);
router.patch("/admin/:id/visit-status", auth, updateVisitStatus);
router.patch("/admin/:id/payment-status", auth, updateCodPaymentStatus);

module.exports = router;