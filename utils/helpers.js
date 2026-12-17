const fs = require("fs");
const path = require("path");

const uploadDir = path.join(__dirname, "../uploads");

const slugify = (text) =>
    String(text || "")
        .toLowerCase()
        .trim()
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

const uniqueSlug = async (Model, base, excludeId) => {
    const root = slugify(base) || "item";
    let candidate = root;
    let i = 1;
    while (await Model.exists({ slug: candidate, ...(excludeId ? { _id: { $ne: excludeId } } : {}) })) {
        i += 1;
        candidate = `${root}-${i}`;
    }
    return candidate;
};

const parseJson = (value) => {
    if (typeof value !== "string") return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
};

const toArray = (value) => {
    if (value === undefined || value === null) return undefined;
    const v = parseJson(value);
    if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x.trim() : x)).filter((x) => x !== "");
    if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
    return [v];
};

const toBool = (value) => value === true || value === "true" || value === "1" || value === 1;

const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const fileUrl = (file) => `/uploads/${file.filename}`;

const deleteUploads = (items = []) => {
    [].concat(items).forEach((item) => {
        const name = typeof item === "string" ? item : item && item.filename ? `/uploads/${item.filename}` : "";
        if (!name.startsWith("/uploads/")) return;
        fs.unlink(path.join(uploadDir, path.basename(name)), () => { });
    });
};

module.exports = { slugify, uniqueSlug, parseJson, toArray, toBool, escapeRegex, fileUrl, deleteUploads };