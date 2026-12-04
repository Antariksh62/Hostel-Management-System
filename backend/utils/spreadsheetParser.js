const path = require("path");
const { Readable } = require("stream");
const ExcelJS = require("exceljs");

const MAX_WORKSHEETS = 20;
const MAX_ROWS_DEFAULT = 1500;
const MAX_COLS_DEFAULT = 60;
const MAX_CELL_LENGTH = 500;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04 (.xlsx)
const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]); // OLE2 (.xls legacy binary)

/**
 * Normalizes a cell value to a safe trimmed string and rejects formulas,
 * formula-injection payloads, HTML/script tags, and oversized cells.
 */
function extractSafeCellValue(cell, rowNumber, colNumber) {
    if (!cell || cell.value === null || cell.value === undefined) return "";

    if (cell.type === ExcelJS.ValueType.Formula || cell.formula || cell.sharedFormula ||
        (typeof cell.value === "object" && cell.value !== null && "formula" in cell.value)) {
        throw new Error(`Formula cell detected at Row ${rowNumber}, Column ${colNumber}. Formulas are not permitted in uploaded spreadsheets.`);
    }

    let rawVal = cell.value;
    if (rawVal instanceof Date) {
        return rawVal.toISOString().split("T")[0];
    }
    if (typeof rawVal === "object" && rawVal !== null) {
        if (Array.isArray(rawVal.richText)) {
            rawVal = rawVal.richText.map(part => part.text || "").join("");
        } else if (rawVal.text !== undefined) {
            rawVal = rawVal.text;
        } else if (rawVal.result !== undefined) {
            rawVal = rawVal.result;
        } else {
            rawVal = String(rawVal);
        }
    }

    const str = String(rawVal).trim();
    if (str.length > MAX_CELL_LENGTH) {
        throw new Error(`Cell value at Row ${rowNumber}, Column ${colNumber} exceeds maximum length of ${MAX_CELL_LENGTH} characters.`);
    }

    // Reject formula-injection strings (=, @, leading tab/CR, or DDE payloads like +CMD|...)
    if (/^[=@\t\r]/.test(str) || /^[+-].*[|(]/.test(str)) {
        throw new Error(`Potentially unsafe formula prefix detected at Row ${rowNumber}, Column ${colNumber}.`);
    }

    // Reject embedded script / HTML injection tags
    if (/<\s*script\b|javascript:/i.test(str)) {
        throw new Error(`Unsafe HTML/script content detected at Row ${rowNumber}, Column ${colNumber}.`);
    }

    return str;
}

/**
 * Validates file buffer signature and loads an ExcelJS Workbook safely.
 */
async function loadValidatedWorkbook(buffer, originalname = "") {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new Error("Uploaded spreadsheet file is empty or invalid.");
    }

    const ext = path.extname(String(originalname || "")).toLowerCase();
    if (buffer.length >= 4 && buffer.subarray(0, 4).equals(OLE2_MAGIC)) {
        throw new Error("Legacy binary .xls format is not supported for security reasons. Please save the file as .xlsx or .csv and re-upload.");
    }

    const isZip = buffer.length >= 4 && buffer.subarray(0, 4).equals(ZIP_MAGIC);
    const workbook = new ExcelJS.Workbook();

    if (ext === ".xlsx" || (ext === "" && isZip)) {
        if (!isZip) {
            throw new Error("Invalid .xlsx file: file signature does not match OOXML (.xlsx) format.");
        }
        try {
            await workbook.xlsx.load(buffer);
        } catch (err) {
            throw new Error(`Malformed .xlsx workbook: ${err.message}`);
        }
    } else if (ext === ".csv" || (!isZip && ext === "")) {
        if (buffer.includes(0x00)) {
            throw new Error("Invalid .csv file: binary content detected.");
        }
        const text = buffer.toString("utf8").trimStart();
        if (text.startsWith("%PDF-") || /^<!DOCTYPE\s+html|^<html\b/i.test(text)) {
            throw new Error("Invalid .csv file: unsupported document format detected.");
        }
        try {
            await workbook.csv.read(Readable.from([buffer]));
        } catch (err) {
            throw new Error(`Malformed .csv file: ${err.message}`);
        }
    } else if (ext === ".xls") {
        throw new Error("Legacy binary .xls format is not supported for security reasons. Please save the file as .xlsx or .csv and re-upload.");
    } else {
        throw new Error("Unsupported file format. Please upload a valid .xlsx or .csv file.");
    }

    if (!workbook.worksheets || workbook.worksheets.length === 0) {
        throw new Error("Uploaded workbook contains no worksheets.");
    }
    if (workbook.worksheets.length > MAX_WORKSHEETS) {
        throw new Error(`Workbook contains ${workbook.worksheets.length} worksheets, exceeding the maximum limit of ${MAX_WORKSHEETS}.`);
    }

    return workbook;
}

