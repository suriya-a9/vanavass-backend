const Room = require("../../admin/room/room.model");
const ResortCategory = require("../../admin/resortCategory/resortCategory.model");
const Booking = require("../booking/booking.model");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_NIGHTS = 30;
const MAX_ROOMS = 10;
const BLOCKING_STATUSES = ["confirmed"];

const fail = (res, status, message) => res.status(status).json({ success: false, message });

const parseDay = (value) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
};

const toInt = (value, fallback, min, max) => {
    const n = parseInt(value, 10);
    return Number.isNaN(n) ? fallback : Math.min(Math.max(n, min), max);
};

const peakOccupancy = (bookings, nights) => {
    const perRoom = new Map();
    bookings.forEach((booking) => {
        const key = String(booking.room);
        if (!perRoom.has(key)) perRoom.set(key, new Array(nights.length).fill(0));
        const counts = perRoom.get(key);
        nights.forEach((night, i) => {
            if (booking.checkIn <= night && night < booking.checkOut) counts[i] += booking.units || 1;
        });
    });
    const peaks = new Map();
    perRoom.forEach((counts, key) => peaks.set(key, Math.max(...counts)));
    return peaks;
};

const buildPricing = (room, { nightCount, units, guests }) => {
    const price = room.price || {};
    const perNight = price.perNight || 0;
    const taxesPerNight = price.taxesAndFees || 0;

    const guestsPerRoom = Math.ceil(guests / units);
    const extraGuests = Math.max(guestsPerRoom - (room.baseOccupancy || guestsPerRoom), 0);
    const extraPerNight = extraGuests * (room.extraGuestCharge || 0);

    const roomTotal = perNight * nightCount * units;
    const extraGuestTotal = extraPerNight * nightCount * units;
    const taxesAndFees = taxesPerNight * nightCount * units;

    return {
        currency: price.currency || "INR",
        nights: nightCount,
        units,
        perNight,
        original: price.original || null,
        discountPercent: room.discountPercent || 0,
        roomTotal,
        extraGuestTotal,
        taxesAndFees,
        total: roomTotal + extraGuestTotal + taxesAndFees,
    };
};

const buildRates = (room) => {
    const policy = room.cancellationPolicy || {};
    const meals = room.meals || {};
    const cancellation = policy.freeCancellation
        ? {
            free: true,
            text: policy.freeCancellationBeforeHours
                ? `Free cancellation up to ${policy.freeCancellationBeforeHours} hours before check-in`
                : "Free cancellation",
        }
        : { free: false, text: policy.details || "Cancellation policy applies" };

    return [
        {
            code: "best-available",
            name: "Best Available Rate",
            description: "Room only",
            meals: meals.available ? meals.details || "Meals available" : "",
            cancellation,
            perNight: (room.price && room.price.perNight) || 0,
        },
    ];
};

const resolveCategory = async (category) => {
    const activeCategories = await ResortCategory.find({ isActive: true }).select("_id slug");
    const ids = activeCategories.map((c) => c._id);
    if (!category) return { $in: ids };
    const match = activeCategories.find((c) => String(c._id) === category || c.slug === String(category).toLowerCase());
    return match ? match._id : { $in: [] };
};

exports.checkAvailability = async (req, res, next) => {
    try {
        const arrive = parseDay(req.query.arrive);
        const depart = parseDay(req.query.depart);
        if (!arrive || !depart) return fail(res, 400, "Arrival and departure dates are required (YYYY-MM-DD)");
        if (depart <= arrive) return fail(res, 400, "Departure must be after arrival");

        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        if (arrive.getTime() < today.getTime() - DAY_MS) return fail(res, 400, "Arrival date cannot be in the past");

        const nightCount = Math.round((depart - arrive) / DAY_MS);
        if (nightCount > MAX_NIGHTS) return fail(res, 400, `Stays are limited to ${MAX_NIGHTS} nights`);

        const adults = toInt(req.query.adults, 2, 1, 50);
        const children = toInt(req.query.children, 0, 0, 50);
        const units = toInt(req.query.rooms, 1, 1, MAX_ROOMS);
        const guests = adults + children;

        const rooms = await Room.find({ isActive: true, category: await resolveCategory(req.query.category) })
            .sort({ sortOrder: 1, createdAt: -1 })
            .populate("category", "name slug");

        const nights = Array.from({ length: nightCount }, (_, i) => new Date(arrive.getTime() + i * DAY_MS));
        const bookings = rooms.length
            ? await Booking.find({
                room: { $in: rooms.map((r) => r._id) },
                status: { $in: BLOCKING_STATUSES },
                checkIn: { $lt: depart },
                checkOut: { $gt: arrive },
            })
                .select("room checkIn checkOut units")
                .lean()
            : [];
        const peaks = peakOccupancy(bookings, nights);

        const data = rooms.map((room) => {
            const availableUnits = Math.max((room.totalRooms || 0) - (peaks.get(String(room._id)) || 0), 0);

            let reason = null;
            let message = "";
            if (guests > (room.maxGuests || 1) * units) {
                reason = "capacity";
                message = `Sleeps up to ${room.maxGuests} guests per room`;
            } else if (availableUnits === 0) {
                reason = "sold_out";
                message = "Sold out for these dates";
            } else if (availableUnits < units) {
                reason = "insufficient_units";
                message = `Only ${availableUnits} room${availableUnits > 1 ? "s" : ""} left for these dates`;
            }

            return {
                ...room.toJSON(),
                availability: { available: !reason, availableUnits, reason, message },
                pricing: buildPricing(room, { nightCount, units, guests }),
                rates: buildRates(room),
            };
        });

        const availableRooms = data.filter((room) => room.availability.available);

        res.status(200).json({
            success: true,
            data: {
                search: {
                    arrive: req.query.arrive,
                    depart: req.query.depart,
                    nights: nightCount,
                    adults,
                    children,
                    guests,
                    rooms: units,
                },
                rooms: availableRooms,
                unavailableCount: data.length - availableRooms.length,
            },
        });
    } catch (err) {
        next(err);
    }
};

exports._internals = { parseDay, peakOccupancy, buildPricing };