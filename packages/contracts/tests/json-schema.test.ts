import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutRefs } from "../src/json-schema.ts";

test("references become what they point to, with their own words on top", () => {
    const shape = { type: "string", enum: ["a", "b"], description: "The first." };
    assert.deepEqual(withoutRefs({
        type: "object",
        properties: {
            list: { type: "array", items: { type: "object", properties: { "x/y": shape } } },
            again: { $ref: "#/properties/list/items/properties/x~1y", description: "The second." },
            whole: { $ref: "#/properties/list" },
            named: { $ref: "#/$defs/n" },
            // A property of this name, not a reference.
            $ref: { type: "string" },
        },
        $defs: { n: { anyOf: [{ $ref: "#/properties/again" }, { type: "null" }] } },
    }), {
        type: "object",
        properties: {
            list: { type: "array", items: { type: "object", properties: { "x/y": shape } } },
            again: { ...shape, description: "The second." },
            whole: { type: "array", items: { type: "object", properties: { "x/y": shape } } },
            named: { anyOf: [{ ...shape, description: "The second." }, { type: "null" }] },
            $ref: { type: "string" },
        },
    });
});

test("a shape that contains itself ends, and a reference to nothing allows anything", () => {
    assert.deepEqual(withoutRefs({ properties: { node: { type: "object", properties: { child: { $ref: "#/properties/node" } } }, lost: { $ref: "#/nowhere/at/all" } } }), {
        properties: { node: { type: "object", properties: { child: { type: "object", properties: { child: {} } } } }, lost: {} },
    });
});
