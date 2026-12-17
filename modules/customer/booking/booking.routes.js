const express = require("express");
const auth = require("../../../middleware/auth.middleware");
const { createBooking, listBookings, updateBookingStatus, updateVisitStatus } = require("./booking.controller");
const router = express.Router();

router.post("/", createBooking);
router.get("/admin/list", auth, listBookings);
router.patch("/admin/:id/status", auth, updateBookingStatus);
router.patch("/admin/:id/visit-status", auth, updateVisitStatus);

module.exports = router;