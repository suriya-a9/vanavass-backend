const mongoose = require("mongoose");
const Room = require("./room.model");
const ResortCategory = require("../resortCategory/resortCategory.model");
const { uniqueSlug, parseJson, toArray, escapeRegex, fileUrl, deleteUploads } = require("../../../utils/helpers");

const MAX_IMAGES = 10;
const SCALAR_FIELDS = [
    "category", "title", "stayType", "shortDescription", "description", "floor", "view",
    "roomSize", "bedrooms", "maxGuests", "baseOccupancy", "extraGuestCharge",
    "checkInTime", "checkOutTime", "totalRooms", "sortOrder", "isActive"
];
const OBJECT_FIELDS = ["extraBed", "bathroom", "price", "meals", "cancellationPolicy"];
const ARRAY_FIELDS = ["amenities", "rules"];

const buildPayload = (body) => {
    const payload = {};

    SCALAR_FIELDS.forEach((key) => {
        if (body[key] !== undefined) payload[key] = body[key];
    });

    OBJECT_FIELDS.forEach((key) => {
        if (body[key] === undefined) return;
        const value = parseJson(body[key]);
        if (value && typeof value === "object" && !Array.isArray(value)) payload[key] = value;
    });
    if (payload.meals && payload.meals.cuisines !== undefined) {
        payload.meals.cuisines = toArray(payload.meals.cuisines);
    }

    ARRAY_FIELDS.forEach((key) => {
        if (body[key] !== undefined) payload[key] = toArray(body[key]);
    });

    if (body.beds !== undefined) {
        const beds = parseJson(body.beds);
        payload.beds = (Array.isArray(beds) ? beds : [])
            .map((bed) => (typeof bed === "string" ? { type: bed, count: 1 } : bed))
            .filter((bed) => bed && bed.type);
    }

    return payload;
};

const fail = (res, status, message) => res.status(status).json({ success: false, message });

const priceError = (price) =>
    price && price.original != null && price.original !== "" && Number(price.original) < Number(price.perNight)
        ? "Original price cannot be lower than the price per night"
        : null;

exports.createRoom = async (req, res, next) => {
    const uploaded = req.files || [];
    try {
        const payload = buildPayload(req.body);

        if (!payload.category || !mongoose.isValidObjectId(payload.category)) {
            deleteUploads(uploaded);
            return fail(res, 400, "A valid category is required");
        }
        const category = await ResortCategory.findById(payload.category);
        if (!category) {
            deleteUploads(uploaded);
            return fail(res, 404, "Category not found");
        }
        if (!payload.title || !String(payload.title).trim()) {
            deleteUploads(uploaded);
            return fail(res, 400, "Room title is required");
        }
        const pErr = priceError(payload.price);
        if (pErr) {
            deleteUploads(uploaded);
            return fail(res, 400, pErr);
        }

        payload.slug = await uniqueSlug(Room, payload.title);
        payload.images = uploaded.map(fileUrl);

        const room = await Room.create(payload);

        res.status(201).json({
            success: true,
            message: "Room created successfully",
            data: await room.populate("category", "name slug")
        });
    } catch (err) {
        deleteUploads(uploaded);
        next(err);
    }
};

