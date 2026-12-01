const API_BASE_URL = "";
const REQUEST_TIMEOUT_MS = 2500;
const STATUS_POLL_INTERVAL_MS = 3000;
const BRAKE_DURATION_MS = 1000; // Reverse motor for 1 second
const DEFAULT_BRAKE_SPEED = 180; // Fallback PWM if slider is at 0

const connectionBadge = document.getElementById("connection-badge");
const connectionText = document.getElementById("connection-text");
const mockBanner = document.getElementById("mock-banner");
const mockModeToggle = document.getElementById("mock-mode-toggle");
const motorStateEl = document.getElementById("motor-state");
const speedValueEl = document.getElementById("speed-value");
const speedSlider = document.getElementById("speed-slider");
const btnForward = document.getElementById("btn-forward");
const btnBrake = document.getElementById("btn-brake");
const btnStop = document.getElementById("btn-stop");
const statusMessageEl = document.getElementById("status-message");

const state = {
  connected: false,
  mockMode: false,
  motor: "stopped", // "forward" | "braking" | "stopped"
  speed: 0,
  isDraggingSlider: false,
  isCheckingStatus: false,
  isBraking: false,
  brakeTimerId: null
};

const mockDevice = {
  connected: true,
  motor: "stopped",
  speed: 0
};

function updateConnectionUI(isConnected) {
  state.connected = isConnected;
  connectionBadge.classList.remove("connected", "disconnected", "mock");

  if (state.mockMode) {
    connectionBadge.classList.add("mock");
    connectionText.textContent = "Mock Mode";
    return;
  }

  if (isConnected) {
    connectionBadge.classList.add("connected");
    connectionText.textContent = "Connected";
  } else {
    connectionBadge.classList.add("disconnected");
    connectionText.textContent = "Disconnected";
  }
}

function updateMotorUI(motorState) {
  let normalizedState = "stopped";
  if (motorState === "forward" || motorState === "braking") {
    normalizedState = motorState;
  }
  state.motor = normalizedState;

  motorStateEl.classList.remove("forward", "braking");

  if (normalizedState === "forward") {
    motorStateEl.textContent = "Forward";
    motorStateEl.classList.add("forward");
  } else if (normalizedState === "braking") {
    motorStateEl.textContent = "Braking...";
    motorStateEl.classList.add("braking");
  } else {
    motorStateEl.textContent = "Stopped";
  }

  btnForward.classList.toggle("active", normalizedState === "forward");
  btnBrake.classList.toggle("active", normalizedState === "braking");
}

function setBrakeLock(locked) {
  state.isBraking = locked;
  btnForward.disabled = locked;
  btnBrake.disabled = locked;
}

function clearBrakeTimer() {
  if (state.brakeTimerId !== null) {
    clearTimeout(state.brakeTimerId);
    state.brakeTimerId = null;
  }
  setBrakeLock(false);
}

function updateSliderVisual(speed) {
  const percent = (speed / 255) * 100;
  speedSlider.style.setProperty("--progress", `${percent}%`);
}

function updateSpeedDisplay(speed) {
  const safeSpeed = Math.max(0, Math.min(255, Number(speed) || 0));
  state.speed = safeSpeed;
  speedSlider.value = safeSpeed;
  speedValueEl.textContent = safeSpeed;
  updateSliderVisual(safeSpeed);
}

function showMessage(message, type = "") {
  statusMessageEl.textContent = message;
  statusMessageEl.classList.remove("error", "success", "warning");
  if (type) {
    statusMessageEl.classList.add(type);
  }
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    return response;
  } finally {
    clearTimeout(timerId);
  }
}

