require('dotenv').config();

const config = {
    port: process.env.PORT,
    db_url: process.env.MONGODB_URI,
    node_env: process.env.NODE_ENV,
    jwt_secret: process.env.JWT_SECRET
}

module.exports = config;