const mongoose = require('mongoose');
const config = require("./default");
const logger = require('../logger');

const connectDB = async () => {
    await mongoose.connect(config.db_url)
        .then(() => {
            logger.info('DB Connected')
        })
        .catch((err) => {
            logger.error(err)
        })
}

module.exports = connectDB;