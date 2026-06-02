const assert = require("assert");
const fs = require("fs/promises");
const { server, BOOKINGS_FILE } = require("../server");

async function request(baseUrl, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const payload = await response.json();
  return { response, payload };
}

async function main() {
  await fs.mkdir(require("path").dirname(BOOKINGS_FILE), { recursive: true });
  await fs.writeFile(BOOKINGS_FILE, "[]\n", "utf8");

  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const slots = await request(baseUrl, "/api/slots");
  assert.equal(slots.response.status, 200);
  assert.equal(slots.payload.slots.length, 8);

  const bookingPayload = {
    slotId: "09:00-10:00",
    patientName: "Asha Mehta",
    email: "asha@example.com",
    phone: "+91 9876543210",
    reason: "General consultation"
  };

  const attempts = await Promise.all([
    request(baseUrl, "/api/bookings", {
      method: "POST",
      body: JSON.stringify(bookingPayload)
    }),
    request(baseUrl, "/api/bookings", {
      method: "POST",
      body: JSON.stringify({ ...bookingPayload, email: "asha2@example.com" })
    })
  ]);

  const statuses = attempts.map((attempt) => attempt.response.status).sort();
  assert.deepEqual(statuses, [201, 409]);

  const invalid = await request(baseUrl, "/api/bookings", {
    method: "POST",
    body: JSON.stringify({ slotId: "10:00-11:00" })
  });
  assert.equal(invalid.response.status, 422);
  assert.ok(invalid.payload.errors.patientName);

  server.close();
}

main().catch((error) => {
  server.close();
  console.error(error);
  process.exit(1);
});
