const mongoose = require("mongoose");

const groupAdventureSettingsSchema = new mongoose.Schema({
    key: { type: String, default: "default", unique: true },
    isActive: { type: Boolean, default: true },
    pricePerPerson: { type: Number, min: 2700, max: 3200, default: 2700 },
    accommodationCapacity: { type: Number, min: 1, default: 30 },
    jeepCapacity: { type: Number, min: 1, default: 30 },
    maxGuestsPerBooking: { type: Number, min: 1, max: 100, default: 50 },
    campfireAvailable: { type: Boolean, default: false },
    campfirePrice: { type: Number, min: 0, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null }
}, { timestamps: true });

const groupAdventureBookingSchema = new mongoose.Schema({
    bookingReference: { type: String, unique: true, index: true },
    checkIn: { type: Date, required: true, index: true },
    checkOut: { type: Date, required: true },
    groupSize: { type: Number, required: true, min: 1 },
    contact: {
        name: { type: String, required: true, trim: true },
        email: { type: String, required: false, trim: true, lowercase: true, default: "" },
        phone: { type: String, required: true, trim: true }
    },
    requests: { type: String, trim: true, maxlength: 1000, default: "" },
    campfire: { type: Boolean, default: false },
    pricing: {
        currency: { type: String, default: "INR" },
        perPerson: { type: Number, required: true },
        guestsTotal: { type: Number, required: true },
        campfireTotal: { type: Number, default: 0 },
        total: { type: Number, required: true }
    },
    payment: {
        status: { type: String, enum: ["paid", "pending", "not_required"], default: "paid" },
        method: { type: String, default: "razorpay" },
        razorpayOrderId: { type: String, default: "" },
        razorpayPaymentId: { type: String, default: "" },
        razorpaySignature: { type: String, default: "" },
        paidAt: { type: Date, default: Date.now }
    },
    status: { type: String, enum: ["confirmed", "cancelled", "completed"], default: "confirmed", index: true }
}, { timestamps: true });

groupAdventureBookingSchema.index({ checkIn: 1, status: 1 });
groupAdventureBookingSchema.index({ "payment.razorpayPaymentId": 1 }, { unique: true, sparse: true });
module.exports = {
    GroupAdventureSettings: mongoose.model("GroupAdventureSettings", groupAdventureSettingsSchema),
    GroupAdventureBooking: mongoose.model("GroupAdventureBooking", groupAdventureBookingSchema)
};