async function sendMotorCommand(command, speed) {
  if (command === "stop") {
    clearBrakeTimer();
  }

  const payload = {
    command: command,
    speed: command === "stop" ? 0 : Number(speed)
  };

  if (state.mockMode) {
    mockDevice.motor = command === "stop" ? "stopped" : "forward";
    mockDevice.speed = payload.speed;

    updateConnectionUI(false);
    updateMotorUI(mockDevice.motor);

    if (command === "stop") {
      updateSpeedDisplay(0);
      showMessage("[MOCK] STOP command simulated.", "success");
    } else {
      updateSpeedDisplay(payload.speed);
      showMessage(`[MOCK] FORWARD command simulated (Speed: ${payload.speed}).`, "success");
    }

    console.log("[MOCK] POST /api/motor ->", JSON.stringify(payload));
    return;
  }

  try {
    const response = await fetchWithTimeout(`${API_BASE_URL}/api/motor`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    updateConnectionUI(true);
    const nextMotorState = command === "stop" ? "stopped" : "forward";
    updateMotorUI(nextMotorState);

    if (command === "stop") {
      updateSpeedDisplay(0);
      showMessage("STOP command sent to ESP32-C3.", "success");
    } else {
      showMessage(`FORWARD command sent (Speed: ${payload.speed}).`, "success");
    }
  } catch (error) {
    updateConnectionUI(false);
    updateMotorUI("stopped");
    showMessage("Failed to send command: Lost connection to ESP32-C3.", "error");
    console.error("POST /api/motor error:", error);
  }
}

async function sendBrakeCommand() {
  if (state.isBraking) return;

  const sliderSpeed = Number(speedSlider.value);
  const brakeSpeed = sliderSpeed > 0 ? sliderSpeed : DEFAULT_BRAKE_SPEED;

  const payload = {
    command: "brake",
    speed: brakeSpeed,
    duration: BRAKE_DURATION_MS
  };

  // --- MOCK MODE SIMULATION ---
  if (state.mockMode) {
    clearBrakeTimer();
    setBrakeLock(true);

    mockDevice.motor = "braking";
    mockDevice.speed = brakeSpeed;

    updateConnectionUI(false);
    updateMotorUI("braking");
    updateSpeedDisplay(brakeSpeed);
    showMessage(
      `[MOCK] BRAKE active: reversing motor for ${BRAKE_DURATION_MS / 1000}s (PWM: ${brakeSpeed})...`,
      "warning"
    );
    console.log("[MOCK] POST /api/motor ->", JSON.stringify(payload));

    state.brakeTimerId = setTimeout(() => {
      state.brakeTimerId = null;
      setBrakeLock(false);

      mockDevice.motor = "stopped";
      mockDevice.speed = 0;

      updateMotorUI("stopped");
      updateSpeedDisplay(0);
      showMessage("[MOCK] Brake complete. Train stopped.", "success");
      console.log("[MOCK] Brake finished (1000ms) -> Motor stopped.");
    }, BRAKE_DURATION_MS);

    return;
  }

  // --- REAL ESP32-C3 REQUEST ---
  setBrakeLock(true);

  try {
    const response = await fetchWithTimeout(`${API_BASE_URL}/api/motor`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    updateConnectionUI(true);
    updateMotorUI("braking");
    updateSpeedDisplay(brakeSpeed);
    showMessage(
      `BRAKE command sent: reversing motor for ${BRAKE_DURATION_MS / 1000}s (PWM: ${brakeSpeed})...`,
      "warning"
    );

    state.brakeTimerId = setTimeout(() => {
      state.brakeTimerId = null;
      setBrakeLock(false);
      updateMotorUI("stopped");
      updateSpeedDisplay(0);
      showMessage("Brake complete. Train stopped.", "success");
      checkStatus();
    }, BRAKE_DURATION_MS);
  } catch (error) {
    clearBrakeTimer();
    updateConnectionUI(false);
    updateMotorUI("stopped");
    showMessage("Failed to send BRAKE command: Lost connection to ESP32-C3.", "error");
    console.error("POST /api/motor (brake) error:", error);
  }
}

async function checkStatus() {
  if (state.isBraking) return;

  if (state.mockMode) {
    updateConnectionUI(false);
    updateMotorUI(mockDevice.motor);

    if (!state.isDraggingSlider) {
      updateSpeedDisplay(mockDevice.speed);
    }
    return;
  }

  if (state.isCheckingStatus) return;
  state.isCheckingStatus = true;

  const wasConnected = state.connected;

  try {
    const response = await fetchWithTimeout(`${API_BASE_URL}/api/status`, {
      method: "GET"
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();

    if (data && data.connected === true) {
      updateConnectionUI(true);
      updateMotorUI(data.motor || "stopped");

      if (!state.isDraggingSlider && typeof data.speed === "number") {
        updateSpeedDisplay(data.speed);
      }

      if (!wasConnected) {
        showMessage("Connected to ESP32-C3.", "success");
      }
    } else {
      updateConnectionUI(false);
      updateMotorUI("stopped");
      showMessage("ESP32-C3 is not ready.", "error");
    }
  } catch (error) {
    updateConnectionUI(false);
    updateMotorUI("stopped");
    showMessage("Unable to connect to ESP32-C3. Check Wi-Fi connection.", "error");
  } finally {
    state.isCheckingStatus = false;
  }
}

function setMockMode(enabled) {
  clearBrakeTimer();
  state.mockMode = enabled;
  mockBanner.hidden = !enabled;

  if (enabled) {
    mockDevice.motor = "stopped";
    mockDevice.speed = Number(speedSlider.value);

    updateConnectionUI(false);
    updateMotorUI("stopped");
    showMessage("Mock Mode enabled. Simulating ESP32-C3 responses.", "success");
    console.log("[MOCK] Mock Mode enabled.");
  } else {
    updateConnectionUI(false);
    updateMotorUI("stopped");
    showMessage("Mock Mode disabled. Reconnecting to ESP32-C3...");
    console.log("[MOCK] Mock Mode disabled.");
    checkStatus();
  }
}


mockModeToggle.addEventListener("change", () => {
  setMockMode(mockModeToggle.checked);
});

speedSlider.addEventListener("pointerdown", () => {
  state.isDraggingSlider = true;
});

speedSlider.addEventListener("pointerup", () => {
  state.isDraggingSlider = false;
});

speedSlider.addEventListener("pointercancel", () => {
  state.isDraggingSlider = false;
});

speedSlider.addEventListener("input", () => {
  const currentSpeed = Number(speedSlider.value);
  speedValueEl.textContent = currentSpeed;
  state.speed = currentSpeed;
  updateSliderVisual(currentSpeed);
});

speedSlider.addEventListener("change", () => {
  state.isDraggingSlider = false;
  const newSpeed = Number(speedSlider.value);

  if ((state.connected || state.mockMode) && state.motor === "forward") {
    sendMotorCommand("forward", newSpeed);
  }
});

btnForward.addEventListener("click", () => {
  sendMotorCommand("forward", Number(speedSlider.value));
});

btnBrake.addEventListener("click", () => {
  sendBrakeCommand();
});

btnStop.addEventListener("click", () => {
  updateSpeedDisplay(0);
  sendMotorCommand("stop", 0);
});

// --- INITIALIZE ---
updateSliderVisual(0);
checkStatus();
setInterval(checkStatus, STATUS_POLL_INTERVAL_MS);