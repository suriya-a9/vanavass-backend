const express = require("express");
const auth = require("../../../middleware/auth.middleware");
const { getDashboardOverview } = require("./dashboard.controller");
const router = express.Router();
router.get("/overview", auth, getDashboardOverview);
module.exports = router;
