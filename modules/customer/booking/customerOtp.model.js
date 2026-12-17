const mongoose = require("mongoose");

const customerOtpSchema = new mongoose.Schema({
  phone: {
    type: String,
    required: true,
    index: true
  },
  codeHash: {
    type: String,
    required: true
  },
  expiresAt: {
    type: Date,
    required: true,
    expires: 0
  },
  attempts: {
    type: Number,
    default: 0
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
});

module.exports = mongoose.model("CustomerOtp", customerOtpSchema);