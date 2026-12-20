const Booking = require("../../customer/booking/booking.model");
const Room = require("../room/room.model");
const Contact = require("../contact/contact.model");
const { GroupAdventureBooking } = require("../../customer/groupAdventure/groupAdventure.model");

exports.getDashboardOverview = async (req, res, next) => {
  try {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const nextWeek = new Date(today);
    nextWeek.setDate(nextWeek.getDate() + 7);
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const previousMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);

    const [bookingCounts, paidRevenue, thisMonthRevenue, previousMonthRevenue, uniqueGuests,
      roomStats, newContacts, contactCounts, upcomingArrivals, recentBookings, recentContacts,
      groupAdventureCounts, groupAdventureGuests, groupAdventureRevenue, recentGroupAdventureBookings, monthlyRevenue] = await Promise.all([
      Booking.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Booking.aggregate([
        { $match: { paymentStatus: "paid", status: { $ne: "cancelled" } } },
        { $group: { _id: null, total: { $sum: "$totalAmount" } } },
      ]),
      Booking.aggregate([
        { $match: { paymentStatus: "paid", status: { $ne: "cancelled" }, $expr: { $gte: [{ $ifNull: ["$payment.paidAt", "$createdAt"] }, monthStart] } } },
        { $group: { _id: null, total: { $sum: "$totalAmount" } } },
      ]),
      Booking.aggregate([
        { $match: { paymentStatus: "paid", status: { $ne: "cancelled" }, $expr: { $and: [{ $gte: [{ $ifNull: ["$payment.paidAt", "$createdAt"] }, previousMonthStart] }, { $lt: [{ $ifNull: ["$payment.paidAt", "$createdAt"] }, monthStart] }] } } },
        { $group: { _id: null, total: { $sum: "$totalAmount" } } },
      ]),
      Booking.aggregate([
        { $match: { status: { $ne: "cancelled" } } },
        { $group: { _id: { $cond: [{ $ne: [{ $ifNull: ["$guest.email", ""] }, ""] }, "$guest.email", { $cond: [{ $ne: [{ $ifNull: ["$guest.phone", ""] }, ""] }, "$guest.phone", "$_id"] }] } } },
        { $count: "total" },
      ]),
      Room.aggregate([{ $group: {
        _id: null,
        total: { $sum: 1 },
        active: { $sum: { $cond: ["$isActive", 1, 0] } },
        inactive: { $sum: { $cond: ["$isActive", 0, 1] } },
        units: { $sum: { $cond: ["$isActive", { $ifNull: ["$totalRooms", 0] }, 0] } },
      } }]),
      Contact.countDocuments({ status: "new" }),
      Contact.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Booking.find({ status: "confirmed", checkIn: { $gte: today, $lt: nextWeek } })
        .populate("room", "title").sort({ checkIn: 1 }).limit(6).lean(),
      Booking.find({ status: { $ne: "cancelled" } })
        .populate("room", "title").sort({ createdAt: -1 }).limit(6).lean(),
      Contact.find().sort({ createdAt: -1 }).limit(6).lean(),
      GroupAdventureBooking.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      GroupAdventureBooking.aggregate([
        { $match: { status: { $ne: "cancelled" } } },
        { $group: { _id: null, total: { $sum: "$groupSize" } } },
      ]),
      GroupAdventureBooking.aggregate([
        { $match: { "payment.status": "paid", status: { $ne: "cancelled" } } },
        { $group: { _id: null, total: { $sum: "$pricing.total" } } },
      ]),
      GroupAdventureBooking.find().sort({ createdAt: -1 }).limit(8).lean(),
      Booking.aggregate([
        { $match: { paymentStatus: "paid", status: { $ne: "cancelled" }, $expr: { $gte: [{ $ifNull: ["$payment.paidAt", "$createdAt"] }, sixMonthsAgo] } } },
        { $addFields: { _paidDate: { $ifNull: ["$payment.paidAt", "$createdAt"] } } },
        { $group: { _id: { year: { $year: "$_paidDate" }, month: { $month: "$_paidDate" } }, revenue: { $sum: "$totalAmount" }, bookings: { $sum: 1 } } },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),
    ]);

    const countMap = Object.fromEntries(bookingCounts.map((item) => [item._id, item.count]));
    const contactMap = Object.fromEntries(contactCounts.map((item) => [item._id, item.count]));
    const groupAdventureCountMap = Object.fromEntries(groupAdventureCounts.map((item) => [item._id, item.count]));
    const revenueMap = new Map(monthlyRevenue.map((item) => [`${item._id.year}-${item._id.month}`, item]));
    const monthly = [];
    for (let i = 0; i < 6; i += 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
      const item = revenueMap.get(`${date.getFullYear()}-${date.getMonth() + 1}`);
      monthly.push({ label: date.toLocaleDateString("en-IN", { month: "short" }), revenue: item?.revenue || 0, bookings: item?.bookings || 0 });
    }

    res.status(200).json({ success: true, data: {
      generatedAt: now,
      stats: {
        totalBookings: Object.values(countMap).reduce((sum, value) => sum + value, 0),
        confirmedBookings: countMap.confirmed || 0,
        pendingBookings: countMap.pending || 0,
        completedBookings: countMap.completed || 0,
        cancelledBookings: countMap.cancelled || 0,
        totalGuests: uniqueGuests[0]?.total || 0,
        totalRevenue: paidRevenue[0]?.total || 0,
        thisMonthRevenue: thisMonthRevenue[0]?.total || 0,
        previousMonthRevenue: previousMonthRevenue[0]?.total || 0,
        totalRooms: roomStats[0]?.total || 0,
        activeRooms: roomStats[0]?.active || 0,
        inactiveRooms: roomStats[0]?.inactive || 0,
        roomUnits: roomStats[0]?.units || 0,
        newContacts,
        totalContacts: Object.values(contactMap).reduce((sum, value) => sum + value, 0),
        upcomingArrivals: upcomingArrivals.length,
        groupAdventureBookings: Object.values(groupAdventureCountMap).reduce((sum, value) => sum + value, 0),
        confirmedGroupAdventureBookings: groupAdventureCountMap.confirmed || 0,
        completedGroupAdventureBookings: groupAdventureCountMap.completed || 0,
        cancelledGroupAdventureBookings: groupAdventureCountMap.cancelled || 0,
        groupAdventureGuests: groupAdventureGuests[0]?.total || 0,
        groupAdventureRevenue: groupAdventureRevenue[0]?.total || 0,
      },
      bookingStatuses: [
        { label: "Confirmed", value: countMap.confirmed || 0 },
        { label: "Pending", value: countMap.pending || 0 },
        { label: "Completed", value: countMap.completed || 0 },
        { label: "Cancelled", value: countMap.cancelled || 0 },
      ],
      contactStatuses: { new: contactMap.new || 0, read: contactMap.read || 0, replied: contactMap.replied || 0 },
      monthlyRevenue: monthly,
      recentBookings,
      recentContacts,
      upcomingArrivals,
      groupAdventureStatuses: [
        { label: "Confirmed", value: groupAdventureCountMap.confirmed || 0 },
        { label: "Completed", value: groupAdventureCountMap.completed || 0 },
        { label: "Cancelled", value: groupAdventureCountMap.cancelled || 0 },
      ],
      recentGroupAdventureBookings,
    } });
  } catch (error) { next(error); }
};
