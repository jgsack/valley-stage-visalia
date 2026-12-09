import assert from "node:assert/strict";
import test from "node:test";
import { isHolidaySeason } from "../app/holiday-theme.ts";

test("holiday design covers the festive season and retires after January 6", () => {
  for (const day of ["2026-11-20", "2026-12-09", "2026-12-31", "2027-01-01", "2027-01-06"]) {
    assert.equal(isHolidaySeason(day), true, day);
  }
  for (const day of ["2026-11-19", "2027-01-07", "2027-07-04"]) {
    assert.equal(isHolidaySeason(day), false, day);
  }
});
