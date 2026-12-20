const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const config = require("../../../config/default");
const Customer = require("./customer.model");
const CustomerOtp = require("./customerOtp.model");
const Booking = require("./booking.model");
const { GroupAdventureBooking } = require("../groupAdventure/groupAdventure.model");

const fail = (res, status, message) => res.status(status).json({
  success: false,
  message
});
const normalizePhone = (value) => {
  const raw = String(value || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  return raw.startsWith("+") ? `+${digits}` : digits.length === 10 ? `+91${digits}` : `+${digits}`;
};
const hash = (code) => crypto.createHash("sha256").update(`${code}:${process.env.OTP_SECRET || config.jwt_secret}`).digest("hex");
const phoneMatch = (phone) => {
  const digits = phone.replace(/\D/g, "");
  const flexible = digits.split("").map(ch => `${ch}[\\s().+-]*`).join("");
  const variants = [phone, phone.replace(/^\+91/, ""), new RegExp(flexible)];
  return {
    "guest.phone": {
      $in: variants
    }
  };
};

async function sendSms(phone, code) {
  const {
    TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN,
    TWILIO_FROM_NUMBER
  } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) {
    const err = new Error("SMS login is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER.");
    err.status = 503;
    throw err;
  }
  const body = new URLSearchParams({
    To: phone,
    From: TWILIO_FROM_NUMBER,
    Body: `Your Vanavass login code is ${code}. It expires in 5 minutes.`
  });
  const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64");
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body,
  });
  if (!response.ok) throw new Error("Unable to send verification SMS. Please try again.");
}


exports.loginWithPhone = async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) return fail(res, 400, "Enter a valid mobile number.");

    const bookings = await Booking.find(phoneMatch(phone))
      .populate("room", "title images roomSize maxGuests")
      .sort({
        createdAt: -1
      }).lean();

    const latestLead = bookings[0]?.guest || {};
    const nameParts = String(latestLead.name || "").trim().split(/\s+/);
    const customer = await Customer.findOneAndUpdate({
      phone
    }, {
      $set: {
        lastLoginAt: new Date()
      },
      $setOnInsert: {
        phone,
        firstName: nameParts[0] || "",
        lastName: nameParts.slice(1).join(" "),
        email: latestLead.email || ""
      }
    }, {
      new: true,
      upsert: true
    });

    const token = jwt.sign({
      id: String(customer._id),
      role: "customer",
      phone
    },
      config.jwt_secret, {
      expiresIn: "30d"
    }
    );

    return res.json({
      success: true,
      message: bookings.length ? "Signed in successfully." : "No booking yet.",
      data: {
        token,
        customer,
        bookings
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.requestOtp = async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) return fail(res, 400, "Enter a valid mobile number with country code.");
    const recent = await CustomerOtp.findOne({
      phone,
      createdAt: {
        $gt: new Date(Date.now() - 60_000)
      }
    });
    if (recent) return fail(res, 429, "Please wait one minute before requesting another code.");
    const code = String(crypto.randomInt(100000, 1000000));
    await CustomerOtp.deleteMany({
      phone
    });
    await CustomerOtp.create({
      phone,
      codeHash: hash(code),
      expiresAt: new Date(Date.now() + 5 * 60_000)
    });
    await sendSms(phone, code);
    res.json({
      success: true,
      message: "Verification code sent."
    });
  } catch (err) {
    next(err);
  }
};