const listRooms = async (req, res, next, { adminView }) => {
    try {
        const { category, guests, minPrice, maxPrice, search, sort, status } = req.query;
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 50);

        const filter = {};

        if (adminView) {
            if (status === "active") filter.isActive = true;
            if (status === "inactive") filter.isActive = false;
        } else {
            const activeCategories = await ResortCategory.find({ isActive: true }).select("_id slug");
            filter.isActive = true;
            filter.category = { $in: activeCategories.map((c) => c._id) };
            if (category) {
                const match = activeCategories.find((c) => String(c._id) === category || c.slug === String(category).toLowerCase());
                filter.category = match ? match._id : { $in: [] };
            }
        }
        if (adminView && category) {
            if (mongoose.isValidObjectId(category)) filter.category = category;
            else {
                const bySlug = await ResortCategory.findOne({ slug: String(category).toLowerCase() }).select("_id");
                filter.category = bySlug ? bySlug._id : { $in: [] };
            }
        }

        if (guests) filter.maxGuests = { $gte: Number(guests) || 1 };
        if (minPrice || maxPrice) {
            filter["price.perNight"] = {};
            if (minPrice) filter["price.perNight"].$gte = Number(minPrice) || 0;
            if (maxPrice) filter["price.perNight"].$lte = Number(maxPrice) || 0;
        }
        if (search && String(search).trim()) {
            const rx = new RegExp(escapeRegex(String(search).trim()), "i");
            filter.$or = [{ title: rx }, { shortDescription: rx }];
        }

        const sorts = {
            price_asc: { "price.perNight": 1 },
            price_desc: { "price.perNight": -1 },
            newest: { createdAt: -1 }
        };

        const [rooms, total] = await Promise.all([
            Room.find(filter)
                .sort(sorts[sort] || { sortOrder: 1, createdAt: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .populate("category", "name slug"),
            Room.countDocuments(filter)
        ]);

        res.status(200).json({
            success: true,
            data: rooms,
            pagination: { page, limit, total, pages: Math.ceil(total / limit) }
        });
    } catch (err) {
        next(err);
    }
};

exports.getRooms = (req, res, next) => listRooms(req, res, next, { adminView: false });

exports.getAllRooms = (req, res, next) => listRooms(req, res, next, { adminView: true });

const findByIdOrSlug = (idOrSlug, filter = {}) =>
    Room.findOne({
        ...filter,
        ...(mongoose.isValidObjectId(idOrSlug) ? { _id: idOrSlug } : { slug: String(idOrSlug).toLowerCase() })
    }).populate("category", "name slug isActive");

exports.getRoom = async (req, res, next) => {
    try {
        const room = await findByIdOrSlug(req.params.idOrSlug, { isActive: true });
        if (!room || !room.category || !room.category.isActive) {
            return fail(res, 404, "Room not found");
        }
        res.status(200).json({ success: true, data: room });
    } catch (err) {
        next(err);
    }
};

exports.getRoomAdmin = async (req, res, next) => {
    try {
        const room = await findByIdOrSlug(req.params.idOrSlug);
        if (!room) return fail(res, 404, "Room not found");
        res.status(200).json({ success: true, data: room });
    } catch (err) {
        next(err);
    }
};

exports.updateRoom = async (req, res, next) => {
    const uploaded = req.files || [];
    try {
        const room = await Room.findById(req.params.id);
        if (!room) {
            deleteUploads(uploaded);
            return fail(res, 404, "Room not found");
        }

        const payload = buildPayload(req.body);

        if (payload.category !== undefined) {
            if (!mongoose.isValidObjectId(payload.category) || !(await ResortCategory.exists({ _id: payload.category }))) {
                deleteUploads(uploaded);
                return fail(res, 404, "Category not found");
            }
        }
        if (payload.title !== undefined && !String(payload.title).trim()) {
            deleteUploads(uploaded);
            return fail(res, 400, "Room title is required");
        }

        const current = room.toObject();
        OBJECT_FIELDS.forEach((key) => {
            if (payload[key]) {
                payload[key] = { ...current[key], ...payload[key] };
            }
        });
        const pErr = priceError(payload.price || current.price);
        if (pErr) {
            deleteUploads(uploaded);
            return fail(res, 400, pErr);
        }

        if (payload.title !== undefined && String(payload.title).trim() !== room.title) {
            payload.slug = await uniqueSlug(Room, payload.title, room._id);
        }

        let images = current.images || [];
        if (req.body.keepImages !== undefined) {
            const keep = toArray(req.body.keepImages) || [];
            images = images.filter((url) => keep.includes(url));
        }
        const removed = (current.images || []).filter((url) => !images.includes(url));
        images = [...images, ...uploaded.map(fileUrl)];
        if (images.length > MAX_IMAGES) {
            deleteUploads(uploaded);
            return fail(res, 400, `A room can have at most ${MAX_IMAGES} images`);
        }
        payload.images = images;

        room.set(payload);
        await room.save();
        deleteUploads(removed);

        res.status(200).json({
            success: true,
            message: "Room updated successfully",
            data: await room.populate("category", "name slug")
        });
    } catch (err) {
        deleteUploads(uploaded);
        next(err);
    }
};

exports.deleteRoom = async (req, res, next) => {
    try {
        const room = await Room.findById(req.params.id);
        if (!room) return fail(res, 404, "Room not found");

        await room.deleteOne();
        deleteUploads(room.images);

        res.status(200).json({ success: true, message: "Room deleted successfully" });
    } catch (err) {
        next(err);
    }
};