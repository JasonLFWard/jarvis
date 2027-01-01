import { GoogleAuthorizationError, localDate } from "./google.js";

export const DEBT_TYPES = ["Credit card", "Medical", "Collections", "Student loan", "Auto loan", "Mortgage", "Personal loan", "Utility", "Taxes", "Other"];
export const MAX_LETTER_BYTES = 5_000_000;

// ---------- Reading details from a letter's text ----------

const AMOUNT = String.raw`\$\s?(\d[\d,]*(?:\.\d{2})?)(?!\d)|(?<![\d,.])(\d[\d,]*\.\d{2})(?!\d)`;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE = String.raw`\b(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`;

// Most specific first: "amount due" alone can mean just this month's payment.
const BALANCE_LABELS = [
  "total amount of (?:the|your) debt(?: now)?", "amount of (?:the|your) debt", "total (?:account )?balance", "(?:new|current|outstanding|statement|remaining|unpaid|payoff) balance",
  "balance (?:due|owed|owing)", "total (?:amount )?(?:due|owed)", "amount (?:owed|owing)", "you (?:now )?owe", "(?<!minimum )amount due", "(?<!previous |prior |opening )balance",
];
const MINIMUM_LABELS = ["minimum (?:monthly )?(?:payment|amount)(?: due)?", "monthly payment(?: amount)?"];
const DUE_LABELS = ["payment due date", "payment (?:is )?due (?:by|on)", "due date", "(?:pay|due|received|respond) (?:by|before)"];
const DATE_LABELS = ["statement date", "(?:letter|notice|invoice|bill(?:ing)?) date", "(?:statement )?closing date", "(?<!due )\\bdate\\s*:"];

const TYPE_WORDS = [
  ["Collections", /debt collector|collection agency|attempt(?:ing)? to collect|original creditor|placed (?:with us )?for collection/i],
  ["Student loan", /student (?:loan|aid)|navient|nelnet|mohela/i],
  ["Mortgage", /mortgage|escrow/i],
  ["Auto loan", /auto(?:mobile)? (?:loan|finance)|vehicle loan/i],
  ["Taxes", /internal revenue|department of revenue|tax (?:due|year|period)/i],
  ["Medical", /hospital|patient|medical|clinic|physician|date of service/i],
  ["Credit card", /credit card|card ?member|credit limit|available credit|cash advance/i],
  ["Utility", /kwh|utility|electric|water service|gas service|meter reading/i],
  ["Personal loan", /personal loan|installment loan|loan (?:number|account)/i],
];

function dateFrom(match) {
  const [, m, d, y, name, day, year] = match;
  const parts = name ? [Number(year), MONTHS.indexOf(name.toLowerCase()), Number(day)] : [y.length === 2 ? 2000 + Number(y) : Number(y), Number(m) - 1, Number(d)];
  const date = new Date(...parts);
  return parts[0] >= 2000 && parts[0] <= 2100 && date.getMonth() === parts[1] && date.getDate() === parts[2] ? localDate(date) : "";
}

// Finds the first value that follows one of the labels closely, trying the labels in order.
function after(text, labels, value, reach, read) {
  for (const label of labels) {
    for (const found of text.matchAll(new RegExp(`(?<![a-z])${label}`, "gi"))) {
      const start = found.index + found[0].length;
      const match = new RegExp(value, "i").exec(text.slice(start, start + reach));
      const result = match && read(match);
      if (result) return result;
    }
  }
  return "";
}

const amountFrom = (match) => {
  const number = Number((match[1] ?? match[2]).replaceAll(",", ""));
  return Number.isFinite(number) ? String(number) : "";
};

function sender(lines) {
  const skip = /\d{3,}|statement|invoice|page \d|^date|^dear|^to:|p\.? ?o\.? box|^re:|notice|account|www\.|@/i;
  return lines.find((line) => /[a-z]{3}/i.test(line) && line.length <= 60 && !skip.test(line)) || "";
}

const normal = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Everything here is a suggestion for the person to check, so unknown details stay blank.
export function readLetter(raw, debts = [], now = new Date()) {
  const text = raw.replace(/[\u00a0\t]/g, " ").replace(/\r/g, "").replace(/ {2,}/g, " ");
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const account = after(text, ["(?:account|acct|reference|ref|loan|file)\\.? ?(?:number|no\\.?|num|#)", "(?:account|card) ending(?: in)?"],
    String.raw`^[ :#.\n]{0,6}([x*•\d][x*•\d -]{2,28}\d)`, 40, (match) => match[1].replace(/\D/g, "").slice(-4));
  const date = after(text, DATE_LABELS, DATE, 40, dateFrom) || [...text.matchAll(new RegExp(DATE, "gi"))].map(dateFrom).find((day) => day && day <= localDate(now)) || "";
  const words = ` ${normal(text)} `;
  const byAccount = account.length === 4 ? debts.filter((debt) => debt.account === account) : [];
  const named = (items) => items.filter((debt) => normal(debt.name).length >= 3 && words.includes(` ${normal(debt.name)} `));
  const byName = named(debts);
  // A different account number means a different debt, even from the same company.
  const match = byAccount.length === 1 ? byAccount[0] : byAccount.length ? named(byAccount)[0]
    : byName.length === 1 && !(account && byName[0].account && byName[0].account !== account) ? byName[0] : undefined;
  return {
    debtId: match?.id ?? "",
    name: sender(lines).slice(0, 100),
    type: TYPE_WORDS.find(([, pattern]) => pattern.test(text))?.[0] ?? "",
    account,
    balance: after(text, BALANCE_LABELS, AMOUNT, 60, amountFrom),
    minimum: after(text, MINIMUM_LABELS, AMOUNT, 60, amountFrom),
    dueDate: after(text, DUE_LABELS, DATE, 40, dateFrom),
    date: date <= localDate(now) ? date : "",
  };
}

