/**
 * Row-based view of `output_schema`. The stored form is a JSON Schema subset (RESEARCH L4):
 * object / array / string / number / integer / boolean / enum, nested. Anything the rows
 * cannot express (extra keys such as "description") is edited in the "원본 JSON" tab instead.
 */

export type ScalarType = "string" | "number" | "integer" | "boolean";
export type FieldType = ScalarType | "enum" | "object" | "array";
export type ItemType = ScalarType | "object";

export interface Field {
  name: string;
  type: FieldType;
  required: boolean;
  values: string[]; // enum
  children: Field[]; // object, or array of object
  itemType: ItemType; // array
}

export type Schema = Record<string, unknown>;

export const SCALARS: ScalarType[] = ["string", "number", "integer", "boolean"];
export const FIELD_TYPES: FieldType[] = ["string", "number", "integer", "boolean", "enum", "object", "array"];

export function newField(name = ""): Field {
  return { name, type: "string", required: true, values: [], children: [], itemType: "string" };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isScalar = (v: unknown): v is ScalarType => typeof v === "string" && (SCALARS as string[]).includes(v);

type Parsed = Omit<Field, "name" | "required">;

/** One schema node -> field body, or null when the rows cannot represent it losslessly. */
function parseNode(node: unknown): Parsed | null {
  if (!isObj(node)) return null;
  const keys = Object.keys(node);
  const base = { values: [], children: [], itemType: "string" as ItemType };
  if ("enum" in node) {
    const values = node.enum;
    if (keys.length !== 1 || !Array.isArray(values) || values.length === 0 || !values.every((v) => typeof v === "string")) {
      return null;
    }
    return { ...base, type: "enum", values: values as string[] };
  }
  if (isScalar(node.type)) return keys.length === 1 ? { ...base, type: node.type } : null;
  if (node.type === "object") {
    const children = parseObject(node);
    return children ? { ...base, type: "object", children } : null;
  }
  if (node.type === "array") {
    if (keys.some((k) => k !== "type" && k !== "items") || !isObj(node.items)) return null;
    const items = node.items;
    if (isScalar(items.type) && Object.keys(items).length === 1) return { ...base, type: "array", itemType: items.type };
    if (items.type === "object") {
      const children = parseObject(items);
      return children ? { ...base, type: "array", itemType: "object", children } : null;
    }
    return null;
  }
  return null;
}

function parseObject(node: Record<string, unknown>): Field[] | null {
  if (Object.keys(node).some((k) => k !== "type" && k !== "properties" && k !== "required")) return null;
  const props = node.properties ?? {};
  if (!isObj(props)) return null;
  const required = node.required ?? [];
  if (!Array.isArray(required) || !required.every((r) => typeof r === "string" && r in props)) return null;
  const fields: Field[] = [];
  for (const [name, sub] of Object.entries(props)) {
    const parsed = parseNode(sub);
    if (!parsed) return null;
    fields.push({ name, required: required.includes(name), ...parsed });
  }
  return fields;
}

/** Top level schema -> rows. `[]` for no schema, null when only the raw JSON tab can edit it. */
export function schemaToFields(schema: unknown): Field[] | null {
  if (schema === undefined || schema === null) return [];
  if (!isObj(schema)) return null;
  if (Object.keys(schema).length === 0) return [];
  if (schema.type !== "object") return null;
  return parseObject(schema);
}

function nodeSchema(f: Pick<Field, "type" | "values" | "children" | "itemType">): Schema {
  switch (f.type) {
    case "enum":
      return { enum: [...f.values] };
    case "object":
      return objectSchema(f.children);
    case "array":
      return { type: "array", items: f.itemType === "object" ? objectSchema(f.children) : { type: f.itemType } };
    default:
      return { type: f.type };
  }
}

function objectSchema(fields: Field[]): Schema {
  const properties: Record<string, Schema> = {};
  const required: string[] = [];
  for (const f of fields) {
    const name = f.name.trim();
    if (!name || name in properties) continue; // blank rows are still being typed; duplicates collapse
    properties[name] = nodeSchema(f);
    if (f.required) required.push(name);
  }
  return required.length ? { type: "object", properties, required } : { type: "object", properties };
}

/** Rows -> stored schema. `undefined` when no named field exists (so the key can be dropped from config). */
export function fieldsToSchema(fields: Field[]): Schema | undefined {
  const schema = objectSchema(fields);
  return Object.keys(schema.properties as object).length === 0 ? undefined : schema;
}
