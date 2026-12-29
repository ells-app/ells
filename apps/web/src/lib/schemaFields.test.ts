import { describe, expect, it } from "vitest";
import { fieldsToSchema, newField, schemaToFields, type Field } from "./schemaFields";

const nested = {
  type: "object",
  properties: {
    title: { type: "string" },
    score: { type: "number" },
    count: { type: "integer" },
    ok: { type: "boolean" },
    verdict: { enum: ["pass", "fail"] },
    tags: { type: "array", items: { type: "string" } },
    meta: { type: "object", properties: { lang: { type: "string" } }, required: ["lang"] },
    issues: {
      type: "array",
      items: { type: "object", properties: { line: { type: "integer" }, note: { type: "string" } }, required: ["line"] },
    },
  },
  required: ["title", "score", "verdict"],
};

describe("output_schema rows <-> JSON Schema subset", () => {
  it("round-trips a nested schema exactly", () => {
    const fields = schemaToFields(nested);
    expect(fields).not.toBeNull();
    expect(fieldsToSchema(fields as Field[])).toEqual(nested);
  });

  it("reads rows in property order with required flags and nesting", () => {
    const fields = schemaToFields(nested) as Field[];
    expect(fields.map((f) => f.name)).toEqual(["title", "score", "count", "ok", "verdict", "tags", "meta", "issues"]);
    expect(fields.map((f) => f.required)).toEqual([true, true, false, false, true, false, false, false]);
    expect(fields[4]).toMatchObject({ type: "enum", values: ["pass", "fail"] });
    expect(fields[5]).toMatchObject({ type: "array", itemType: "string" });
    expect(fields[6].children.map((c) => c.name)).toEqual(["lang"]);
    expect(fields[7]).toMatchObject({ type: "array", itemType: "object" });
    expect(fields[7].children.map((c) => c.name)).toEqual(["line", "note"]);
  });

  it("treats no schema as no rows and drops the schema when no named field is left", () => {
    expect(schemaToFields(undefined)).toEqual([]);
    expect(schemaToFields({})).toEqual([]);
    expect(fieldsToSchema([])).toBeUndefined();
    expect(fieldsToSchema([newField(""), newField("   ")])).toBeUndefined();
  });

  it("ignores blank rows while keeping the others", () => {
    const rows = [{ ...newField("a"), type: "number" as const }, newField("")];
    expect(fieldsToSchema(rows)).toEqual({ type: "object", properties: { a: { type: "number" } }, required: ["a"] });
  });

  it("refuses (null) what rows cannot express, so nothing is silently dropped", () => {
    expect(schemaToFields({ type: "string" })).toBeNull();
    expect(schemaToFields({ type: "object", properties: { a: { type: "string", description: "x" } } })).toBeNull();
    expect(schemaToFields({ type: "object", properties: { a: { enum: [1, 2] } } })).toBeNull();
    expect(schemaToFields({ type: "object", properties: { a: { type: "date" } } })).toBeNull();
    expect(schemaToFields({ type: "object", properties: {}, required: ["missing"] })).toBeNull();
    expect(schemaToFields({ type: "object", additionalProperties: false })).toBeNull();
    expect(schemaToFields({ type: "array", items: { type: "string" } })).toBeNull();
    expect(schemaToFields(["x"])).toBeNull();
  });
});
