const API_BASE = "";

const DEFAULT_TIMEOUT_MS = 10000;

function formatErrorDetail(detail, fallback) {
  if (!detail) return fallback;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const msgs = detail.map((item) => item?.msg || (typeof item === "string" ? item : JSON.stringify(item))).filter(Boolean);
    return msgs.length ? msgs.join("; ") : fallback;
  }
  if (typeof detail === "object" && detail.message) return String(detail.message);
  return fallback;
}

async function request(path, options = {}) {
  let res;
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const fetchOptions = { ...options };
  delete fetchOptions.timeoutMs;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      cache: "no-store",
      ...fetchOptions,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(externalSignal?.aborted ? "Request cancelled." : "NetTrack backend request timed out.");
    }
    throw new Error("Cannot reach NetTrack backend at 127.0.0.1:8000. Verify the service is running.");
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      detail = formatErrorDetail(body?.detail, detail);
    } catch {
      // keep default detail
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  health: () => request("/api/health"),
  liveUsage: () => request("/api/usage/live"),
  hourlyUsage: (date) => request(`/api/usage/hourly${date ? `?date=${encodeURIComponent(date)}` : ""}`),
  dailyUsage: (days = 14) => request(`/api/usage/daily?days=${days}`),
  weeklyUsage: (weeks = 8) => request(`/api/usage/weekly?weeks=${weeks}`),
  monthlyUsage: (months = 12) => request(`/api/usage/monthly?months=${months}`),
  adapters: () => request("/api/network/adapters"),
  activeApps: () => request("/api/apps"),
  appUsage: (range = "today") => request(`/api/apps/usage?range=${encodeURIComponent(range)}`),
  screenTimeSummary: (range = "today", date = "") => {
    const qs = new URLSearchParams({ range });
    if (date) qs.set("date", date);
    return request(`/api/screentime/summary?${qs.toString()}`);
  },
  getSettings: () => request("/api/settings"),
  saveSettings: (patch) =>
    request("/api/settings", {
      method: "POST",
      body: JSON.stringify(patch),
    }),
  alerts: (limit = 25) => request(`/api/alerts?limit=${limit}`),
  ackAlert: (alertId) =>
    request("/api/alerts/ack", {
      method: "POST",
      body: JSON.stringify({ alert_id: alertId }),
    }),
  runSpeedTest: () => request("/api/speedtest", { method: "POST" }),
  speedTestServers: (probe = true) => request(`/api/speedtest/servers?probe=${probe ? "true" : "false"}`),
  speedTestStatus: () => request("/api/speedtest/status"),
  speedTestCancel: () => request("/api/speedtest/cancel", { method: "POST" }),
  speedTestHistory: (limit = 30) => request(`/api/speedtest/history?limit=${limit}`),
  clearSpeedTestHistory: () =>
    request("/api/reset", {
      method: "POST",
      body: JSON.stringify({ scope: "speedtest_history" }),
    }),
  reset: (scope) =>
    request("/api/reset", {
      method: "POST",
      body: JSON.stringify({ scope }),
    }),
  updateStatus: () => request("/api/update/status"),
  checkUpdate: (force = false) => request(`/api/update/check?force=${force ? "true" : "false"}`),
  downloadUpdate: () => request("/api/update/download", { method: "POST" }),
  installUpdate: () => request("/api/update/install", { method: "POST" }),
  announcement: (force = false) => request(`/api/announcement${force ? "?force=true" : ""}`),
  exportCsvUrl: (scope = "usage", days = 30) => `/api/export/csv?scope=${encodeURIComponent(scope)}&days=${days}`,
};
