import { describe, expect, it } from "vitest";
import { isStaleDeployment } from "@/lib/app-updated";

describe("stale deployment errors", () => {
  it("recognises Next.js's missing server action errors", () => {
    expect(isStaleDeployment(new Error('Server Action "7cb9d2" was not found on the server. \nRead more: …'))).toBe(true);
    expect(isStaleDeployment(new Error("Failed to find Server Action. This request might be from an older or newer deployment."))).toBe(true);
    expect(isStaleDeployment(new Error("Failed to fetch"))).toBe(false);
    expect(isStaleDeployment(undefined)).toBe(false);
  });
});
