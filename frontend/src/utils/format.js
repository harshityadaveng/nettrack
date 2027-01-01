export function unitConfig(unitMode = "decimal") {
  if (unitMode === "binary") {
    return { base: 1024, labels: ["B", "KiB", "MiB", "GiB", "TiB"] };
  }
  return { base: 1000, labels: ["B", "KB", "MB", "GB", "TB"] };
}

export function formatBytes(bytes, unitMode = "decimal", decimals = 2) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return "0 B";
  const { base, labels } = unitConfig(unitMode);
  let idx = Math.max(0, Math.min(labels.length - 1, Math.floor(Math.log(num) / Math.log(base))));
  let scaled = num / Math.pow(base, idx);
  let digits = idx === 0 ? 0 : scaled >= 100 ? 1 : decimals;
  if (idx < labels.length - 1 && Number(scaled.toFixed(digits)) >= base) {
    idx += 1;
    scaled = num / Math.pow(base, idx);
    digits = scaled >= 100 ? 1 : decimals;
  }
  return `${scaled.toFixed(digits)} ${labels[idx]}`;
}

export function splitHeroBytes(bytes, unitMode = "decimal") {
  const num = Number(bytes);
  const { base, labels } = unitConfig(unitMode);
  if (!Number.isFinite(num) || num <= 0) return { value: "0.00", unit: labels[2] };
  const idx = Math.max(2, Math.min(labels.length - 1, Math.floor(Math.log(num) / Math.log(base))));
  const scaled = num / Math.pow(base, idx);
  return { value: scaled >= 100 ? scaled.toFixed(1) : scaled.toFixed(2), unit: labels[idx] };
}

export function formatSpeed(bps, unitMode = "decimal") {
  return `${formatBytes(bps, unitMode, 1)}/s`;
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatTimestamp(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
