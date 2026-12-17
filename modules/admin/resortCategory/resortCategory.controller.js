const mongoose = require("mongoose");
const ResortCategory = require("./resortCategory.model");
const Room = require("../room/room.model");
const { uniqueSlug, toBool, fileUrl, deleteUploads } = require("../../../utils/helpers");

const findByIdOrSlug = (idOrSlug, filter = {}) =>
    ResortCategory.findOne({
        ...filter,
        ...(mongoose.isValidObjectId(idOrSlug) ? { _id: idOrSlug } : { slug: String(idOrSlug).toLowerCase() })
    });

exports.createCategory = async (req, res, next) => {
    const { name, description, sortOrder, isActive } = req.body;
    try {
        if (!name || !name.trim()) {
            deleteUploads(req.file);
            return res.status(400).json({ success: false, message: "Category name is required" });
        }

        const slug = await uniqueSlug(ResortCategory, name);
        const existing = await ResortCategory.findOne({ name: new RegExp(`^${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") });
        if (existing) {
            deleteUploads(req.file);
            return res.status(409).json({ success: false, message: "Category already exists" });
        }

        const category = await ResortCategory.create({
            name,
            slug,
            description,
            sortOrder,
            isActive: isActive === undefined ? true : toBool(isActive),
            image: req.file ? fileUrl(req.file) : ""
        });

        res.status(201).json({
            success: true,
            message: "Category created successfully",
            data: category
        });
    } catch (err) {
        deleteUploads(req.file);
        next(err);
    }
};

exports.getCategories = async (req, res, next) => {
    try {
        const categories = await ResortCategory.find({ isActive: true }).sort({ sortOrder: 1, name: 1 });
        res.status(200).json({ success: true, data: categories });
    } catch (err) {
        next(err);
    }
};

exports.getAllCategories = async (req, res, next) => {
    try {
        const categories = await ResortCategory.find().sort({ sortOrder: 1, name: 1 });
        const data = await Promise.all(
            categories.map(async (category) => ({
                ...category.toObject(),
                roomCount: await Room.countDocuments({ category: category._id })
            }))
        );
        res.status(200).json({ success: true, data });
    } catch (err) {
        next(err);
    }
};

exports.getCategory = async (req, res, next) => {
    try {
        const category = await findByIdOrSlug(req.params.idOrSlug, { isActive: true });
        if (!category) {
            return res.status(404).json({ success: false, message: "Category not found" });
        }
        res.status(200).json({ success: true, data: category });
    } catch (err) {
        next(err);
    }
};

exports.updateCategory = async (req, res, next) => {
    try {
        const category = await ResortCategory.findById(req.params.id);
        if (!category) {
            deleteUploads(req.file);
            return res.status(404).json({ success: false, message: "Category not found" });
        }

        const { name, description, sortOrder, isActive } = req.body;
        const oldImage = category.image;

        if (name !== undefined) {
            if (!name.trim()) {
                deleteUploads(req.file);
                return res.status(400).json({ success: false, message: "Category name is required" });
            }
            const clash = await ResortCategory.findOne({
                _id: { $ne: category._id },
                name: new RegExp(`^${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")
            });
            if (clash) {
                deleteUploads(req.file);
                return res.status(409).json({ success: false, message: "Category already exists" });
            }
            if (name.trim() !== category.name) {
                category.slug = await uniqueSlug(ResortCategory, name, category._id);
            }
            category.name = name;
        }
        if (description !== undefined) category.description = description;
        if (sortOrder !== undefined) category.sortOrder = sortOrder;
        if (isActive !== undefined) category.isActive = toBool(isActive);
        if (req.file) category.image = fileUrl(req.file);

        await category.save();
        if (req.file && oldImage) deleteUploads(oldImage);

        res.status(200).json({
            success: true,
            message: "Category updated successfully",
            data: category
        });
    } catch (err) {
        deleteUploads(req.file);
        next(err);
    }
};

exports.deleteCategory = async (req, res, next) => {
    try {
        const category = await ResortCategory.findById(req.params.id);
        if (!category) {
            return res.status(404).json({ success: false, message: "Category not found" });
        }

        const roomCount = await Room.countDocuments({ category: category._id });
        if (roomCount > 0) {
            return res.status(409).json({
                success: false,
                message: `Cannot delete: ${roomCount} room(s) still use this category. Move or delete them first.`
            });
        }

        await category.deleteOne();
        deleteUploads(category.image);

        res.status(200).json({ success: true, message: "Category deleted successfully" });
    } catch (err) {
        next(err);
    }
};