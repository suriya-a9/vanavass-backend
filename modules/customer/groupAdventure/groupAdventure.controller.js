const crypto = require("crypto");
const { GroupAdventureSettings, GroupAdventureBooking } = require("./groupAdventure.model");

const fail = (res, status, message) => res.status(status).json({ success: false, message });
const parseDay = (value) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
};
const dateEnd = (date) => new Date(date.getTime() + 86400000);
const config = () => ({ keyId: process.env.RAZORPAY_KEY_ID, keySecret: process.env.RAZORPAY_KEY_SECRET });
const hmac = (value, secret) => crypto.createHmac("sha256", secret).update(value).digest("hex");
const safeEqual = (a, b) => {
    const x = Buffer.from(String(a || ""));
    const y = Buffer.from(String(b || ""));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};
async function razorpay(path, method, body) {
    const { keyId, keySecret } = config();
    if (!keyId || !keySecret) {
        const error = new Error("Razorpay is not configured on the server.");
        error.status = 503;
        throw error;
    }
    const response = await fetch(`https://api.razorpay.com/v1${path}`, {
        method,
        headers: {
            Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
            "Content-Type": "application/json"
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.error?.description || "Razorpay request failed.");
        error.status = response.status >= 500 ? 502 : 400;
        throw error;
    }
    return data;
}
async function getSettings() {
    let settings = await GroupAdventureSettings.findOne({ key: "default" }).lean();
    if (!settings) settings = (await GroupAdventureSettings.create({ key: "default" })).toObject();
    return settings;
}
async function capacityFor(checkIn, safariDate, settings, excludeId = null) {
    const [stayBookings, safariBookings] = await Promise.all([
        GroupAdventureBooking.find({
            checkIn: { $gte: checkIn, $lt: dateEnd(checkIn) },
            status: { $ne: "cancelled" }
        }).where(excludeId ? { _id: { $ne: excludeId } } : {}).select("groupSize").lean(),
        GroupAdventureBooking.find({
            checkOut: { $gte: safariDate, $lt: dateEnd(safariDate) },
            status: { $ne: "cancelled" }
        }).where(excludeId ? { _id: { $ne: excludeId } } : {}).select("groupSize").lean()
    ]);
    const stayReserved = stayBookings.reduce((sum, booking) => sum + Number(booking.groupSize || 0), 0);
    const safariReserved = safariBookings.reduce((sum, booking) => sum + Number(booking.groupSize || 0), 0);
    return {
        accommodationRemaining: Math.max(0, Number(settings.accommodationCapacity) - stayReserved),
        jeepRemaining: Math.max(0, Number(settings.jeepCapacity) - safariReserved)
    };
}
function quote(settings, groupSize, campfire) {
    const guestsTotal = Number(settings.pricePerPerson) * groupSize;
    const campfireTotal = campfire ? Number(settings.campfirePrice || 0) : 0;
    return { perPerson: Number(settings.pricePerPerson), guestsTotal, campfireTotal, total: guestsTotal + campfireTotal };
}

exports.getPublicPackage = async (req, res, next) => {
    try {
        const settings = await getSettings();
        res.json({
            success: true,
            data: {
                isActive: settings.isActive,
                pricePerPerson: settings.pricePerPerson,
                maxGuestsPerBooking: settings.maxGuestsPerBooking,
                campfireAvailable: settings.campfireAvailable,
                campfirePrice: settings.campfirePrice
            }
        });
    } catch (error) { next(error); }
};

exports.checkAvailability = async (req, res, next) => {
    try {
        const date = parseDay(req.query.date);
        const groupSize = Number(req.query.groupSize);
        if (!date) return fail(res, 400, "Select a valid check-in date.");
        const today = new Date(); today.setUTCHours(0,0,0,0);
        if (date < today) return fail(res, 400, "Check-in date cannot be in the past.");
        if (!Number.isInteger(groupSize) || groupSize < 1) return fail(res, 400, "Enter a valid group size.");
        const settings = await getSettings();
        if (!settings.isActive) return fail(res, 409, "Group adventure bookings are currently unavailable.");
        if (groupSize > settings.maxGuestsPerBooking) return fail(res, 400, `This package accepts up to ${settings.maxGuestsPerBooking} guests per booking.`);
        const capacity = await capacityFor(date, dateEnd(date), settings);
        const available = capacity.accommodationRemaining >= groupSize && capacity.jeepRemaining >= groupSize;
        res.json({ success: true, data: { available, ...capacity, groupSize, date: req.query.date } });
    } catch (error) { next(error); }
};

exports.createPaymentOrder = async (req, res, next) => {
    try {
        const date = parseDay(req.body?.date);
        const groupSize = Number(req.body?.groupSize);
        const campfire = Boolean(req.body?.campfire);
        if (!date) return fail(res, 400, "Select a valid check-in date.");
        const today = new Date(); today.setUTCHours(0,0,0,0);
        if (date < today) return fail(res, 400, "Check-in date cannot be in the past.");
        if (!Number.isInteger(groupSize) || groupSize < 1) return fail(res, 400, "Enter a valid group size.");
        const settings = await getSettings();
        if (!settings.isActive) return fail(res, 409, "Group adventure bookings are currently unavailable.");
        if (groupSize > settings.maxGuestsPerBooking) return fail(res, 400, `This package accepts up to ${settings.maxGuestsPerBooking} guests per booking.`);
        if (campfire && !settings.campfireAvailable) return fail(res, 400, "Campfire is not currently available as an add-on.");
        const capacity = await capacityFor(date, dateEnd(date), settings);
        if (capacity.accommodationRemaining < groupSize || capacity.jeepRemaining < groupSize) {
            return fail(res, 409, "There is not enough accommodation or jeep safari capacity for this group on that date.");
        }
        const pricing = quote(settings, groupSize, campfire);
        const amount = Math.round(pricing.total * 100);
        if (!Number.isSafeInteger(amount) || amount < 100) return fail(res, 400, "Invalid booking amount.");
        const order = await razorpay("/orders", "POST", {
            amount, currency: "INR",
            receipt: `VAG${Date.now()}${crypto.randomBytes(3).toString("hex")}`.slice(0, 40),
            notes: {
                purpose: "Vanavass Special Group Adventure Package",
                date: req.body.date,
                groupSize: String(groupSize),
                campfire: String(Boolean(campfire)),
                pricePerPerson: String(pricing.perPerson),
                campfireTotal: String(pricing.campfireTotal)
            }
        });
        res.status(201).json({ success: true, data: { orderId: order.id, amount: order.amount, currency: order.currency, keyId: config().keyId, pricing } });
    } catch (error) { next(error); }
};

exports.confirmBooking = async (req, res, next) => {
    try {
        const { date: dateValue, groupSize: rawSize, campfire = false, contact = {}, requests = "", razorpayPayment = {} } = req.body || {};
        const date = parseDay(dateValue);
        const groupSize = Number(rawSize);
        if (!date || !Number.isInteger(groupSize) || groupSize < 1) return fail(res, 400, "Booking date or group size is invalid.");
        const name = String(contact.name || "").trim();
        const email = String(contact.email || "").trim().toLowerCase();
        const phone = String(contact.phone || "").trim();
        if (!name || name.length > 120) return fail(res, 400, "Enter the booking contact name.");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, "Enter a valid email address.");
        if (!/^[+()\d\s.-]{7,20}$/.test(phone)) return fail(res, 400, "Enter a valid phone number.");
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = razorpayPayment;
        const { keySecret } = config();
        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !keySecret) {
            return fail(res, 400, "A verified Razorpay payment is required to confirm this booking.");
        }
        const expected = hmac(`${razorpay_order_id}|${razorpay_payment_id}`, keySecret);
        if (!safeEqual(expected, razorpay_signature)) return fail(res, 400, "Payment signature verification failed.");
        const payment = await razorpay(`/payments/${encodeURIComponent(razorpay_payment_id)}`, "GET");
        if (payment.order_id !== razorpay_order_id || payment.status !== "captured") {
            return fail(res, 400, "Razorpay payment has not been successfully captured.");
        }
        const orderDetails = await razorpay(`/orders/${encodeURIComponent(razorpay_order_id)}`, "GET");
        const notes = orderDetails.notes || {};
        if (payment.order_id !== razorpay_order_id || notes.purpose !== "Vanavass Special Group Adventure Package" ||
            notes.date !== dateValue || Number(notes.groupSize) !== groupSize || String(notes.campfire) !== String(Boolean(campfire))) {
            return fail(res, 400, "The payment order does not match this package booking.");
        }
        const perPerson = Number(notes.pricePerPerson);
        const campfireTotal = Number(notes.campfireTotal || 0);
        if (!Number.isFinite(perPerson) || perPerson < 2700 || perPerson > 3200 || !Number.isFinite(campfireTotal) || campfireTotal < 0) {
            return fail(res, 400, "The package payment details are invalid.");
        }
        const pricing = { perPerson, guestsTotal: perPerson * groupSize, campfireTotal, total: perPerson * groupSize + campfireTotal };
        if (Number(orderDetails.amount) !== Math.round(pricing.total * 100) || Number(payment.amount) !== Math.round(pricing.total * 100) || payment.currency !== "INR") {
            return fail(res, 400, "The verified payment amount does not match this package booking.");
        }
        const settings = await getSettings();
        const today = new Date(); today.setUTCHours(0,0,0,0);
        if (date < today) return fail(res, 400, "Check-in date cannot be in the past.");
        const capacity = await capacityFor(date, dateEnd(date), settings);
        if (capacity.accommodationRemaining < groupSize || capacity.jeepRemaining < groupSize) {
            return fail(res, 409, "This date has just sold out. Please contact the resort with your Razorpay payment reference.");
        }
        const booking = await GroupAdventureBooking.create({
            bookingReference: `VAG-${new Date().getFullYear()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
            checkIn: date, checkOut: dateEnd(date), groupSize,
            contact: { name, email, phone },
            requests: String(requests || "").trim().slice(0, 1000),
            campfire: Boolean(campfire),
            pricing,
            payment: { status: "paid", method: "razorpay", razorpayOrderId: razorpay_order_id, razorpayPaymentId: razorpay_payment_id, razorpaySignature: razorpay_signature, paidAt: new Date() },
            status: "confirmed"
        });
        res.status(201).json({ success: true, message: "Your group adventure booking is confirmed.", data: booking });
    } catch (error) { next(error); }
};

exports.getAdminSettings = async (req, res, next) => {
    try { res.json({ success: true, data: await getSettings() }); }
    catch (error) { next(error); }
};
exports.updateAdminSettings = async (req, res, next) => {
    try {
        const body = req.body || {};
        const pricePerPerson = Number(body.pricePerPerson);
        const accommodationCapacity = Number(body.accommodationCapacity);
        const jeepCapacity = Number(body.jeepCapacity);
        const maxGuestsPerBooking = Number(body.maxGuestsPerBooking);
        const campfirePrice = Number(body.campfirePrice || 0);
        if (!Number.isFinite(pricePerPerson) || pricePerPerson < 2700 || pricePerPerson > 3200) return fail(res, 400, "Per-person package price must be between ₹2,700 and ₹3,200.");
        if (![accommodationCapacity, jeepCapacity, maxGuestsPerBooking].every(Number.isInteger) || accommodationCapacity < 1 || jeepCapacity < 1 || maxGuestsPerBooking < 1 || maxGuestsPerBooking > 100) return fail(res, 400, "Enter valid accommodation, jeep and maximum group capacities.");
        if (!Number.isFinite(campfirePrice) || campfirePrice < 0) return fail(res, 400, "Campfire price must be zero or more.");
        const settings = await GroupAdventureSettings.findOneAndUpdate(
            { key: "default" },
            { $set: { isActive: Boolean(body.isActive), pricePerPerson, accommodationCapacity, jeepCapacity, maxGuestsPerBooking, campfireAvailable: Boolean(body.campfireAvailable), campfirePrice } },
            { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
        );
        res.json({ success: true, message: "Group adventure package settings saved.", data: settings });
    } catch (error) { next(error); }
};
exports.listAdminBookings = async (req, res, next) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const filter = {};
        if (["confirmed", "cancelled", "completed"].includes(req.query.status)) filter.status = req.query.status;
        const [items, total] = await Promise.all([
            GroupAdventureBooking.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            GroupAdventureBooking.countDocuments(filter)
        ]);
        res.json({ success: true, data: { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
    } catch (error) { next(error); }
};
exports.updateAdminBookingStatus = async (req, res, next) => {
    try {
        const { status } = req.body || {};
        if (!["confirmed", "cancelled", "completed"].includes(status)) return fail(res, 400, "Invalid package booking status.");
        const booking = await GroupAdventureBooking.findByIdAndUpdate(req.params.id, { $set: { status } }, { new: true, runValidators: true });
        if (!booking) return fail(res, 404, "Group adventure booking not found.");
        res.json({ success: true, data: booking, message: "Package booking status updated." });
    } catch (error) { next(error); }
};


exports.createAdminBooking = async (req, res, next) => {
  try {
    const b=req.body||{}, name=String(b.name||"").trim(), email=String(b.email||"").trim().toLowerCase(), phone=String(b.phone||"").trim();
    const dateValue=typeof b.checkIn==="string" && /^\d{4}-\d{2}-\d{2}$/.test(b.checkIn) ? new Date(`${b.checkIn}T00:00:00.000Z`) : null;
    const groupSize=Number(b.groupSize);
    if(!dateValue || Number.isNaN(dateValue.getTime()) || dateValue.toISOString().slice(0,10)!==b.checkIn || !name || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || !/^[+()\d\s.-]{7,20}$/.test(phone) || !Number.isInteger(groupSize)||groupSize<1) return fail(res,400,"Enter valid date, customer details and group size.");
    const today=new Date(); today.setUTCHours(0,0,0,0); if(dateValue<today) return fail(res,400,"Check-in date cannot be in the past.");
    const settings=await getSettings(); if(!settings.isActive) return fail(res,409,"Group Adventure bookings are currently disabled.");
    if(groupSize>settings.maxGuestsPerBooking) return fail(res,400,`Maximum group size is ${settings.maxGuestsPerBooking}.`);
    const capacity=await capacityFor(dateValue,dateEnd(dateValue),settings); if(capacity.accommodationRemaining<groupSize || capacity.jeepRemaining<groupSize) return fail(res,409,"Not enough accommodation or jeep safari capacity for this date.");
    const campfire=Boolean(b.campfire); if(campfire && !settings.campfireAvailable) return fail(res,400,"Campfire add-on is not currently available.");
    const perPerson=Number(settings.pricePerPerson), campfireTotal=campfire?Number(settings.campfirePrice||0):0;
    const booking=await GroupAdventureBooking.create({bookingReference:`VAG-${new Date().getFullYear()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,checkIn:dateValue,checkOut:dateEnd(dateValue),groupSize,contact:{name,email,phone},requests:String(b.requests||"").trim().slice(0,1000),campfire,pricing:{perPerson,guestsTotal:perPerson*groupSize,campfireTotal,total:perPerson*groupSize+campfireTotal},payment:{status:"paid",method:"admin_manual",razorpayOrderId:"",razorpayPaymentId:"",razorpaySignature:"",paidAt:new Date()},status:b.status==="confirmed"?"confirmed":"confirmed"});
    res.status(201).json({success:true,message:"Group Adventure booking created from admin panel.",data:booking});
  } catch(err){next(err);}
};


