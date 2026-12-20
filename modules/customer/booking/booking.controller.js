const crypto = require("crypto");
const mongoose = require("mongoose");
const Booking = require("./booking.model");
const Room = require("../../admin/room/room.model");

const fail = (res, status, message) => res.status(status).json({
    success: false,
    message
});
const parseDay = (value) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
};

const blocking = ["confirmed"];

const razorpayConfig = () => ({
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET
});
const hmac = (value, secret) => crypto.createHmac("sha256", secret).update(value).digest("hex");
const safeEqual = (a, b) => {
    const left = Buffer.from(String(a || ""), "utf8");
    const right = Buffer.from(String(b || ""), "utf8");
    return left.length === right.length && crypto.timingSafeEqual(left, right);
};
const razorpayRequest = async (path, method, body) => {
    const { keyId, keySecret } = razorpayConfig();
    if (!keyId || !keySecret) {
        const err = new Error("Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the backend environment.");
        err.status = 503;
        throw err;
    }
    const response = await fetch(`https://api.razorpay.com/v1${path}`, {
        method,
        headers: {
            Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
            "Content-Type": "application/json"
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        const err = new Error(result.error?.description || "Unable to communicate with Razorpay.");
        err.status = response.status >= 500 ? 502 : 400;
        throw err;
    }
    return result;
};

// A checkout date is stored at UTC midnight. Complete a stay only after
// the entire checkout calendar day has passed.
exports.completeExpiredBookings = async () => {
    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    await Booking.updateMany(
        { status: "confirmed", checkOut: { $lt: todayUtc } },
        { $set: { status: "completed" } }
    );
};

exports.createBooking = async (req, res, next) => {
    try {
        const {
            room: roomId,
            arrive,
            depart,
            adults,
            children,
            units = 1,
            guest,
            guests,
            paymentMethod = "pay_at_property"
        } = req.body || {};
        if (!mongoose.isValidObjectId(roomId)) return fail(res, 400, "A valid room is required");
        const checkIn = parseDay(arrive),
            checkOut = parseDay(depart);
        if (!checkIn || !checkOut || checkOut <= checkIn) return fail(res, 400, "Valid check-in and check-out dates are required");
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        if (checkIn < today) return fail(res, 400, "Check-in date cannot be in the past");
        const nights = Math.round((checkOut - checkIn) / 86400000);
        if (nights > 30) return fail(res, 400, "Stays are limited to 30 nights");
        const adultCount = Number(adults),
            childCount = Number(children || 0),
            unitCount = Number(units);
        if (!Number.isInteger(adultCount) || adultCount < 1 || !Number.isInteger(childCount) || childCount < 0 ||
            !Number.isInteger(unitCount) || unitCount < 1 || unitCount > 10) return fail(res, 400, "Invalid guest or room count");
        const totalGuests = adultCount + childCount;
        const room = await Room.findOne({
            _id: roomId,
            isActive: true
        }).populate("category", "isActive");
        if (!room || !room.category?.isActive) return fail(res, 404, "Room is not available for booking");
        if (totalGuests > (room.maxGuests || 1) * unitCount) return fail(res, 400, `This room accommodates up to ${(room.maxGuests || 1) * unitCount} guests`);
        if (!Array.isArray(guests) || guests.length !== totalGuests) return fail(res, 400, `Please provide details for all ${totalGuests} guests`);
        for (const [i, person] of guests.entries()) {
            if (!person || !String(person.name || "").trim() || !Number.isInteger(Number(person.age)) ||
                Number(person.age) < 0 || Number(person.age) > 120 ||
                !["male", "female", "other", "prefer_not_to_say"].includes(person.gender) ||
                !["adult", "child"].includes(person.type)) return fail(res, 400, `Please check guest ${i + 1} details`);
        }
        const actualAdults = guests.filter(g => g.type === "adult").length;
        const actualChildren = guests.filter(g => g.type === "child").length;
        if (actualAdults !== adultCount || actualChildren !== childCount) return fail(res, 400, "Guest types must match the selected adult and child counts");
        const email = String(guest?.email || "").trim().toLowerCase();
        const rawPhone = String(guest?.phone || "").trim();
        const digits = rawPhone.replace(/\D/g, "");
        const phone = rawPhone.startsWith("+") ? `+${digits}` : digits.length === 10 ? `+91${digits}` : `+${digits}`;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, "Enter a valid email address");
        if (!/^[+()\d\s.-]{7,20}$/.test(phone)) return fail(res, 400, "Enter a valid phone number");
        const methods = ["online", "cod"];
        if (!methods.includes(paymentMethod)) return fail(res, 400, "Select a valid payment method");

        const overlaps = await Booking.find({
            room: room._id,
            status: {
                $in: blocking
            },
            checkIn: {
                $lt: checkOut
            },
            checkOut: {
                $gt: checkIn
            },
        }).select("checkIn checkOut units").lean();
        const nightsList = Array.from({
            length: nights
        }, (_, i) => new Date(checkIn.getTime() + i * 86400000));
        const peak = Math.max(0, ...nightsList.map(night => overlaps.reduce((sum, b) =>
            b.checkIn <= night && night < b.checkOut ? sum + (b.units || 1) : sum, 0)));
        const availableUnits = Math.max((room.totalRooms || 0) - peak, 0);
        if (availableUnits < unitCount) return fail(res, 409, `Only ${availableUnits} room unit(s) are available for these dates. Please refresh availability.`);

        const perNight = Number(room.price?.perNight || 0);
        const taxesPerNight = Number(room.price?.taxesAndFees || 0);
        const guestsPerRoom = Math.ceil(totalGuests / unitCount);
        const extraGuests = Math.max(guestsPerRoom - Number(room.baseOccupancy || guestsPerRoom), 0);
        const roomTotal = perNight * nights * unitCount;
        const extraGuestTotal = extraGuests * Number(room.extraGuestCharge || 0) * nights * unitCount;
        const taxesAndFees = taxesPerNight * nights * unitCount;
        const total = roomTotal + extraGuestTotal + taxesAndFees;

        // Online bookings are persisted only after Razorpay confirms a successful payment.
        let verifiedPayment = null;
        if (paymentMethod === "online") {
            const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body?.razorpayPayment || {};
            const { keySecret } = razorpayConfig();
            if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !keySecret) {
                return fail(res, 400, "A verified Razorpay payment is required before creating an online booking.");
            }
            const expected = hmac(`${razorpay_order_id}|${razorpay_payment_id}`, keySecret);
            if (!safeEqual(expected, razorpay_signature)) return fail(res, 400, "Payment signature verification failed.");
            const paymentDetails = await razorpayRequest(`/payments/${encodeURIComponent(razorpay_payment_id)}`, "GET");
            if (paymentDetails.order_id !== razorpay_order_id || paymentDetails.status !== "captured") {
                return fail(res, 400, "Razorpay payment is not successful or does not match this order.");
            }
            if (Number(paymentDetails.amount) !== Math.round(total * 100) || paymentDetails.currency !== (room.price?.currency || "INR")) {
                return fail(res, 400, "The verified payment amount does not match the booking total.");
            }
            verifiedPayment = {
                razorpayOrderId: razorpay_order_id,
                razorpayPaymentId: razorpay_payment_id,
                razorpaySignature: razorpay_signature,
                paidAt: new Date(),
                lastPaymentError: ""
            };
        }

        const lead = guests[0];
        const booking = await Booking.create({
            bookingReference: `VAN-${new Date().getFullYear()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
            room: room._id,
            checkIn,
            checkOut,
            units: unitCount,
            adults: adultCount,
            children: childCount,
            guest: {
                name: lead.name,
                email,
                phone,
                specialRequests: String(guest?.specialRequests || "").trim()
            },
            guests,
            paymentMethod,
            paymentStatus: paymentMethod === "online" ? "paid" : "pending",
            payment: verifiedPayment || {},
            pricing: {
                currency: room.price?.currency || "INR",
                nights,
                perNight,
                roomTotal,
                extraGuestTotal,
                taxesAndFees,
                total
            },
            totalAmount: total,
            status: "pending",
        });
        res.status(201).json({
            success: true,
            message: "Booking request received",
            data: await booking.populate("room", "title images roomSize maxGuests price")
        });
    } catch (err) {
        next(err);
    }
};


exports.createRazorpayOrderForBooking = async (req, res, next) => {
    try {
        const {
            room: roomId, arrive, depart, adults, children = 0, units = 1
        } = req.body || {};
        if (!mongoose.isValidObjectId(roomId)) return fail(res, 400, "A valid room is required");
        const checkIn = parseDay(arrive);
        const checkOut = parseDay(depart);
        if (!checkIn || !checkOut || checkOut <= checkIn) return fail(res, 400, "Valid check-in and check-out dates are required");
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        if (checkIn < today) return fail(res, 400, "Check-in date cannot be in the past");
        const nights = Math.round((checkOut - checkIn) / 86400000);
        if (nights > 30) return fail(res, 400, "Stays are limited to 30 nights");
        const adultCount = Number(adults);
        const childCount = Number(children);
        const unitCount = Number(units);
        if (!Number.isInteger(adultCount) || adultCount < 1 || !Number.isInteger(childCount) || childCount < 0 ||
            !Number.isInteger(unitCount) || unitCount < 1 || unitCount > 10) return fail(res, 400, "Invalid guest or room count");
        const room = await Room.findOne({ _id: roomId, isActive: true }).populate("category", "isActive");
        if (!room || !room.category?.isActive) return fail(res, 404, "Room is not available for booking");
        const totalGuests = adultCount + childCount;
        if (totalGuests > (room.maxGuests || 1) * unitCount) return fail(res, 400, "Guest count exceeds this room's capacity");
        if (!Array.isArray(req.body?.guests) || req.body.guests.length !== totalGuests) {
            return fail(res, 400, `Please provide details for all ${totalGuests} guests`);
        }
        for (const [i, person] of req.body.guests.entries()) {
            if (!person || !String(person.name || "").trim() || !Number.isInteger(Number(person.age)) ||
                Number(person.age) < 0 || Number(person.age) > 120 ||
                !["male", "female", "other", "prefer_not_to_say"].includes(person.gender) ||
                !["adult", "child"].includes(person.type)) return fail(res, 400, `Please check guest ${i + 1} details`);
        }
        if (req.body.guests.filter(g => g.type === "adult").length !== adultCount ||
            req.body.guests.filter(g => g.type === "child").length !== childCount) {
            return fail(res, 400, "Guest types must match the selected adult and child counts");
        }
        const email = String(req.body?.guest?.email || "").trim().toLowerCase();
        const rawPhone = String(req.body?.guest?.phone || "").trim();
        const digits = rawPhone.replace(/\D/g, "");
        const phone = rawPhone.startsWith("+") ? `+${digits}` : digits.length === 10 ? `+91${digits}` : `+${digits}`;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, "Enter a valid email address");
        if (!/^[+()\d\s.-]{7,20}$/.test(phone)) return fail(res, 400, "Enter a valid phone number");

        const overlaps = await Booking.find({
            room: room._id, status: { $in: blocking },
            checkIn: { $lt: checkOut }, checkOut: { $gt: checkIn }
        }).select("checkIn checkOut units").lean();
        const nightsList = Array.from({ length: nights }, (_, i) => new Date(checkIn.getTime() + i * 86400000));
        const peak = Math.max(0, ...nightsList.map(night => overlaps.reduce((sum, b) =>
            b.checkIn <= night && night < b.checkOut ? sum + (b.units || 1) : sum, 0)));
        const availableUnits = Math.max((room.totalRooms || 0) - peak, 0);
        if (availableUnits < unitCount) return fail(res, 409, `Only ${availableUnits} room unit(s) are available for these dates. Please refresh availability.`);

        const perNight = Number(room.price?.perNight || 0);
        const taxesPerNight = Number(room.price?.taxesAndFees || 0);
        const guestsPerRoom = Math.ceil(totalGuests / unitCount);
        const extraGuests = Math.max(guestsPerRoom - Number(room.baseOccupancy || guestsPerRoom), 0);
        const total = (perNight + taxesPerNight) * nights * unitCount +
            extraGuests * Number(room.extraGuestCharge || 0) * nights * unitCount;
        const amount = Math.round(total * 100);
        if (!Number.isSafeInteger(amount) || amount < 100) return fail(res, 400, "Booking amount must be at least ₹1.");

        const order = await razorpayRequest("/orders", "POST", {
            amount,
            currency: room.price?.currency || "INR",
            receipt: `VAN${Date.now()}${crypto.randomBytes(3).toString("hex")}`.slice(0, 40),
            notes: { purpose: "Vanavass Resort booking" }
        });
        res.status(201).json({
            success: true,
            data: {
                orderId: order.id,
                amount: order.amount,
                currency: order.currency,
                keyId: razorpayConfig().keyId
            }
        });
    } catch (err) {
        next(err);
    }
};

// Payment verification and booking persistence happen together in createBooking.
// This endpoint is retained only to return a clear migration error to old clients.
exports.verifyRazorpayPayment = async (req, res) =>
    fail(res, 410, "Please use the booking endpoint with verified Razorpay payment details.");

exports.markRazorpayPaymentFailed = async (req, res, next) => {
    try {
        const booking = await Booking.findById(req.params.id);
        if (!booking) return fail(res, 404, "Booking not found");
        if (booking.paymentMethod !== "online" || booking.paymentStatus === "paid") {
            return fail(res, 409, "Payment status cannot be changed for this booking.");
        }
        booking.paymentStatus = "failed";
        booking.payment.lastPaymentError = String(req.body?.reason || "Payment was not completed").slice(0, 500);
        await booking.save();
        res.json({ success: true, message: "Payment failure recorded.", data: booking });
    } catch (err) {
        next(err);
    }
};

exports.razorpayWebhook = async (req, res, next) => {
    try {
        const { webhookSecret } = razorpayConfig();
        if (!webhookSecret) return fail(res, 503, "Razorpay webhook is not configured.");
        const signature = req.headers["x-razorpay-signature"];
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
        const expected = hmac(rawBody, webhookSecret);
        if (!signature || !safeEqual(expected, signature)) return fail(res, 400, "Invalid Razorpay webhook signature.");
        // Unsuccessful attempts intentionally create no booking records.
        // Successful payments are persisted by the verified checkout callback.
        JSON.parse(rawBody.toString("utf8"));
        res.json({ success: true, received: true });
    } catch (err) {
        next(err);
    }
};

exports.updateCodPaymentStatus = async (req, res, next) => {
    try {
        const { paymentStatus } = req.body || {};
        if (!["pending", "paid"].includes(paymentStatus)) return fail(res, 400, "COD payment status must be pending or paid.");
        const booking = await Booking.findById(req.params.id);
        if (!booking) return fail(res, 404, "Booking not found");
        if (booking.paymentMethod !== "cod") return fail(res, 409, "Only COD booking payment status can be changed manually.");
        booking.paymentStatus = paymentStatus;
        booking.payment.paidAt = paymentStatus === "paid" ? new Date() : null;
        await booking.save();
        res.json({ success: true, message: "COD payment status updated.", data: booking });
    } catch (err) {
        next(err);
    }
};

exports.listBookings = async (req, res, next) => {
    try {
        await exports.completeExpiredBookings();
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
        const filter = {};
        if (["pending", "confirmed", "cancelled", "completed"].includes(req.query.status)) filter.status = req.query.status;
        if (req.query.search) {
            const rx = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
            filter.$or = [{
                bookingReference: rx
            }, {
                "guest.name": rx
            }, {
                "guest.email": rx
            }, {
                "guest.phone": rx
            }];
        }
        const [items, total] = await Promise.all([
            Booking.find(filter).populate("room", "title").sort({
                createdAt: -1
            }).skip((page - 1) * limit).limit(limit).lean(),
            Booking.countDocuments(filter),
        ]);
        res.json({
            success: true,
            data: {
                items,
                pagination: {
                    page,
                    limit,
                    total,
                    pages: Math.ceil(total / limit)
                }
            }
        });
    } catch (err) {
        next(err);
    }
};

exports.updateBookingStatus = async (req, res, next) => {
    try {
        const {
            status
        } = req.body || {};
        if (!["pending", "confirmed", "cancelled", "completed"].includes(status)) return fail(res, 400, "Invalid booking status");
        const booking = await Booking.findById(req.params.id);
        if (!booking) return fail(res, 404, "Booking not found");
        if (status === "confirmed") {
            const conflicts = await Booking.find({
                _id: {
                    $ne: booking._id
                },
                room: booking.room,
                status: "confirmed",
                checkIn: {
                    $lt: booking.checkOut
                },
                checkOut: {
                    $gt: booking.checkIn
                },
            }).select("checkIn checkOut units").lean();
            const nights = Array.from({
                length: Math.ceil((booking.checkOut - booking.checkIn) / 86400000)
            }, (_, i) => new Date(booking.checkIn.getTime() + i * 86400000));
            const peak = Math.max(0, ...nights.map(night => conflicts.reduce((sum, item) => item.checkIn <= night && night < item.checkOut ? sum + (item.units || 1) : sum, 0)));
            const room = await Room.findById(booking.room).select("totalRooms").lean();
            if (!room || peak + (booking.units || 1) > (room.totalRooms || 0)) {
                return fail(res, 409, "This room no longer has enough availability for those dates. The booking cannot be confirmed.");
            }
        }
        booking.status = status;
        await booking.save();
        res.json({
            success: true,
            message: "Booking status updated",
            data: booking
        });
    } catch (err) {
        next(err);
    }
};

exports.updateVisitStatus = async (req, res, next) => {
    try {
        const { visitStatus } = req.body || {};
        if (!["visited", "not_visited"].includes(visitStatus)) {
            return fail(res, 400, "Invalid guest visit status");
        }
        const booking = await Booking.findById(req.params.id);
        if (!booking) return fail(res, 404, "Booking not found");
        if (booking.status !== "confirmed") {
            return fail(res, 409, "Guest visit status can only be updated for confirmed bookings");
        }
        booking.visitStatus = visitStatus;
        await booking.save();
        res.json({ success: true, message: "Guest visit status updated", data: booking });
    } catch (err) {
        next(err);
    }
};


// Admin-created reservations are recorded as pay-at-property bookings; no online payment is fabricated.
exports.createAdminBooking = async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!mongoose.isValidObjectId(b.room)) return fail(res, 400, "Select a valid room.");
    const checkIn = parseDay(b.checkIn), checkOut = parseDay(b.checkOut);
    if (!checkIn || !checkOut || checkOut <= checkIn) return fail(res, 400, "Enter valid check-in and check-out dates.");
    const adults = Number(b.adults), children = Number(b.children || 0), units = Number(b.units || 1);
    if (!Number.isInteger(adults) || adults < 1 || !Number.isInteger(children) || children < 0 || !Number.isInteger(units) || units < 1) return fail(res, 400, "Enter valid guest and room counts.");
    const room = await Room.findById(b.room).populate("category", "isActive");
    if (!room || !room.category?.isActive || !room.isActive) return fail(res, 404, "Selected room is unavailable.");
    const totalGuests = adults + children;
    if (totalGuests > Number(room.maxGuests || 1) * units) return fail(res, 400, "Guest count exceeds room capacity.");
    const nights = Math.round((checkOut - checkIn) / 86400000);
    const overlaps = await Booking.find({ room: room._id, status: { $in: blocking }, checkIn: { $lt: checkOut }, checkOut: { $gt: checkIn } }).select("checkIn checkOut units").lean();
    const peak = Math.max(0, ...Array.from({length:nights}, (_,i) => new Date(checkIn.getTime()+i*86400000)).map(day => overlaps.reduce((sum,x)=>x.checkIn<=day && day<x.checkOut ? sum+(x.units||1):sum,0)));
    const available = Math.max(Number(room.totalRooms||0)-peak,0);
    if (available < units) return fail(res, 409, `Only ${available} room unit(s) remain for these dates.`);
    const name = String(b.name || "").trim(), email = String(b.email || "").trim().toLowerCase(), phone = String(b.phone || "").trim();
    if (!name || !/^[+()\d\s.-]{7,20}$/.test(phone)) return fail(res, 400, "Enter customer name and a valid phone number.");
    const perNight = Number(room.price?.perNight || 0), taxes = Number(room.price?.taxesAndFees || 0);
    const guestCountPerRoom = Math.ceil(totalGuests/units), extra = Math.max(guestCountPerRoom-Number(room.baseOccupancy||guestCountPerRoom),0);
    const roomTotal = perNight*nights*units, extraGuestTotal = extra*Number(room.extraGuestCharge||0)*nights*units, taxesAndFees=taxes*nights*units, total=roomTotal+extraGuestTotal+taxesAndFees;
    const guests = Array.from({length:totalGuests},(_,i)=>({name:i===0?name:`Guest ${i+1}`,age: i<adults?18:10,gender:"prefer_not_to_say",type:i<adults?"adult":"child"}));
    const booking = await Booking.create({ bookingReference:`VAN-${new Date().getFullYear()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`, room:room._id, checkIn, checkOut, units, adults, children, guest:{name,email,phone,specialRequests:String(b.specialRequests||"").trim()}, guests, paymentMethod:"cod", paymentStatus:"pending", pricing:{currency:room.price?.currency||"INR",nights,perNight,roomTotal,extraGuestTotal,taxesAndFees,total}, totalAmount:total, status:b.status==="confirmed"?"confirmed":"pending" });
    res.status(201).json({success:true,message:"Booking created from admin panel.",data:await booking.populate("room","title")});
  } catch(err) { next(err); }
};


exports.updateAdminBooking = async (req, res, next) => {
  try {
    const b=req.body||{}, booking=await Booking.findById(req.params.id);
    if(!booking) return fail(res,404,"Booking not found.");
    if(booking.paymentMethod==="online" && booking.paymentStatus==="paid") return fail(res,409,"Paid online bookings cannot be edited from admin. Use the payment/refund workflow.");
    if(!mongoose.isValidObjectId(b.room)) return fail(res,400,"Select a valid room.");
    const checkIn=parseDay(b.checkIn), checkOut=parseDay(b.checkOut);
    if(!checkIn||!checkOut||checkOut<=checkIn) return fail(res,400,"Enter valid check-in and check-out dates.");
    const adults=Number(b.adults), children=Number(b.children||0), units=Number(b.units||1);
    if(!Number.isInteger(adults)||adults<1||!Number.isInteger(children)||children<0||!Number.isInteger(units)||units<1) return fail(res,400,"Enter valid guest and room counts.");
    const room=await Room.findById(b.room).populate("category","isActive");
    if(!room||!room.category?.isActive||!room.isActive) return fail(res,404,"Selected room is unavailable.");
    const totalGuests=adults+children;
    if(totalGuests>Number(room.maxGuests||1)*units) return fail(res,400,"Guest count exceeds room capacity.");
    const nights=Math.round((checkOut-checkIn)/86400000);
    const overlaps=await Booking.find({_id:{$ne:booking._id},room:room._id,status:{$in:blocking},checkIn:{$lt:checkOut},checkOut:{$gt:checkIn}}).select("checkIn checkOut units").lean();
    const peak=Math.max(0,...Array.from({length:nights},(_,i)=>new Date(checkIn.getTime()+i*86400000)).map(day=>overlaps.reduce((sum,x)=>x.checkIn<=day&&day<x.checkOut?sum+(x.units||1):sum,0)));
    const available=Math.max(Number(room.totalRooms||0)-peak,0);
    if(available<units) return fail(res,409,`Only ${available} room unit(s) remain for these dates.`);
    const name=String(b.name||"").trim(), email=String(b.email||"").trim().toLowerCase(), phone=String(b.phone||"").trim();
    if(!name||!/^[+()\\d\\s.-]{7,20}$/.test(phone)) return fail(res,400,"Enter customer name and a valid mobile number.");
    const perNight=Number(room.price?.perNight||0), taxes=Number(room.price?.taxesAndFees||0);
    const guestCountPerRoom=Math.ceil(totalGuests/units), extra=Math.max(guestCountPerRoom-Number(room.baseOccupancy||guestCountPerRoom),0);
    const roomTotal=perNight*nights*units, extraGuestTotal=extra*Number(room.extraGuestCharge||0)*nights*units, taxesAndFees=taxes*nights*units, total=roomTotal+extraGuestTotal+taxesAndFees;
    const guests=Array.from({length:totalGuests},(_,i)=>({name:i===0?name:`Guest ${i+1}`,age:i<adults?18:10,gender:"prefer_not_to_say",type:i<adults?"adult":"child"}));
    booking.room=room._id; booking.checkIn=checkIn; booking.checkOut=checkOut; booking.units=units; booking.adults=adults; booking.children=children;
    booking.guest={...(booking.guest||{}),name,email,phone,specialRequests:String(b.specialRequests||"").trim()};
    booking.guests=guests; booking.pricing={currency:room.price?.currency||"INR",nights,perNight,roomTotal,extraGuestTotal,taxesAndFees,total}; booking.totalAmount=total;
    await booking.save();
    res.json({success:true,message:"Booking updated.",data:await booking.populate("room","title")});
  } catch(err){next(err);}
};