exports.verifyOtp = async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body?.phone);
    const code = String(req.body?.code || "").trim();
    if (!phone || !/^\d{6}$/.test(code)) return fail(res, 400, "Enter your mobile number and six-digit verification code.");
    const otp = await CustomerOtp.findOne({
      phone
    }).sort({
      createdAt: -1
    });
    if (!otp || otp.expiresAt < new Date() || otp.attempts >= 5) return fail(res, 400, "Code expired. Request a new code.");
    if (otp.codeHash !== hash(code)) {
      otp.attempts += 1;
      await otp.save();
      return fail(res, 400, "Incorrect verification code.");
    }
    await CustomerOtp.deleteMany({
      phone
    });
    const bookings = await Booking.find(phoneMatch(phone))
      .populate("room", "title images roomSize maxGuests")
      .sort({
        createdAt: -1
      }).lean();
    const latestLead = bookings[0]?.guest || {};
    const nameParts = String(latestLead.name || "").trim().split(/\s+/);
    const customer = await Customer.findOneAndUpdate({
      phone
    }, {
      $set: {
        lastLoginAt: new Date()
      },
      $setOnInsert: {
        phone,
        firstName: nameParts[0] || "",
        lastName: nameParts.slice(1).join(" "),
        email: latestLead.email || ""
      },
    }, {
      new: true,
      upsert: true
    });
    const token = jwt.sign({
      id: String(customer._id),
      role: "customer",
      phone
    }, config.jwt_secret, {
      expiresIn: "30d"
    });
    res.json({
      success: true,
      data: {
        token,
        customer,
        bookings
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.getMe = async (req, res, next) => {
  try {
    const customer = await Customer.findById(req.customer.id).select("firstName lastName email phone createdAt");
    if (!customer) return fail(res, 404, "Customer account not found.");
    res.json({
      success: true,
      data: customer
    });
  } catch (err) {
    next(err);
  }
};

exports.updateMe = async (req, res, next) => {
  try {
    const firstName = String(req.body?.firstName || "").trim();
    const lastName = String(req.body?.lastName || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!firstName || !lastName) return fail(res, 400, "First name and last name are required.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, "Enter a valid email address.");
    const customer = await Customer.findByIdAndUpdate(req.customer.id, {
      $set: {
        firstName,
        lastName,
        email
      }
    }, {
      new: true
    }).select("firstName lastName email phone createdAt");
    res.json({
      success: true,
      message: "Account details updated.",
      data: customer
    });
  } catch (err) {
    next(err);
  }
};

const groupAdventurePhoneMatch = (phone) => {
  const digits = String(phone || "").replace(/\D/g, "");
  const localDigits = digits.length > 10 ? digits.slice(-10) : digits;
  const variants = [...new Set([String(phone || ""), digits, localDigits, `+91${localDigits}`, `91${localDigits}`].filter(Boolean))];
  const flexiblePattern = (value) => new RegExp(value.split("").map((ch) => `${ch}[\\s().+-]*`).join(""));
  return { "contact.phone": { $in: [...variants, flexiblePattern(digits), flexiblePattern(localDigits)] } };
};

exports.getMyBookings = async (req, res, next) => {
  try {
    const phone = req.customer.phone;
    const [roomBookings, groupBookings] = await Promise.all([
      Booking.find(phoneMatch(phone))
        .populate("room", "title images roomSize maxGuests")
        .sort({ checkIn: -1, createdAt: -1 }).lean(),
      GroupAdventureBooking.find(groupAdventurePhoneMatch(phone))
        .sort({ checkIn: -1, createdAt: -1 }).lean()
    ]);

    // Normalize both booking types into one account-page collection while retaining
    // their original fields and payment structures for type-specific rendering.
    const bookings = [
      ...roomBookings.map((booking) => ({ ...booking, bookingType: "room" })),
      ...groupBookings.map((booking) => ({ ...booking, bookingType: "group_adventure" }))
    ].sort((a, b) => new Date(b.checkIn || b.createdAt) - new Date(a.checkIn || a.createdAt));

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const upcoming = bookings.filter((booking) =>
      booking.status !== "cancelled" && new Date(booking.checkOut) >= today
    );
    const previous = bookings.filter((booking) =>
      booking.status === "completed" || new Date(booking.checkOut) < today
    );

    res.json({ success: true, data: { bookings, upcoming, previous } });
  } catch (err) {
    next(err);
  }
};