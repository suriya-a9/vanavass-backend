const mongoose = require("mongoose");
const Contact = require("./contact.model");

const fail = (res, status, message) => res.status(status).json({ success: false, message });

exports.createContact = async (req, res, next) => {
    try {
        const firstName = String(req.body.firstName || "").trim();
        const lastName = String(req.body.lastName || "").trim();
        const phone = String(req.body.phone || "").trim();
        const email = String(req.body.email || "").trim().toLowerCase();
        const message = String(req.body.message || "").trim();

        if (!firstName || !phone || !email || !message) {
            return fail(res, 400, "Please provide your name, phone, email and message");
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return fail(res, 400, "Please provide a valid email address");
        }
        if (message.length > 5000) return fail(res, 400, "Message must be 5000 characters or fewer");

        const contact = await Contact.create({ firstName, lastName, phone, email, message });
        return res.status(201).json({ success: true, message: "Your enquiry has been received", data: contact });
    } catch (error) {
        next(error);
    }
};

exports.listContacts = async (req, res, next) => {
    try {
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
        const search = String(req.query.search || "").trim();
        const status = String(req.query.status || "").trim();
        const filter = {};
        if (["new", "read", "replied"].includes(status)) filter.status = status;
        if (search) {
            const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const rx = new RegExp(escaped, "i");
            filter.$or = [{ firstName: rx }, { lastName: rx }, { phone: rx }, { email: rx }, { message: rx }];
        }
        const [items, total] = await Promise.all([
            Contact.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            Contact.countDocuments(filter),
        ]);
        res.status(200).json({
            success: true,
            data: { items, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } },
        });
    } catch (error) {
        next(error);
    }
};

exports.updateContactStatus = async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, "Invalid contact ID");
        const status = String(req.body.status || "");
        if (!["new", "read", "replied"].includes(status)) return fail(res, 400, "Invalid contact status");
        const contact = await Contact.findByIdAndUpdate(req.params.id, { status }, { new: true, runValidators: true });
        if (!contact) return fail(res, 404, "Contact enquiry not found");
        res.status(200).json({ success: true, data: contact, message: "Contact status updated" });
    } catch (error) {
        next(error);
    }
};

exports.deleteContact = async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, "Invalid contact ID");
        const contact = await Contact.findByIdAndDelete(req.params.id);
        if (!contact) return fail(res, 404, "Contact enquiry not found");
        res.status(200).json({ success: true, message: "Contact enquiry deleted" });
    } catch (error) {
        next(error);
    }
};
