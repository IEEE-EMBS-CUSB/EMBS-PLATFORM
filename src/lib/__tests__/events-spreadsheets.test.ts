import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  buildAttendeesCsv,
  buildAttendeesXlsx,
  parseOrganizersXlsx,
} from "@/lib/events-spreadsheets";

describe("events-spreadsheets", () => {
  it("parses organizer .xlsx rows with trimmed headers and lossless 14-digit national IDs", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Organizers");
    ws.addRow(["Name ", "position ", "National Id number ", "University", "major"]);
    ws.addRow(["  Nour Hassan ", "OC Lead", 30205120101234, "Cairo University", "SBME"]);
    ws.addRow(["Ali Tarek", "", "", "Ain Shams", "CSE"]);
    ws.addRow(["", "Ignored Empty Name", "", "", ""]);

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const parsed = await parseOrganizersXlsx(buffer);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      name: "Nour Hassan",
      position: "OC Lead",
      nationalId: "30205120101234",
      university: "Cairo University",
      major: "SBME",
    });
    expect(parsed[1]).toEqual({
      name: "Ali Tarek",
      position: "Member",
      nationalId: null,
      university: "Ain Shams",
      major: "CSE",
    });
  });

  it("exports attendees to CSV and XLSX flattening customAnswersJson and neutralizing formula injection", async () => {
    const rows = [
      {
        name: "=CMD()",
        email: "a@cu.edu.eg",
        phone: "+201012345678",
        nationalId: "30205120101234",
        gender: "Male",
        university: "Other (Custom Uni)",
        faculty: "Engineering",
        major: "SBME",
        status: "Approved",
        checkedIn: "Yes",
        catering: "No",
        createdAt: "2026-09-10 12:00 PM",
        customAnswers: { linkedin: "https://linkedin.com/in/a", tshirt: "L" },
      },
    ];
    const customCols = [
      { key: "linkedin", label: "LinkedIn" },
      { key: "tshirt", label: "T-Shirt Size" },
    ];

    const csv = buildAttendeesCsv(rows, customCols);
    expect(csv).toContain("LinkedIn,T-Shirt Size");
    expect(csv).toContain("'=CMD()");
    expect(csv).toContain("https://linkedin.com/in/a");

    const xlsxBuf = await buildAttendeesXlsx(rows, customCols, "CUBES 2026");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
    const sheet = wb.worksheets[0];
    expect(sheet.rowCount).toBe(2);
    expect(sheet.getRow(1).values).toContain("LinkedIn");
    expect(sheet.getRow(2).values).toContain("L");
  });
});
