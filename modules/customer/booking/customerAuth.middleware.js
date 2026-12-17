const jwt = require("jsonwebtoken");
const config = require("../../../config/default");

module.exports = (req, res, next) => {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({
    success: false,
    message: "Please sign in to continue."
  });
  try {
    const decoded = jwt.verify(token, config.jwt_secret);
    if (decoded.role !== "customer" || !decoded.phone) return res.status(403).json({
      success: false,
      message: "Customer access only."
    });
    req.customer = decoded;
    next();
  } catch {
    return res.status(401).json({
      success: false,
      message: "Your session expired. Please sign in again."
    });
  }
};