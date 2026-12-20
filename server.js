require('dotenv').config();

const express = require('express');
const path = require("path");
const app = express();
const config = require("./config/default");
const logger = require("./logger");
const connectDb = require("./config/db");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const adminAuthRouter = require("./modules/admin/auth/adminAuth.routes");
const resortCategoryRouter = require("./modules/admin/resortCategory/resortCategory.routes");
const roomRouter = require("./modules/admin/room/room.routes");
const availabilityRouter = require("./modules/customer/availability/availability.routes");
const bookingRouter = require("./modules/customer/booking/booking.routes");
const customerAuthRouter = require("./modules/customer/booking/customerAuth.routes");
const contactRouter = require("./modules/admin/contact/contact.routes");
const adminDashboardRouter = require("./modules/admin/dashboard/dashboard.routes");
const groupAdventureRouter = require("./modules/customer/groupAdventure/groupAdventure.routes");

app.use(cors());
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.set("trust proxy", 1);

// Razorpay webhook signature verification requires the exact raw request body.
app.use("/api/booking/webhook/razorpay", express.raw({ type: "application/json" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1000,
    message: "Request limit reached. Please try again later.",
});

connectDb();

app.use("/uploads", express.static(path.join(__dirname, "uploads")));

app.use("/api", limiter);

app.use("/api/adminAuth", adminAuthRouter);
app.use("/api/resortCategory", resortCategoryRouter);
app.use("/api/room", roomRouter);
app.use("/api/availability", availabilityRouter);
app.use("/api/booking", bookingRouter);
app.use("/api/customerAuth", customerAuthRouter);
app.use("/api/contact", contactRouter);
app.use("/api/admin/dashboard", adminDashboardRouter);
app.use("/api/group-adventure", groupAdventureRouter);

app.use((err, req, res, next) => {
    logger.error(err.stack);
    let status = err.status || 500;
    let message = err.message || "internal server error";

    if (err.name === "ValidationError") {
        status = 400;
        message = Object.values(err.errors).map((e) => e.message).join(", ");
    } else if (err.name === "CastError") {
        status = 400;
        message = `Invalid value for ${err.path}`;
    } else if (err.code === 11000) {
        status = 409;
        message = "Duplicate value";
    } else if (err.name === "MulterError") {
        status = 400;
    }

    res.status(status).json({ success: false, message });
});

const PORT = config.port
app.listen(PORT, () => {
    logger.info(`Server running on ${PORT}`);
});