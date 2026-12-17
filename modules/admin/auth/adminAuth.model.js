const mongoose = require("mongoose");

const adminAuthModule = new mongoose.Schema({
    name: {
        type: String,
        required: true
    },
    email: {
        type: String,
        required: true
    },
    password: {
        type: String,
        required: true
    }
}, { timestamps: true });

const AdminAuth = mongoose.model("AdminAuth", adminAuthModule);

module.exports = AdminAuth;