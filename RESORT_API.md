# Resort Categories & Rooms API

Base URL: `http://localhost:<PORT>/api`  ·  Admin routes need `Authorization: Bearer <token>` (from `POST /adminAuth/login`).
Images are uploaded as multipart files and returned as `/uploads/<file>` (prefix with the backend URL to display them).
All responses look like `{ success, message?, data?, pagination? }`; errors return `{ success: false, message }`.

## 1. Resort categories  (`/api/resortCategory`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/` | public | Active categories (sorted by `sortOrder`) |
| GET | `/:idOrSlug` | public | One active category |
| GET | `/admin/list` | admin | All categories + `roomCount` |
| POST | `/` | admin | Create (JSON or multipart with optional `image`) |
| PUT | `/:id` | admin | Update any field / replace `image` |
| DELETE | `/:id` | admin | Delete (409 while rooms still use it) |

Fields: `name` (required, unique, case-insensitive), `description`, `sortOrder`, `isActive`, `image`. `slug` is generated.

```json
POST /api/resortCategory
{ "name": "Cabins", "description": "Wooden cabins in the hills", "sortOrder": 2 }
```

## 2. Rooms  (`/api/room`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/` | public | Active rooms in active categories (filters below) |
| GET | `/:idOrSlug` | public | Room detail |
| GET | `/admin/list` | admin | All rooms (`?status=active\|inactive`) |
| GET | `/admin/:idOrSlug` | admin | Any room |
| POST | `/` | admin | **Create a room for a category** (`category` = category id) |
| PUT | `/:id` | admin | Partial update (nested groups are merged) |
| DELETE | `/:id` | admin | Delete room + its image files |

List filters: `category` (id or slug), `guests`, `minPrice`, `maxPrice`, `search`, `sort` (`price_asc` `price_desc` `newest`), `page`, `limit` (max 50).

### Room fields (mapped to the property page)

| Group | Field | Example |
|---|---|---|
| Basic | `category` *(required)*, `title` *(required)*, `stayType`, `shortDescription`, `description` | "Premium Mud House Stay", "Private Room in a Resort" |
| Layout | `floor`, `view`, `roomSize` (sq ft), `bedrooms`, `beds: [{type,count}]`, `extraBed {available,details}`, `bathroom {attached,details}` | "Ground Floor", "Countryside View", `[{"type":"King Bed","count":1}]` |
| Guests | `maxGuests` *(required)*, `baseOccupancy`, `extraGuestCharge` | 3, 2, 500 |
| Amenities | `amenities: [String]`, `rules: [String]`, `checkInTime`, `checkOutTime` | ["Hot & Cold Water","Towels"] |
| Price | `price {original, perNight *(required)*, taxesAndFees, currency}` | `{"original":3000,"perNight":2682,"taxesAndFees":300}` |
| Meals | `meals {available, details, cuisines[]}` | "Meals available at extra charges" |
| Cancellation | `cancellationPolicy {freeCancellation, freeCancellationBeforeHours, details}` | `{"freeCancellation":true,"freeCancellationBeforeHours":48}` |
| Other | `images` (files, max 10), `totalRooms`, `sortOrder`, `isActive` | |

Response also includes computed `totalPerNight` (perNight + taxesAndFees) and `discountPercent`.

### Create room (JSON, no photos)
```json
POST /api/room
{
  "category": "<category _id>",
  "title": "Premium Mud House Stay",
  "stayType": "Private Room in a Resort",
  "description": "Eco-friendly stay with rustic charm and modern comforts.",
  "floor": "Ground Floor", "view": "Countryside View", "roomSize": 160, "bedrooms": 1,
  "beds": [{ "type": "King Bed", "count": 1 }],
  "extraBed": { "available": true, "details": "Extra 1 Mattress available" },
  "bathroom": { "attached": true, "details": "Attached Bathroom" },
  "maxGuests": 3, "baseOccupancy": 2,
  "amenities": ["Hot & Cold Water", "Toiletries", "Towels", "Cupboards with Locks", "Closet", "Chair"],
  "price": { "original": 3000, "perNight": 2682, "taxesAndFees": 300 },
  "meals": { "available": true, "details": "Meals available at extra charges", "cuisines": ["North Indian", "Local"] },
  "cancellationPolicy": { "freeCancellation": true, "freeCancellationBeforeHours": 48 },
  "checkInTime": "12:00 PM", "checkOutTime": "10:00 AM",
  "rules": ["Pets not allowed", "Smoking within the premises is not allowed"],
  "totalRooms": 4
}
```

