import React from "react";

const PALETTE = [
  { bg: "rgba(41, 152, 255, 0.16)", fg: "#58b0ff" },
  { bg: "rgba(32, 217, 154, 0.16)", fg: "#2cdba0" },
  { bg: "rgba(65, 105, 225, 0.18)", fg: "#8aa8ff" },
  { bg: "rgba(240, 182, 76, 0.16)", fg: "#f2c15d" },
  { bg: "rgba(239, 83, 80, 0.16)", fg: "#f27471" },
  { bg: "rgba(56, 189, 248, 0.16)", fg: "#67d2fb" },
  { bg: "rgba(148, 163, 184, 0.18)", fg: "#cbd5e1" },
];

function hashName(name) {
  const s = String(name || "");
  let h = 0;
  for (let i = 0; i < s.length; i += 1) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h;
}

function getInitials(name) {
  const clean = String(name || "?")
    .replace(/\.exe$/i, "")
    .trim();
  const words = clean.split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase() || "?";
}

export default function AppAvatar({ name = "" }) {
  const idx = hashName(name) % PALETTE.length;
  const { bg, fg } = PALETTE[idx];
  return (
    <span
      className="app-avatar"
      style={{ background: bg, color: fg }}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}
