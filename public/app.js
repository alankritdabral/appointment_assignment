const state = {
  schedule: null,
  selectedSlotId: null,
  loading: false
};

const elements = {
  clinicDate: document.querySelector("#clinic-date"),
  summaryText: document.querySelector("#summary-text"),
  slotGrid: document.querySelector("#slot-grid"),
  refreshButton: document.querySelector("#refresh-button"),
  emptyState: document.querySelector("#empty-state"),
  form: document.querySelector("#booking-form"),
  selectedSlotTitle: document.querySelector("#selected-slot-title"),
  slotId: document.querySelector("#slot-id"),
  submitButton: document.querySelector("#submit-button"),
  cancelButton: document.querySelector("#cancel-button"),
  formMessage: document.querySelector("#form-message")
};

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const payload = await response.json();

  if (!response.ok) {
    const error = new Error(payload.message || "Request failed.");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

function formatDate(dateValue) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(new Date(`${dateValue}T12:00:00`));
}

function setLoading(isLoading) {
  state.loading = isLoading;
  elements.refreshButton.disabled = isLoading;
  elements.submitButton.disabled = isLoading;
}

function setMessage(message, type = "") {
  elements.formMessage.textContent = message;
  elements.formMessage.className = `form-message ${type}`.trim();
}

function clearErrors() {
  document.querySelectorAll("[data-error-for]").forEach((node) => {
    node.textContent = "";
  });
}

function showErrors(errors = {}) {
  clearErrors();
  Object.entries(errors).forEach(([field, message]) => {
    const target = document.querySelector(`[data-error-for="${field}"]`);
    if (target) target.textContent = message;
  });
}

function selectedSlot() {
  return state.schedule?.slots.find((slot) => slot.id === state.selectedSlotId);
}

function renderSlots() {
  const slots = state.schedule?.slots || [];
  const openCount = slots.filter((slot) => !slot.isBooked).length;
  const bookedCount = slots.length - openCount;

  elements.clinicDate.textContent = state.schedule
    ? formatDate(state.schedule.clinicDate)
    : "Loading";
  elements.summaryText.textContent = `${openCount} available, ${bookedCount} booked`;

  elements.slotGrid.innerHTML = slots
    .map((slot) => {
      const isSelected = slot.id === state.selectedSlotId;
      const detail = slot.isBooked
        ? `Booked for ${escapeHtml(slot.booking.patientName)}`
        : "Ready for a new patient";

      return `
        <button
          class="slot-card ${isSelected ? "selected" : ""}"
          type="button"
          data-slot-id="${slot.id}"
          ${slot.isBooked ? "disabled" : ""}
          aria-pressed="${isSelected ? "true" : "false"}"
        >
          <span class="slot-time">${slot.label}</span>
          <span class="slot-status">${slot.isBooked ? "Booked" : "Available"}</span>
          <span class="slot-detail">${detail}</span>
        </button>
      `;
    })
    .join("");
}

function renderBookingPanel() {
  const slot = selectedSlot();
  const shouldShowForm = Boolean(slot && !slot.isBooked);

  elements.emptyState.classList.toggle("hidden", shouldShowForm);
  elements.form.classList.toggle("hidden", !shouldShowForm);

  if (shouldShowForm) {
    elements.selectedSlotTitle.textContent = slot.label;
    elements.slotId.value = slot.id;
  }
}

function render() {
  renderSlots();
  renderBookingPanel();
}

async function loadSchedule() {
  setLoading(true);
  try {
    state.schedule = await fetchJson("/api/slots");

    const slot = selectedSlot();
    if (slot?.isBooked) {
      state.selectedSlotId = null;
      elements.form.reset();
    }

    render();
  } catch (error) {
    elements.summaryText.textContent = error.message;
  } finally {
    setLoading(false);
  }
}

async function submitBooking(event) {
  event.preventDefault();
  clearErrors();
  setMessage("Saving appointment...");
  setLoading(true);

  const formData = new FormData(elements.form);
  const payload = Object.fromEntries(formData.entries());

  try {
    const result = await fetchJson("/api/bookings", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    state.schedule = result.schedule;
    state.selectedSlotId = null;
    elements.form.reset();
    render();
    setMessage(result.message, "success");
  } catch (error) {
    if (error.status === 422) {
      showErrors(error.payload.errors);
    }

    if (error.status === 409) {
      await loadSchedule();
    }

    setMessage(error.message, "error");
  } finally {
    setLoading(false);
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

elements.slotGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-slot-id]");
  if (!button || button.disabled) return;

  state.selectedSlotId = button.dataset.slotId;
  clearErrors();
  setMessage("");
  render();
});

elements.refreshButton.addEventListener("click", loadSchedule);

elements.cancelButton.addEventListener("click", () => {
  state.selectedSlotId = null;
  elements.form.reset();
  clearErrors();
  setMessage("");
  render();
});

elements.form.addEventListener("submit", submitBooking);

loadSchedule();