exports.updateAdminBooking = async (req,res,next) => {
  try {
    const b=req.body||{}, booking=await GroupAdventureBooking.findById(req.params.id);
    if(!booking) return fail(res,404,"Group Adventure booking not found.");
    if(booking.payment?.status==="paid" && booking.payment?.method!=="admin_manual") return fail(res,409,"Paid online bookings cannot be edited. Please handle payment adjustments separately.");
    const name=String(b.name||"").trim(), email=String(b.email||"").trim().toLowerCase(), phone=String(b.phone||"").trim();
    const dateValue=typeof b.checkIn==="string"&&/^\\d{4}-\\d{2}-\\d{2}$/.test(b.checkIn)?new Date(`${b.checkIn}T00:00:00.000Z`):null;
    const groupSize=Number(b.groupSize);
    if(!dateValue||Number.isNaN(dateValue.getTime())||dateValue.toISOString().slice(0,10)!==b.checkIn||!name||(email&&!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))||!/^[+()\\d\\s.-]{7,20}$/.test(phone)||!Number.isInteger(groupSize)||groupSize<1) return fail(res,400,"Enter valid date, customer name, mobile number and group size.");
    const today=new Date(); today.setUTCHours(0,0,0,0); if(dateValue<today) return fail(res,400,"Check-in date cannot be in the past.");
    const settings=await getSettings(); if(groupSize>settings.maxGuestsPerBooking) return fail(res,400,`Maximum group size is ${settings.maxGuestsPerBooking}.`);
    const capacity=await capacityFor(dateValue,dateEnd(dateValue),settings,booking._id);
    if(capacity.accommodationRemaining<groupSize||capacity.jeepRemaining<groupSize) return fail(res,409,"Not enough accommodation or jeep safari capacity for this date.");
    const campfire=Boolean(b.campfire); if(campfire&&!settings.campfireAvailable) return fail(res,400,"Campfire add-on is not currently available.");
    const perPerson=Number(settings.pricePerPerson), campfireTotal=campfire?Number(settings.campfirePrice||0):0;
    booking.checkIn=dateValue; booking.checkOut=dateEnd(dateValue); booking.groupSize=groupSize;
    booking.contact={...(booking.contact||{}),name,email,phone};
    booking.requests=String(b.requests||"").trim().slice(0,1000); booking.campfire=campfire;
    booking.pricing={perPerson,guestsTotal:perPerson*groupSize,campfireTotal,total:perPerson*groupSize+campfireTotal};
    await booking.save();
    res.json({success:true,message:"Group Adventure booking updated.",data:booking});
  } catch(err){next(err);}
};
