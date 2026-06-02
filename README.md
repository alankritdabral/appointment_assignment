# Clinic Appointment Scheduler

This is option 2 from the intern assignment: a lightweight medical clinic appointment scheduler with fixed one-hour slots for one clinic day.

## Run

```bash
npm start
```

Open `http://localhost:3000`.

The app has no external dependencies and requires Node.js 18 or newer.

## Features

- Shows a fixed set of one-hour appointment slots for a single day.
- Clearly separates available and booked slots.
- Displays the booking form only after an available slot is selected.
- Validates patient name, email, phone, appointment reason, and slot id.
- Updates the interface immediately after booking without a page refresh.
- Handles race conditions with a serialized booking queue on the backend.
- Persists bookings in `data/bookings.json` using an atomic temp-file rename.
- Returns `409 Conflict` if a slot becomes unavailable during booking.

## API

### `GET /api/slots`

Returns the clinic date and all slots with booking status.

### `POST /api/bookings`

Creates a booking.

Request body:

```json
{
  "slotId": "09:00-10:00",
  "patientName": "Riya Sharma",
  "email": "riya@example.com",
  "phone": "+91 9876543210",
  "reason": "General consultation"
}
```

Responses:

- `201 Created` with the updated schedule.
- `422 Unprocessable Entity` for validation errors.
- `409 Conflict` when another patient already booked the selected slot.

## Concurrency Strategy

Booking writes run through a process-local promise queue. Each request reads the latest booking file inside the queue, checks whether the target slot is still free, then writes the new booking list with an atomic temp-file rename. This prevents two simultaneous requests in the same Node process from booking the same slot.

For a multi-instance deployment, the same rule should move into a database transaction with a unique constraint on `(clinicDate, slotId)`.
