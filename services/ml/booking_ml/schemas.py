from datetime import date as Date
from typing import Literal

from pydantic import BaseModel, Field


class Zone(BaseModel):
    id: int
    name: str


class BookingCriteria(BaseModel):
    headcount: int | None = Field(default=None, ge=1, le=20)
    date: Date | None = None
    time: str | None = Field(default=None, pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    pending_hour: int | None = Field(default=None, ge=1, le=12)
    duration_minutes: int | None = Field(default=None, ge=1)
    earlier_minutes: int | None = Field(default=None, ge=0, le=120)
    later_minutes: int | None = Field(default=None, ge=0, le=120)
    budget_rubles: int | None = Field(default=None, ge=0, le=1000000)
    zone_ids: list[int] | None = Field(default=None, max_length=20)
    excluded_zone_ids: list[int] | None = Field(default=None, max_length=20)
    seating: Literal["together", "row", "prefer_together", "split", "any"] | None = None
    split_first: int | None = Field(default=None, ge=0, le=19)


class BookingQuestion(BaseModel):
    message: str = Field(min_length=1, max_length=600)
    today: Date
    zones: list[Zone]
    previous: BookingCriteria | None = None
    offered_split: bool = False


class BookingUpdate(BaseModel):
    changes: BookingCriteria | None = None
    clarification: str | None = Field(default=None, max_length=180)
    clear: list[Literal['headcount', 'date', 'time', 'duration_minutes']] = Field(default_factory=list)
