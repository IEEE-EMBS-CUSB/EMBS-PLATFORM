import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  SearchableSelect,
  type SearchableSelectOption,
} from "@/components/ui/searchable-select";

const OPTIONS: SearchableSelectOption[] = [
  {
    value: "ai",
    label: "AI and Machine Learning",
    subtitle: "Technical Track",
    badge: "12",
  },
  {
    value: "robotics",
    label: "Robotics and Automation",
    subtitle: "Technical Track",
  },
  {
    value: "design",
    label: "Graphic Design",
    subtitle: "Creative Track",
    keywords: "visual branding media",
  },
  {
    value: "disabled-opt",
    label: "Archived Committee",
    disabled: true,
  },
];

describe("SearchableSelect", () => {
  it("preserves caller order by default and filters by label, subtitle, or keywords", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <SearchableSelect
        options={OPTIONS}
        value=""
        onChange={onChange}
        ariaLabel="Select committee"
        placeholder="Choose committee..."
      />
    );

    const input = screen.getByRole("combobox", { name: /select committee/i });
    await user.click(input);

    const items = screen.getAllByRole("option");
    expect(items[0]).toHaveTextContent("AI and Machine Learning");
    expect(items[1]).toHaveTextContent("Robotics and Automation");

    await user.type(input, "branding");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /graphic design/i })).toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("design");
  });

  it("supports clearing with a custom clearValue and ignores disabled options", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <SearchableSelect
        options={OPTIONS}
        value="robotics"
        clearValue="all"
        onChange={onChange}
        ariaLabel="Filter committee"
      />
    );

    const input = screen.getByRole("combobox", { name: /filter committee/i });
    expect(input).toHaveValue("Robotics and Automation");

    await user.click(screen.getByRole("button", { name: /clear selection/i }));
    expect(onChange).toHaveBeenCalledWith("all");

    await user.click(input);
    const disabledOpt = screen.getByRole("option", { name: /archived committee/i });
    await user.click(disabledOpt);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("renders the listbox in a body portal with touch-friendly min-height classes", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <div className="overflow-hidden">
        <SearchableSelect
          options={OPTIONS}
          value=""
          onChange={() => {}}
          ariaLabel="Committee"
        />
      </div>
    );

    await user.click(screen.getByRole("combobox", { name: /committee/i }));
    const listbox = screen.getByRole("listbox");
    expect(container.contains(listbox)).toBe(false);
    expect(listbox.className).toContain("fixed");
    const firstOpt = screen.getAllByRole("option")[0];
    expect(firstOpt.className).toContain("min-h-[44px]");
  });
});
