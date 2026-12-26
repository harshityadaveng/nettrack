import React from "react";

export default function StatCard({ label, value, sub, icon: Icon }) {
  return (
    <article className="stat-card">
      <div className="stat-card-top">
        <span className="stat-label">{label}</span>
        {Icon && <Icon size={15} className="stat-icon" aria-hidden="true" />}
      </div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </article>
  );
}
