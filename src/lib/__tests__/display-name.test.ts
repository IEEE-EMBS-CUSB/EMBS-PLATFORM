import { describe, expect, it } from "vitest";
import { formatDisplayName, getFullNameTitle } from "../display-name";

describe("formatDisplayName", () => {
  it("keeps 1, 2, and 3-word names unchanged while normalizing whitespace", () => {
    expect(formatDisplayName("Omar")).toBe("Omar");
    expect(formatDisplayName("Omar Tarek")).toBe("Omar Tarek");
    expect(formatDisplayName("  Mohamed   Ahmed  El-Sayed  ")).toBe(
      "Mohamed Ahmed El-Sayed"
    );
  });

  it("drops middle names beyond the 2nd name, keeping First + 2nd + Last", () => {
    expect(
      formatDisplayName("Abdelrahman Mohamed Mahmoud Hassan Ibrahim")
    ).toBe("Abdelrahman Mohamed Ibrahim");
    expect(formatDisplayName("Youssef Khaled Tarek Mansour")).toBe(
      "Youssef Khaled Mansour"
    );
  });

  it("preserves common compound surname prefixes (El/Al/Abdel/Abu) on the last name", () => {
    expect(
      formatDisplayName("Mohamed Ahmed Mahmoud Hassan El Sayed")
    ).toBe("Mohamed Ahmed El Sayed");
    expect(formatDisplayName("Mohamed Ahmed El Sayed")).toBe(
      "Mohamed Ahmed El Sayed"
    );
    expect(formatDisplayName("Salma Tarek Hassan Abdel Rahman")).toBe(
      "Salma Tarek Abdel Rahman"
    );
  });

  it("returns the full legal name as title tooltip only when shortened", () => {
    expect(getFullNameTitle("Omar Tarek")).toBeUndefined();
    expect(
      getFullNameTitle("Abdelrahman Mohamed Mahmoud Hassan Ibrahim")
    ).toBe("Abdelrahman Mohamed Mahmoud Hassan Ibrahim");
  });
});
