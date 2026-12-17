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
        const methods = ["upi", "card", "net_banking", "pay_at_property"];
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
            paymentStatus: "pending",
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
