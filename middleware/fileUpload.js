const multer = require("multer");
const path = require("path");
const fs = require("fs");
const uploadDir = path.join(__dirname, "../uploads");
fs.mkdirSync(uploadDir, { recursive: true });
const allowedMime = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const allowedExt = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) =>
        cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
});
module.exports = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024, files: 40 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (!allowedExt.has(ext) || !allowedMime.has(file.mimetype))
            return cb(Object.assign(new Error("Only JPG, PNG, WebP or GIF images are allowed"), { status: 400 }));
        cb(null, true);
    },
});
module.exports.productMedia = multer({
    storage,
    limits: { fileSize: 50 * 1024 * 1024, files: 40 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const valid =
            file.fieldname === "videos"
                ? (ext === ".mp4" && file.mimetype === "video/mp4") ||
                (ext === ".webm" && file.mimetype === "video/webm")
                : allowedExt.has(ext) && allowedMime.has(file.mimetype);
        cb(valid ? null : Object.assign(new Error("Invalid product media type"), { status: 400 }), valid);
    },
});