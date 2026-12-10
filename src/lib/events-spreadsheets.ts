import ExcelJS from "exceljs";

export interface ParsedOrganizerRow {
  name: string;
  position: string;
  nationalId: string | null;
  university: string;
  major: string;
}

export interface AttendeeExportRow {
  name: string;
  email: string;
  phone: string;
  nationalId: string;
  gender: string;
  university: string;
  faculty: string;
  major: string;
  status: string;
  checkedIn: string;
  catering: string;
  createdAt: string;
  customAnswers: Record<string, string | boolean | null | undefined>;
}

export interface ExportCustomColumn {
  key: string;
  label: string;
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") {
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) => part.text ?? "")
        .join("")
        .trim();
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text.trim();
    }
    if ("result" in value && value.result !== undefined) {
      return cellToString(value.result as ExcelJS.CellValue);
    }
  }
  return String(value).trim();
}

function cellToNationalId(value: ExcelJS.CellValue): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    return value.toFixed(0);
  }
  const str = cellToString(value);
  return str === "" ? null : str;
}

/**
 * Parses an `.xlsx` organizer spreadsheet matching CUBES column conventions:
 * `Name`, `position`, `National Id number`, `University`, `major` (case-insensitive & trimmed).
 */
export async function parseOrganizersXlsx(
  buffer: Buffer
): Promise<ParsedOrganizerRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount < 2) return [];

  const headerRow = ws.getRow(1);
  const colIndexByKey = new Map<string, number>();
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const normalized = cellToString(cell.value).toLowerCase();
    if (normalized) {
      colIndexByKey.set(normalized, colNumber);
    }
  });

  const nameCol = colIndexByKey.get("name");
  if (!nameCol) {
    throw new Error('Spreadsheet must include a "Name" header column.');
  }

  const posCol = colIndexByKey.get("position");
  const nidCol =
    colIndexByKey.get("national id number") ??
    colIndexByKey.get("national id") ??
    colIndexByKey.get("national_id");
  const uniCol = colIndexByKey.get("university");
  const majorCol = colIndexByKey.get("major");

  const parsed: ParsedOrganizerRow[] = [];

  for (let rowIdx = 2; rowIdx <= ws.rowCount; rowIdx += 1) {
    const row = ws.getRow(rowIdx);
    const name = cellToString(row.getCell(nameCol).value);
    if (!name) continue;

    parsed.push({
      name,
      position: (posCol ? cellToString(row.getCell(posCol).value) : "") || "Member",
      nationalId: nidCol ? cellToNationalId(row.getCell(nidCol).value) : null,
      university: uniCol ? cellToString(row.getCell(uniCol).value) : "",
      major: majorCol ? cellToString(row.getCell(majorCol).value) : "",
    });
  }

  return parsed;
}

/**
 * Neutralizes Excel CSV formula injection (`=`, `+`, `-`, `@`, tab, CR).
 */
function sanitizeSpreadsheetCell(raw: string): string {
  if (/^[=+\-@\t\r]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

function escapeCsvField(raw: string): string {
  const safe = sanitizeSpreadsheetCell(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

function formatCustomAnswer(val: string | boolean | null | undefined): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  return String(val);
}

const BASE_EXPORT_HEADERS = [
  "Name",
  "Email",
  "Phone",
  "National ID",
  "Gender",
  "University",
  "Faculty",
  "Major",
  "Status",
  "Checked In",
  "Catering",
  "Registered At",
] as const;

export function buildAttendeesCsv(
  rows: readonly AttendeeExportRow[],
  customColumns: readonly ExportCustomColumn[]
): string {
  const headers = [
    ...BASE_EXPORT_HEADERS,
    ...customColumns.map((c) => c.label),
  ];

  const lines: string[] = [headers.map(escapeCsvField).join(",")];

  for (const row of rows) {
    const values = [
      row.name,
      row.email,
      row.phone,
      row.nationalId,
      row.gender,
      row.university,
      row.faculty,
      row.major,
      row.status,
      row.checkedIn,
      row.catering,
      row.createdAt,
      ...customColumns.map((c) => formatCustomAnswer(row.customAnswers[c.key])),
    ];
    lines.push(values.map(escapeCsvField).join(","));
  }

  return lines.join("\r\n");
}

export async function buildAttendeesXlsx(
  rows: readonly AttendeeExportRow[],
  customColumns: readonly ExportCustomColumn[],
  sheetTitle = "Attendees"
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const safeSheetName = sheetTitle
    .replace(/[\\/?*[\]:]/g, " ")
    .trim()
    .slice(0, 31) || "Attendees";
  const ws = wb.addWorksheet(safeSheetName);

  const headers = [
    ...BASE_EXPORT_HEADERS,
    ...customColumns.map((c) => c.label),
  ];
  ws.addRow(headers);

  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF772583" },
  };

  for (const row of rows) {
    ws.addRow([
      sanitizeSpreadsheetCell(row.name),
      sanitizeSpreadsheetCell(row.email),
      sanitizeSpreadsheetCell(row.phone),
      sanitizeSpreadsheetCell(row.nationalId),
      row.gender,
      sanitizeSpreadsheetCell(row.university),
      sanitizeSpreadsheetCell(row.faculty),
      sanitizeSpreadsheetCell(row.major),
      row.status,
      row.checkedIn,
      row.catering,
      row.createdAt,
      ...customColumns.map((c) =>
        sanitizeSpreadsheetCell(formatCustomAnswer(row.customAnswers[c.key]))
      ),
    ]);
  }

  ws.columns.forEach((col) => {
    col.width = 20;
  });

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}