// Files a letter under a debt. Returns false when a newer letter already set the balance.
export function applyLetter(debt, letter, details) {
  const letters = debt.letters ?? [];
  const newest = letters.every((item) => item.date <= letter.date);
  debt.letters = [...letters, letter].sort((a, b) => b.date.localeCompare(a.date));
  if (!newest) return false;
  debt.balance = letter.balance;
  for (const key of ["minimum", "account", "type"]) if (details[key] !== undefined) debt[key] = details[key];
  if (details.dueDate) debt.dueDate = details.dueDate;
  else delete debt.dueDate;
  return true;
}

export function groupDebts(debts) {
  return [...DEBT_TYPES, undefined].map((type) => {
    const items = debts.filter((debt) => debt.type === type);
    return { type: type ?? "Not sorted", items, total: items.reduce((sum, debt) => sum + debt.balance, 0) };
  }).filter((group) => group.items.length).sort((a, b) => b.total - a.total);
}

// ---------- Google Drive ----------

const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id";
const EXTENSIONS = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

export class DriveLetterStore {
  constructor(client) {
    this.client = client;
  }

  async request(url, options) {
    try { return await this.client.request(url, options); } catch (error) {
      if (error.status !== 403) throw error;
      throw Object.assign(new Error("Google Drive refused access to letters. Sign out, then sign in again and allow Jayvis to save files it creates in Drive."), { status: 403 });
    }
  }

  async upload(metadata, file, query = "") {
    const boundary = `jayvis-${crypto.randomUUID()}`;
    const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${file.type}\r\n\r\n`, file, `\r\n--${boundary}--\r\n`]);
    const result = await this.request(UPLOAD + query, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body, timeout: 120000 });
    if (typeof result?.id !== "string") throw new Error("Google Drive did not confirm the upload.");
    return result.id;
  }

  // Drive reads the text while converting the scan to a temporary Google Doc.
  async read(file) {
    const id = await this.upload({ name: "Jayvis temporary letter text", mimeType: "application/vnd.google-apps.document" }, file, "&ocrLanguage=en");
    const url = `${FILES}/${encodeURIComponent(id)}`;
    try {
      return await this.request(`${url}/export?mimeType=text%2Fplain`, { as: "text", timeout: 60000 });
    } finally {
      await this.request(url, { method: "DELETE" }).catch(() => this.request(url, { method: "DELETE" })).catch((error) => {
        if (error instanceof GoogleAuthorizationError) throw error;
        if (error.status !== 404) console.warn("A temporary letter document could not be deleted from Google Drive.");
      });
    }
  }

  async folder() {
    const params = new URLSearchParams({ q: "appProperties has { key='jarvis' and value='letters' } and trashed = false", fields: "files(id)", pageSize: "1" });
    const found = (await this.request(`${FILES}?${params}`)).files?.[0]?.id;
    return found ?? (await this.request(`${FILES}?fields=id`, { method: "POST", body: JSON.stringify({
      name: "Jayvis letters", mimeType: "application/vnd.google-apps.folder", appProperties: { jarvis: "letters" },
    }) })).id;
  }

  async save(file, name) {
    return this.upload({ name: `${name}.${EXTENSIONS[file.type]}`, parents: [await this.folder()] }, file);
  }

  // Moves the scan to the Drive trash, where it can still be recovered.
  async remove(id) {
    try { await this.request(`${FILES}/${encodeURIComponent(id)}?fields=id`, { method: "PATCH", body: JSON.stringify({ trashed: true }) }); } catch (error) {
      if (error.status !== 404) throw error;
    }
  }

  link(id) { return `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`; }
}

// Testing mode has no Google Drive, so scans are neither read nor kept.
export class LocalLetterStore {
  async read() { return ""; }
  async save() { return `local-${crypto.randomUUID()}`; }
  async remove() {}
  link() { return ""; }
}

// Shrinks large photos and converts formats Drive can't read; PDFs are sent as they are.
export async function prepareScan(file) {
  if (file.type === "application/pdf") {
    if (file.size > MAX_LETTER_BYTES) throw new Error(`"${file.name}" is over 5 MB. Scan it at a lower quality.`);
    return file;
  }
  if (!file.type.startsWith("image/")) throw new Error(`"${file.name}" is not a photo or PDF.`);
  if (EXTENSIONS[file.type] && file.size <= 2_000_000) return file;
  let image;
  try { image = await createImageBitmap(file); } catch { throw new Error(`"${file.name}" could not be opened. Save it as a JPEG or PDF.`); }
  const scale = Math.min(1, 2600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  // Google recommends at most 2 MB for reading text.
  let blob;
  for (const quality of [.85, .7, .5]) {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= 2_000_000) break;
  }
  if (!blob || blob.size > MAX_LETTER_BYTES) throw new Error(`"${file.name}" is too large. Scan it at a lower quality.`);
  return blob;
}
