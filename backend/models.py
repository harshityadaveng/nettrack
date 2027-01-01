"""Pydantic models for NetTrack REST API validation and response contracts."""

from __future__ import annotations

from typing import Annotated, Literal, Optional
from pydantic import BaseModel, Field


UnitMode = Literal["decimal", "binary"]
AdapterType = Literal["wifi", "ethernet", "virtual", "loopback", "other"]
AttributionMode = Literal["etw_measured", "connections_only", "unavailable"]
AdapterName = Annotated[str, Field(max_length=256)]


class SettingsPayload(BaseModel):
    daily_limit_gb: float = Field(default=5.0, ge=0, le=100_000, allow_inf_nan=False)
    monthly_limit_gb: float = Field(default=150.0, ge=0, le=1_000_000, allow_inf_nan=False)
    billing_cycle_day: int = Field(default=1, ge=1, le=28)
    warning_pct: int = Field(default=80, ge=10, le=100)
    notifications_enabled: bool = True
    unit_mode: UnitMode = "decimal"
    include_ethernet: bool = True
    include_wifi: bool = True
    excluded_adapters: list[AdapterName] = Field(default_factory=list, max_length=100)
    poll_interval_ms: int = Field(default=1000, ge=500, le=10_000)
    etw_enabled: bool = True
    speedtest_enabled: bool = True
    speedtest_auto_server: bool = True
    speedtest_server_id: str = Field(default="auto", max_length=64)
    speedtest_duration_mode: Literal["standard", "accurate", "extended"] = "accurate"
    speedtest_repeats: int = Field(default=1, ge=1, le=3)
    speedtest_save_history: bool = True
    speedtest_show_diagnostics: bool = False
    screen_time_enabled: bool = True
    screen_time_idle_seconds: int = Field(default=180, ge=30, le=3600)
    screen_time_daily_goal_hours: float = Field(default=0.0, ge=0, le=24, allow_inf_nan=False)


class SettingsUpdate(BaseModel):
    daily_limit_gb: Optional[float] = Field(default=None, ge=0, le=100_000, allow_inf_nan=False)
    monthly_limit_gb: Optional[float] = Field(default=None, ge=0, le=1_000_000, allow_inf_nan=False)
    billing_cycle_day: Optional[int] = Field(default=None, ge=1, le=28)
    warning_pct: Optional[int] = Field(default=None, ge=10, le=100)
    notifications_enabled: Optional[bool] = None
    unit_mode: Optional[UnitMode] = None
    include_ethernet: Optional[bool] = None
    include_wifi: Optional[bool] = None
    excluded_adapters: Optional[list[AdapterName]] = Field(default=None, max_length=100)
    poll_interval_ms: Optional[int] = Field(default=None, ge=500, le=10_000)
    etw_enabled: Optional[bool] = None
    speedtest_enabled: Optional[bool] = None
    speedtest_auto_server: Optional[bool] = None
    speedtest_server_id: Optional[str] = Field(default=None, max_length=64)
    speedtest_duration_mode: Optional[Literal["standard", "accurate", "extended"]] = None
    speedtest_repeats: Optional[int] = Field(default=None, ge=1, le=3)
    speedtest_save_history: Optional[bool] = None
    speedtest_show_diagnostics: Optional[bool] = None
    screen_time_enabled: Optional[bool] = None
    screen_time_idle_seconds: Optional[int] = Field(default=None, ge=30, le=3600)
    screen_time_daily_goal_hours: Optional[float] = Field(default=None, ge=0, le=24, allow_inf_nan=False)


class ResetRequest(BaseModel):
    scope: Literal["session", "alerts", "screen_time", "speedtest_history", "history"] = "session"


class AckAlertRequest(BaseModel):
    alert_id: int = Field(ge=1)


class PauseRequest(BaseModel):
    paused: bool
