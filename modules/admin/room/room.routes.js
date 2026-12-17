const express = require("express");

const router = express.Router();

const auth = require("../../../middleware/auth.middleware");
const upload = require("../../../middleware/fileUpload");
const {
    createRoom,
    getRooms,
    getAllRooms,
    getRoom,
    getRoomAdmin,
    updateRoom,
    deleteRoom
} = require("./room.controller");

router.get("/", getRooms);

router.get("/admin/list", auth, getAllRooms);
router.get("/admin/:idOrSlug", auth, getRoomAdmin);
router.post("/", auth, upload.array("images", 10), createRoom);
router.put("/:id", auth, upload.array("images", 10), updateRoom);
router.delete("/:id", auth, deleteRoom);

router.get("/:idOrSlug", getRoom);

module.exports = router;