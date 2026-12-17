const express = require("express");

const router = express.Router();

const { checkAvailability } = require("./availability.controller");

router.get("/", checkAvailability);

module.exports = router;