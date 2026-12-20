const express = require("express");
const auth = require("../../../middleware/auth.middleware");
const { createContact, listContacts, updateContactStatus, deleteContact } = require("./contact.controller");

const router = express.Router();
router.post("/", createContact);
router.get("/admin/list", auth, listContacts);
router.patch("/admin/:id/status", auth, updateContactStatus);
router.delete("/admin/:id", auth, deleteContact);

module.exports = router;
