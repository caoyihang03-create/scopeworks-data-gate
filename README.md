# ScopeWorks Data Gate

A zero-dependency, deterministic CSV migration quality gate for small CRM exports. It is a **preflight tool**, not an importer, not an AI mapper, and not a substitute for customer-specific schema checks or backup procedures. All provided example records are fictional.

## Run

Node.js 20 or later. No installation dependencies.

```sh
npm test
npm run demo
node bin/gate.mjs --input examples/contacts.csv --schema examples/schema.json --out import-ready.csv --allow-partial
```

The example deliberately includes invalid and duplicate records. Without `--allow-partial`, a validation failure exits **2** and does not write any output; a dry run never writes a file. System, malformed CSV or schema errors exit **1**; a passing or explicitly allowed partial run exits **0**. The output path must not already exist. Machine-readable JSON goes to stdout.

## Design

- Strict state-machine parser: UTF-8 with optional BOM; CR, LF, CRLF; quoted multiline cells and escaped double quotes; rejects malformed quoting and ambiguous headers.
- Explicit source-to-target mapping and field types (`text`, `email`, `integer`, `date`, `enum`), required values and user-selected required key. Whitespace trimmed; integer canonicalization uses BigInt; email domain lowercased; calendar dates round-trip validated.
- Two-pass duplicate check rejects **every** row in a colliding normalized key group, even a duplicate with other invalid fields. No accidental first-row-wins policy. A second check rejects collisions introduced by spreadsheet-safe serialization.
- Every record belongs to exactly one accepted/rejected bucket. Record numbers are logical CSV records (header = 1), not physical lines when cells contain newlines. The report includes codes and record numbers, not original values.
- Deterministic output uses fixed schema order and input record order; same input, schema and options provide byte-identical output. This is not destination-level idempotency: CRM upsert and cross-file collision checking must be handled by the importer.
- Spreadsheet-safe mode prefixes risky formula-like text cells with an apostrophe, reports the count, and leaves strictly canonical signed integers intact. CSV quoting alone is not a safeguard. Use `--raw` only for a trusted machine-to-machine importer that does not evaluate formulas. Apostrophes change the serialized cell value; review destination behavior before import. No universal spreadsheet security guarantee.

## Mapping example

```json
{
  "key": "external_id",
  "fields": [
    {"name":"external_id","source":"ID","type":"text","required":true},
    {"name":"email","source":"Email","type":"email","required":true}
  ]
}
```

## Limitations

Works in memory on UTF-8 CSV with comma delimiter, case-sensitive source names and keys. Email validation is intentionally a basic shape check, not deliverability verification. No PII is included in the rejection report; output CSV may contain personal data, so store and transport it securely. There is no network access, destination authentication, or database mutation. Keep source files and backups; independently test an import in staging.

MIT licensed. Contributions should use synthetic examples and include tests.
