const express = require("express");

const router = express.Router();

const auth = require("../../../middleware/auth.middleware");
const upload = require("../../../middleware/fileUpload");
const {
    createCategory,
    getCategories,
    getAllCategories,
    getCategory,
    updateCategory,
    deleteCategory
} = require("./resortCategory.controller");

router.get("/", getCategories);

router.get("/admin/list", auth, getAllCategories);
router.post("/", auth, upload.single("image"), createCategory);
router.put("/:id", auth, upload.single("image"), updateCategory);
router.delete("/:id", auth, deleteCategory);

router.get("/:idOrSlug", getCategory);

module.exports = router;