const mongoose = require("mongoose");

const guestSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120
    },
    age: {
        type: Number,
        required: true,
        min: 0,
        max: 120
    },
    gender: {
        type: String,
        enum: ["male", "female", "other", "prefer_not_to_say"],
        required: true
    },
    type: {
        type: String,
        enum: ["adult", "child"],
        required: true
    },
}, {
    _id: false
});

const bookingSchema = new mongoose.Schema({
    bookingReference: {
        type: String,
        unique: true,
        index: true
    },
    room: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Room",
        required: true,
        index: true
    },
    checkIn: {
        type: Date,
        required: true
    },
    checkOut: {
        type: Date,
        required: true
    },
    units: {
        type: Number,
        min: 1,
        default: 1
    },
    adults: {
        type: Number,
        min: 1,
        default: 1
    },
    children: {
        type: Number,
        min: 0,
        default: 0
    },
    guest: {
        name: {
            type: String,
            trim: true,
            default: ""
        },
        email: {
            type: String,
            trim: true,
            lowercase: true,
            default: ""
        },
        phone: {
            type: String,
            trim: true,
            default: ""
        },
        firstName: {
            type: String,
            trim: true,
            default: ""
        },
        lastName: {
            type: String,
            trim: true,
            default: ""
        },
        specialRequests: {
            type: String,
            trim: true,
            maxlength: 1000,
            default: ""
        },
    },
    guests: {
        type: [guestSchema],
        validate: [(v) => v.length > 0, "Guest details are required"]
    },
    paymentMethod: {
        type: String,
        enum: ["upi", "card", "net_banking", "pay_at_property", "online", "cod"],
        default: "cod"
    },
    paymentStatus: {
        type: String,
        enum: ["pending", "paid", "failed", "not_required"],
        default: "pending"
    },
    pricing: {
        currency: {
            type: String,
            default: "INR"
        },
        nights: Number,
        perNight: Number,
        roomTotal: Number,
        extraGuestTotal: Number,
        taxesAndFees: Number,
        total: Number,
    },
    totalAmount: {
        type: Number,
        min: 0,
        default: 0
    },
    status: {
        type: String,
        enum: ["pending", "confirmed", "cancelled", "completed"],
        default: "pending",
        index: true
    },
    visitStatus: {
        type: String,
        enum: ["pending", "visited", "not_visited"],
        default: "pending"
    },
    payment: {
        razorpayOrderId: { type: String, default: "" },
        razorpayPaymentId: { type: String, default: "" },
        razorpaySignature: { type: String, default: "" },
        paidAt: { type: Date, default: null },
        lastPaymentError: { type: String, default: "" }
    },
}, {
    timestamps: true
});

bookingSchema.path("checkOut").validate(function (value) {
    return !this.checkIn || value > this.checkIn;
}, "Check-out must be after check-in");
bookingSchema.index({
    room: 1,
    status: 1,
    checkIn: 1,
    checkOut: 1
});
module.exports = mongoose.model("Booking", bookingSchema);