/**
 * Returns worksheet names from a validated workbook buffer.
 */
async function getWorksheetNames(buffer, originalname = "") {
    const workbook = await loadValidatedWorkbook(buffer, originalname);
    return workbook.worksheets.map(ws => ws.name);
}

function selectWorksheet(workbook, sheetName) {
    if (sheetName) {
        const found = workbook.getWorksheet(sheetName);
        if (found) return found;
    }
    return workbook.worksheets[0];
}

/**
 * Parses a worksheet into a 2D array of validated strings (header: 1 equivalent).
 */
async function parseSpreadsheetToMatrix(buffer, { sheetName = null, originalname = "", maxRows = MAX_ROWS_DEFAULT, maxCols = MAX_COLS_DEFAULT } = {}) {
    const workbook = await loadValidatedWorkbook(buffer, originalname);
    const worksheet = selectWorksheet(workbook, sheetName);
    if (!worksheet) {
        throw new Error("The selected worksheet could not be found.");
    }

    if (worksheet.rowCount > maxRows) {
        throw new Error(`Workbook contains ${worksheet.rowCount} rows, which exceeds the maximum security limit of ${maxRows} rows.`);
    }
    if (worksheet.columnCount > maxCols) {
        throw new Error(`Worksheet contains ${worksheet.columnCount} columns, which exceeds the maximum security limit of ${maxCols} columns.`);
    }

    const rows = [];
    const colWidth = Math.min(Math.max(worksheet.columnCount || 0, 1), maxCols);

    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > maxRows) {
            throw new Error(`Workbook exceeds the maximum security limit of ${maxRows} rows.`);
        }
        const rowArr = [];
        for (let c = 1; c <= colWidth; c++) {
            rowArr.push(extractSafeCellValue(row.getCell(c), rowNumber, c));
        }
        if (rowArr.some(v => v !== "")) {
            rows.push(rowArr);
        }
    });

    if (rows.length === 0) {
        throw new Error("The selected worksheet is empty");
    }

    return {
        sheetName: worksheet.name,
        sheetNames: workbook.worksheets.map(ws => ws.name),
        rows
    };
}

/**
 * Parses a worksheet whose first non-empty row is headers into an array of safe plain objects.
 */
async function parseSpreadsheetToObjects(buffer, { sheetName = null, originalname = "", maxRows = MAX_ROWS_DEFAULT, maxCols = MAX_COLS_DEFAULT } = {}) {
    const { sheetName: resolvedName, sheetNames, rows } = await parseSpreadsheetToMatrix(buffer, { sheetName, originalname, maxRows, maxCols });
    if (rows.length < 2) {
        throw new Error("The selected worksheet contains no data rows.");
    }

    const rawHeaders = rows[0];
    const headers = rawHeaders.map((h, idx) => {
        const clean = String(h || "").trim();
        if (!clean || FORBIDDEN_KEYS.has(clean)) return `column_${idx + 1}`;
        return clean;
    });

    const objects = [];
    for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const obj = {};
        for (let c = 0; c < headers.length; c++) {
            const key = headers[c];
            if (!FORBIDDEN_KEYS.has(key)) {
                obj[key] = r[c] !== undefined ? r[c] : "";
            }
        }
        objects.push(obj);
    }

    return { sheetName: resolvedName, sheetNames, headers, rows: objects };
}

/**
 * Builds an .xlsx Buffer from an array of { name, rows, colWidths } sheets.
 */
async function buildXlsxBuffer(sheets = []) {
    const workbook = new ExcelJS.Workbook();
    for (const sheetSpec of sheets) {
        const ws = workbook.addWorksheet(sheetSpec.name || "Sheet1");
        for (const r of sheetSpec.rows || []) {
            ws.addRow(r);
        }
        if (Array.isArray(sheetSpec.colWidths)) {
            sheetSpec.colWidths.forEach((w, idx) => {
                ws.getColumn(idx + 1).width = w;
            });
        }
    }
    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
}

module.exports = {
    getWorksheetNames,
    parseSpreadsheetToMatrix,
    parseSpreadsheetToObjects,
    buildXlsxBuffer,
    MAX_ROWS_DEFAULT,
    MAX_COLS_DEFAULT,
    MAX_WORKSHEETS,
    MAX_CELL_LENGTH
};
