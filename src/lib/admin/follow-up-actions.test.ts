import { describe, expect, test } from "bun:test";
import { followUpWrite } from "./follow-up-actions";

describe("private follow-up actions", () => {
  test("phone records a completed call without pretending a system reply", () => {
    expect(followUpWrite("phone", null, null)).toMatchObject({
      acknowledgementReason: "private_phone",
      activityType: "call",
      completed: true,
      dueAt: null,
    });
  });

  test("not needed and manager help require a reason", () => {
    expect(() => followUpWrite("not_needed", " ", null)).toThrow("FOLLOW_UP_REASON_REQUIRED");
    expect(followUpWrite("manager_help", "請主管接手", null).activityType).toBe("task");
  });

  test("viewing and later follow-up require a due time", () => {
    expect(() => followUpWrite("later", null, null)).toThrow("FOLLOW_UP_DUE_REQUIRED");
    expect(followUpWrite("viewing", null, "2026-12-19T07:00:00Z").dueAt).toBe(
      "2026-12-19T07:00:00Z",
    );
  });
});
