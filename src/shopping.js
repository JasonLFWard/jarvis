// Combines shopping items: "1 cup rice" twice is "2 cups rice", while plain "Rice" stays a single line.
const VULGAR = { "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8" };
// Each unit lists every accepted spelling; full words also have a plural to switch to.
const UNITS = [
  ["cup", "cups"], ["tablespoon", "tablespoons", "tbsp", "tbsps", "tbs"], ["teaspoon", "teaspoons", "tsp", "tsps"],
  ["ounce", "ounces", "oz"], ["pound", "pounds", "lb", "lbs"], ["gram", "grams", "g"], ["kilogram", "kilograms", "kg"],
  ["milliliter", "milliliters", "millilitre", "millilitres", "ml"], ["liter", "liters", "litre", "litres", "l"],
  ["pint", "pints"], ["quart", "quarts"], ["gallon", "gallons"], ["clove", "cloves"], ["can", "cans"], ["tin", "tins"], ["jar", "jars"],
  ["package", "packages", "pkg"], ["packet", "packets"], ["bag", "bags"], ["box", "boxes"], ["bottle", "bottles"], ["slice", "slices"],
  ["pinch", "pinches"], ["dash", "dashes"], ["handful", "handfuls"], ["bunch", "bunches"], ["head", "heads"], ["stick", "sticks"],
  ["stalk", "stalks"], ["sprig", "sprigs"], ["piece", "pieces"],
];
const unitOf = new Map(UNITS.flatMap((names) => names.map((name) => [name, names[0]])));
const plurals = new Map([...UNITS.map(([one, many]) => [one, many]), ["litre", "litres"], ["millilitre", "millilitres"]]);

const NUMBER = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?`;
const AMOUNT = String.raw`(${NUMBER})(?:\s*(?:-|–|to)\s*(${NUMBER}))?`;
const WORD = [...unitOf.keys()].sort((a, b) => b.length - a.length).join("|");
const LEADING = new RegExp(String.raw`^${AMOUNT}(?:\s*(${WORD})\b\.?(?=\s|$)|(?=\s|\())\s*(.+)$`, "i");
const TRAILING = new RegExp(String.raw`^(.*[^\s,:(–-])(?:\s*[,:(–-]\s*|\s+)${AMOUNT}\s*(${WORD})\.?\)?$`, "i");
const TIMES = /^(.+?)\s*[x×]\s*(\d+)$/i;

function toNumber(text) {
  return text.replaceAll(",", "").trim().split(/\s+/).reduce((sum, part) => {
    const [top, bottom] = part.split("/").map(Number);
    return sum + (bottom === undefined ? top : top / bottom);
  }, 0);
}

function toText(value, decimal) {
  const whole = Math.floor(value + 1e-6), rest = value - whole;
  if (rest < 1e-6) return String(whole);
  const fraction = !decimal && Object.values(VULGAR).find((text) => Math.abs(toNumber(text) - rest) < 1e-6);
  return fraction ? `${whole ? `${whole} ` : ""}${fraction}` : String(Number(value.toFixed(2)));
}

const plainName = (name) => name.toLowerCase().replace(/^of\s+/, "").replace(/\s+/g, " ").replace(/([^s])s$/, "$1").trim();

export function parseItem(line) {
  const text = line.replace(/\s+/g, " ").trim().replace(/(\d)?\s?([½⅓⅔¼¾⅛⅜⅝⅞])/g, (_, digit, mark) => `${digit ? `${digit} ` : ""}${VULGAR[mark]}`);
  const amount = (low, high) => [toNumber(low), toNumber(high ?? low)];
  const build = (style, range, unit, name) => ({
    style, range, unit: unit || "", name, decimal: text.includes("."),
    key: `${style === "times" ? "" : unitOf.get(unit?.toLowerCase()) || ""}|${plainName(name)}`,
  });
  let match = LEADING.exec(text), item = null;
  if (match) item = build("leading", amount(match[1], match[2]), match[3], match[4]);
  else if ((match = TRAILING.exec(text))) item = build("trailing", amount(match[2], match[3]), match[4], match[1]);
  else if ((match = TIMES.exec(text))) item = build("times", amount(match[2]), "", match[1]);
  // An amount written some other way ("Juice of 1 lemon") can't be added up, so it is counted.
  else if (/\d/.test(text)) item = build("times", [1, 1], "", text);
  if (item && item.range.every((value) => Number.isFinite(value) && value > 0)) return item;
  return { style: "plain", key: `|${plainName(text)}`, text: line };
}

export function formatItem(item) {
  if (item.style === "plain") return item.text;
  const [low, high] = item.range, amount = toText(low, item.decimal) + (high > low ? `-${toText(high, item.decimal)}` : "");
  if (item.style === "times") return high > 1 ? `${item.name} ×${amount}` : item.name;
  const spaced = item.unit && !(item.unit.length <= 2 && /^[gkml]+$/i.test(item.unit)) ? " " : "";
  const unit = high > 1 && plurals.has(item.unit.toLowerCase()) ? plurals.get(item.unit.toLowerCase()) : item.unit;
  return item.style === "trailing" ? `${item.name}, ${amount}${spaced}${unit}` : `${amount}${unit ? `${spaced}${unit}` : ""} ${item.name}`;
}

function addSource(current, source) {
  const names = current ? current.split(", ") : [];
  const next = names.includes(source) ? current : [...names, source].join(", ");
  return next.length <= 200 ? next : current;
}

// Adds a line to the list "count" times, folding it into a matching item that isn't ticked off yet.
export function addToShopping(list, line, source, count = 1) {
  const item = parseItem(line), counted = item.style !== "plain";
  const add = () => list.push({
    id: crypto.randomUUID(), name: counted && count > 1 ? formatItem({ ...item, range: item.range.map((value) => value * count) }) : line, source, checked: false,
  });
  const match = list.find((entry) => {
    if (entry.checked) return false;
    const other = parseItem(entry.name);
    return other.key === item.key && (other.style === "plain") === !counted;
  });
  if (!match) { add(); return; }
  if (counted) {
    const other = parseItem(match.name);
    const name = formatItem({
      ...other, decimal: other.decimal || item.decimal, name: item.name.length > other.name.length && plainName(item.name) === plainName(other.name) ? item.name : other.name,
      range: other.range.map((value, index) => value + item.range[index] * count),
    });
    if (name.length > 500) { add(); return; }
    match.name = name;
  }
  match.source = addSource(match.source, source);
}
