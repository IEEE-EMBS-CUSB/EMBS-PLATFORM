import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventDescriptionMarkdown } from "@/components/events/event-description-markdown";
import { PublicEventShell } from "@/components/events/public-event-shell";

describe("EventDescriptionMarkdown", () => {
  it("renders headings, bold, italic, strikethrough, inline code, lists, blockquotes, and safe links", () => {
    const md = [
      "## Welcome to CUBES",
      "Join **IEEE EMBS** for *hands-on* ~~old~~ `bio-signals` labs.",
      "",
      "- Bring your **ID**",
      "- Visit [EMBS Site](https://embs.ieeecusb.org)",
      "",
      "1. Register online",
      "2. Book workshops",
      "",
      "> Doors open at 9:30 AM",
    ].join("\n");

    const { container } = render(<EventDescriptionMarkdown content={md} />);

    expect(
      screen.getByRole("heading", { level: 3, name: "Welcome to CUBES" })
    ).toBeInTheDocument();
    expect(container.querySelector("strong")?.textContent).toBe("IEEE EMBS");
    expect(container.querySelector("em")?.textContent).toBe("hands-on");
    expect(container.querySelector("s")?.textContent).toBe("old");
    expect(container.querySelector("code")?.textContent).toBe("bio-signals");

    const link = screen.getByRole("link", { name: "EMBS Site" });
    expect(link).toHaveAttribute("href", "https://embs.ieeecusb.org/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");

    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelector("blockquote")?.textContent).toContain(
      "Doors open at 9:30 AM"
    );
  });

  it("preserves single line breaks, extra blank lines, and multiple spaces", () => {
    const md = "Line one\nLine two   with   spaces\n\n\nAfter extra blank line";
    const { container } = render(<EventDescriptionMarkdown content={md} />);

    const paragraphs = container.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toHaveClass("whitespace-pre-wrap");
    expect(paragraphs[0].textContent).toBe("Line one\nLine two   with   spaces");
    expect(paragraphs[1].textContent).toBe("After extra blank line");

    // The extra blank line between the two paragraphs should render a preserved blank-line spacer
    const spacers = container.querySelectorAll('[data-md-blank-line="true"]');
    expect(spacers).toHaveLength(1);
  });

  it("neutralizes unsafe javascript: links and raw HTML tags", () => {
    const md =
      "Click [bad](javascript:alert(1)) and <script>alert('xss')</script>";
    const { container } = render(<EventDescriptionMarkdown content={md} />);

    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("bad");
    expect(container.textContent).toContain("<script>alert('xss')</script>");
  });

  it("renders formatted markdown inside PublicEventShell", () => {
    const { container } = render(
      <PublicEventShell
        slug="cubes-2026"
        title="CUBES 2026"
        description={"**Bold intro**\nSecond line"}
        hasSessions={false}
        activeSection="register"
      >
        <div>Body</div>
      </PublicEventShell>
    );

    expect(container.querySelector("strong")?.textContent).toBe("Bold intro");
    const para = container.querySelector("p.whitespace-pre-wrap");
    expect(para?.textContent).toBe("Bold intro\nSecond line");
  });
});
