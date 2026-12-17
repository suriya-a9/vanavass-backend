const express = require("express");
const auth = require("./customerAuth.middleware");
const controller = require("./customerAuth.controller");
const router = express.Router();

router.post("/login", controller.loginWithPhone);
router.post("/request-otp", controller.requestOtp);
router.post("/verify-otp", controller.verifyOtp);
router.get("/me", auth, controller.getMe);
router.put("/me", auth, controller.updateMe);
router.get("/bookings", auth, controller.getMyBookings);

module.exports = router;