### Create room with photos (multipart/form-data)
Send the same fields; objects and arrays go in as JSON strings, photos in the repeated `images` field:
```
category=<id>  title=Premium Room  maxGuests=3
price={"original":3500,"perNight":3000,"taxesAndFees":250}
beds=[{"type":"Queen Bed","count":1}]   amenities=["Wi-Fi","Towels"]
images=@a.jpg  images=@b.jpg
```

### Update room images
`PUT /api/room/:id` appends any new `images` files. Send `keepImages=["/uploads/a.png"]` (JSON array) to choose which
existing photos stay; the others are deleted. Omit `keepImages` to keep them all.

## 3. Availability  (`/api/availability`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/` | public | Rooms with live availability and a price quote for a stay |

Query: `arrive` and `depart` (`YYYY-MM-DD`, required), `adults` (default 2), `children` (default 0), `rooms` (units wanted, default 1), `category` (id or slug, optional).

Rules: departure must be after arrival, arrival cannot be in the past, max 30 nights. Active rooms in active categories are always returned; each has an `availability` block so the UI can grey out rooms that cannot be booked.

* `availableUnits` = `totalRooms` minus the most units held on any single night of the stay by bookings with status `pending` or `confirmed` (check-out day is free).
* `availability.reason` is `capacity` (too many guests for the requested rooms), `sold_out` or `insufficient_units`, with a readable `message`. `null` means bookable.
* `pricing`: `roomTotal` (perNight x nights x rooms), `extraGuestTotal` (guests above `baseOccupancy` x `extraGuestCharge` per night), `taxesAndFees` (per night x nights x rooms) and `total`.
* `rates`: bookable rate plans for the room, each with `name`, `description`, `meals`, `cancellation {free, text}` and `perNight`.

```json
GET /api/availability?arrive=2026-12-25&depart=2026-12-26&adults=2&children=0
{ "success": true,
  "data": { "search": { "arrive": "2026-12-25", "depart": "2026-12-26", "nights": 1, "adults": 2, "children": 0, "guests": 2, "rooms": 1 },
            "rooms": [ { "...room fields", "availability": { "available": true, "availableUnits": 4, "reason": null, "message": "" },
                         "pricing": { "nights": 1, "units": 1, "perNight": 2682, "roomTotal": 2682, "extraGuestTotal": 0, "taxesAndFees": 300, "total": 2982 },
                         "rates": [ { "code": "best-available", "name": "Best Available Rate", "cancellation": { "free": true, "text": "Free cancellation up to 48 hours before check-in" } } ] } ] } }
```

Bookings live in `modules/customer/booking/booking.model.js` (`room`, `checkIn`, `checkOut`, `units`, `adults`, `children`, `guest`, `totalAmount`, `status`). Endpoints that create bookings are not part of this module yet, so until bookings exist every room shows its full `totalRooms`.

## Notes
* Public endpoints only return active rooms whose category is active.
* A category cannot be deleted while it still has rooms.
* Run `npm install` (adds `multer`, which `middleware/fileUpload.js` already required).


## 4. Bookings (`/api/booking`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/` | public | Create a pending booking request |
| GET | `/admin/list?page=1&limit=20&status=pending&search=` | admin | Search and paginate bookings |
| PATCH | `/admin/:id/status` | admin | Change status to pending, confirmed, cancelled or completed |

Create booking request:
```json
{
  "room": "<room _id>",
  "arrive": "2026-12-25",
  "depart": "2026-12-27",
  "adults": 2,
  "children": 1,
  "units": 1,
  "guest": {
    "email": "lead@example.com",
    "phone": "+91 9876543210",
    "specialRequests": "Late arrival"
  },
  "guests": [
    { "name": "Lead Guest", "age": 34, "gender": "male", "type": "adult" },
    { "name": "Second Adult", "age": 31, "gender": "female", "type": "adult" },
    { "name": "Child", "age": 8, "gender": "prefer_not_to_say", "type": "child" }
  ],
  "paymentMethod": "upi"
}
```
The API validates dates, room capacity, all guest records, adult/child totals, email and phone. It calculates price from the room's current server-side price and checks overlapping pending/confirmed bookings before creating a pending request. Payment selection is only a recorded preference; this API does not charge a card, verify UPI, or integrate a payment gateway. Admin booking list response is `{ success, data: { items, pagination } }`.
