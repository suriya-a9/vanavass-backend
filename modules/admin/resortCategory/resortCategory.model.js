const mongoose = require("mongoose");

const resortCategorySchema = new mongoose.Schema({
    name: {
        type: String,
        required: [true, "Category name is required"],
        trim: true
    },
    slug: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true
    },
    description: {
        type: String,
        trim: true,
        default: ""
    },
    image: {
        type: String,
        default: ""
    },
    sortOrder: {
        type: Number,
        default: 0
    },
    isActive: {
        type: Boolean,
        default: true
    }
}, { timestamps: true });

const ResortCategory = mongoose.model("ResortCategory", resortCategorySchema);

module.exports = ResortCategory;