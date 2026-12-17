const jwt = require("jsonwebtoken");
const config = require('../config/default');

module.exports = function (req, res, next) {
    const authHeader = req.headers["authorization"];
    if (!authHeader) {
        return res.status(400).json({
            message: "no headers",
        });
    }
    const token = authHeader.split(" ")[1];
    if (!token) {
        return res.status(400).json({
            message: "no token",
        });
    }
    jwt.verify(token, config.jwt_secret, (err, decoded) => {
        if (err) {
            return res
                .status(401)
                .json({ message: "Invalid or expired token", error: err.message });
        }
        req.user = decoded;
        next();
    });
};