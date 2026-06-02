const crypto = require("crypto");
const fs = require("fs/promises");
const http = require("http");
const path = require("path");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 3000);
const CLINIC_DATE = process.env.CLINIC_DATE || "2026-06-15";
const DATA_DIR = path.join(__dirname, "data");
const BOOKINGS_FILE = path.join(DATA_DIR, "bookings.json");
const PUBLIC_DIR = path.join(__dirname, "public");

const slots = [
  ["09:00", "10:00"],
  ["10:00", "11:00"],
  ["11:00", "12:00"],
  ["12:00", "13:00"],
  ["13:00", "14:00"],
  ["14:00", "15:00"],
  ["15:00", "16:00"],
  ["16:00", "17:00"]
].map(([start, end]) => ({
  id: `${start}-${end}`,
  start,
  end,
  label: `${toDisplayTime(start)} - ${toDisplayTime(end)}`
}));

let bookingQueue = Promise.resolve();

function withBookingLock(task) {
  const run = bookingQueue.then(task, task);
  bookingQueue = run.catch(() => {});
  return run;
}

async function ensureStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(BOOKINGS_FILE);
  } catch {
    await fs.writeFile(BOOKINGS_FILE, "[]\n", "utf8");
  }
}

async function readBookings() {
  await ensureStore();
  const raw = await fs.readFile(BOOKINGS_FILE, "utf8");
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeBookings(bookings) {
  await ensureStore();
  const tmpFile = `${BOOKINGS_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpFile, `${JSON.stringify(bookings, null, 2)}\n`, "utf8");
  await fs.rename(tmpFile, BOOKINGS_FILE);
}

function toDisplayTime(value) {
  const [hour, minute] = value.split(":").map(Number);
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function publicBooking(booking) {
  return {
    id: booking.id,
    slotId: booking.slotId,
    patientName: booking.patientName,
    reason: booking.reason,
    createdAt: booking.createdAt
  };
}

function buildSlotResponse(bookings) {
  const bookingBySlot = new Map(bookings.map((booking) => [booking.slotId, booking]));
  return {
    clinicDate: CLINIC_DATE,
    slots: slots.map((slot) => {
      const booking = bookingBySlot.get(slot.id);
      return {
        ...slot,
        isBooked: Boolean(booking),
        booking: booking ? publicBooking(booking) : null
      };
    })
  };
}

function validateBooking(input) {
  const errors = {};
  const slotIds = new Set(slots.map((slot) => slot.id));
  const cleaned = {
    slotId: String(input.slotId || "").trim(),
    patientName: String(input.patientName || "").trim(),
    email: String(input.email || "").trim().toLowerCase(),
    phone: String(input.phone || "").trim(),
    reason: String(input.reason || "").trim()
  };

  if (!slotIds.has(cleaned.slotId)) {
    errors.slotId = "Choose a valid appointment slot.";
  }

  if (cleaned.patientName.length < 2 || cleaned.patientName.length > 80) {
    errors.patientName = "Enter a patient name between 2 and 80 characters.";
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned.email)) {
    errors.email = "Enter a valid email address.";
  }

  if (!/^[0-9+()\-\s]{7,20}$/.test(cleaned.phone)) {
    errors.phone = "Enter a valid phone number.";
  }

  if (cleaned.reason.length < 5 || cleaned.reason.length > 300) {
    errors.reason = "Enter an appointment reason between 5 and 300 characters.";
  }

  return { cleaned, errors };
}

async function readJsonBody(request) {
  let raw = "";
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 16_384) {
      throw Object.assign(new Error("Request body is too large."), { status: 413 });
    }
  }

  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw Object.assign(new Error("Request body must be valid JSON."), { status: 400 });
  }
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

async function handleApi(request, response, pathname) {
  if (request.method === "GET" && pathname === "/api/health") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (request.method === "GET" && pathname === "/api/slots") {
    const bookings = await readBookings();
    sendJson(response, 200, buildSlotResponse(bookings));
    return;
  }

  if (request.method === "POST" && pathname === "/api/bookings") {
    const body = await readJsonBody(request);
    const { cleaned, errors } = validateBooking(body);

    if (Object.keys(errors).length > 0) {
      sendJson(response, 422, { message: "Please fix the booking form.", errors });
      return;
    }

    const booking = await withBookingLock(async () => {
      const bookings = await readBookings();
      const existing = bookings.find((item) => item.slotId === cleaned.slotId);

      if (existing) {
        throw Object.assign(new Error("That appointment slot was just booked."), {
          status: 409
        });
      }

      const nextBooking = {
        id: crypto.randomUUID(),
        ...cleaned,
        clinicDate: CLINIC_DATE,
        createdAt: new Date().toISOString()
      };

      await writeBookings([...bookings, nextBooking]);
      return nextBooking;
    });

    const bookings = await readBookings();
    sendJson(response, 201, {
      message: "Appointment booked successfully.",
      booking: publicBooking(booking),
      schedule: buildSlotResponse(bookings)
    });
    return;
  }

  sendJson(response, 404, { message: "API route not found." });
}

async function serveStatic(response, pathname) {
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requestedPath));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    const contentType =
      {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8"
      }[ext] || "application/octet-stream";

    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600"
    });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
}

async function handleRequest(request, response) {
  const { pathname } = new URL(request.url, `http://${request.headers.host}`);

  try {
    if (pathname.startsWith("/api/")) {
      await handleApi(request, response, pathname);
    } else {
      await serveStatic(response, pathname);
    }
  } catch (error) {
    sendJson(response, error.status || 500, {
      message: error.status ? error.message : "Something went wrong."
    });
  }
}

const server = http.createServer(handleRequest);

if (require.main === module) {
  ensureStore()
    .then(() => {
      server.listen(PORT, () => {
        console.log(`Clinic scheduler running at http://localhost:${PORT}`);
      });
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}

module.exports = { server, slots, BOOKINGS_FILE };
