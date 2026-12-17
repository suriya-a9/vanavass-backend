const mongoose = require("mongoose");

const bedSchema = new mongoose.Schema({
    type: { type: String, required: [true, "Bed type is required"], trim: true },
    count: { type: Number, default: 1, min: 1 }
}, { _id: false });

const roomSchema = new mongoose.Schema({
    category: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "ResortCategory",
        required: [true, "Category is required"],
        index: true
    },

    title: { type: String, required: [true, "Room title is required"], trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    stayType: { type: String, trim: true, default: "Private Room in a Resort" },
    shortDescription: { type: String, trim: true, default: "" },
    description: { type: String, trim: true, default: "" },

    floor: { type: String, trim: true, default: "" },
    view: { type: String, trim: true, default: "" },
    roomSize: { type: Number, min: 0, default: 0 },
    bedrooms: { type: Number, min: 0, default: 1 },
    beds: { type: [bedSchema], default: [] },
    extraBed: {
        available: { type: Boolean, default: false },
        details: { type: String, trim: true, default: "" }
    },
    bathroom: {
        attached: { type: Boolean, default: true },
        details: { type: String, trim: true, default: "" }
    },

    maxGuests: { type: Number, required: [true, "Max guests is required"], min: [1, "Max guests must be at least 1"] },
    baseOccupancy: { type: Number, min: 1, default: 2 },
    extraGuestCharge: { type: Number, min: 0, default: 0 },

    amenities: { type: [String], default: [] },
    rules: { type: [String], default: [] },
    checkInTime: { type: String, trim: true, default: "12:00 PM" },
    checkOutTime: { type: String, trim: true, default: "10:00 AM" },

    price: {
        original: { type: Number, min: 0 },
        perNight: { type: Number, required: [true, "Price per night is required"], min: [0, "Price cannot be negative"] },
        taxesAndFees: { type: Number, min: 0, default: 0 },
        currency: { type: String, trim: true, uppercase: true, default: "INR" }
    },

    meals: {
        available: { type: Boolean, default: false },
        details: { type: String, trim: true, default: "" },
        cuisines: { type: [String], default: [] }
    },
    cancellationPolicy: {
        freeCancellation: { type: Boolean, default: false },
        freeCancellationBeforeHours: { type: Number, min: 0, default: 0 },
        details: { type: String, trim: true, default: "" }
    },

    images: { type: [String], default: [] },
    totalRooms: { type: Number, min: 0, default: 1 },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true }
}, { timestamps: true });

roomSchema.index({ category: 1, isActive: 1, sortOrder: 1 });

roomSchema.virtual("totalPerNight").get(function () {
    return ((this.price && this.price.perNight) || 0) + ((this.price && this.price.taxesAndFees) || 0);
});
roomSchema.virtual("discountPercent").get(function () {
    const original = this.price && this.price.original;
    const current = this.price && this.price.perNight;
    return original && current != null && original > current ? Math.round(((original - current) / original) * 100) : 0;
});

roomSchema.set("toJSON", {
    virtuals: true,
    versionKey: false,
    transform: (doc, ret) => {
        delete ret.id;
        return ret;
    }
});

const Room = mongoose.model("Room", roomSchema);

module.exports = Room;