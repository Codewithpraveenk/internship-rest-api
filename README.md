# Internship REST API

A Node.js and Express 5 API for internship listings. SQLite stores changes across restarts. The first run imports six fictional records from `internships.json`.

## Run locally

Requires Node.js 24 or newer.

```sh
npm ci
npm start
```

Open [the first page of records](http://127.0.0.1:3000/api/internships?page=1&limit=2). By default the API listens on `127.0.0.1:3000` and saves data to `data/internships.sqlite`. Set `PORT`, `HOST`, or `DB_PATH` to override these defaults.

## Endpoints

| Method | Path | Success |
| --- | --- | --- |
| GET | `/api/internships?page=1&limit=10` | 200 · Records and pagination |
| GET | `/api/internships/:id` | 200 · One record |
| POST | `/api/internships` | 201 · Created record and a Location header |
| PUT | `/api/internships/:id` | 200 · Fully replaced record |
| PATCH | `/api/internships/:id` | 200 · Partially updated record |
| DELETE | `/api/internships/:id` | 204 · Empty response |

Pages start at 1, sort by ascending ID, and accept up to 100 records. A page beyond the last returns an empty `data` array.

## Data model

The writable fields are `title`, `employer`, `domain`, `mode`, `location`, `duration`, and `description`. All are nonempty strings and required for POST and PUT. PATCH accepts any nonempty subset. `mode` accepts `Remote`, `Hybrid`, or `On-site`. SQLite generates the integer `id` and UTC timestamps `createdAt` and `updatedAt`.

Send writes with `Content-Type: application/json`. For example, save this body to a file or use it in your API client.

```json
{
  "title": "Frontend Engineering Intern",
  "employer": "Juniper Labs",
  "domain": "Engineering",
  "mode": "Hybrid",
  "location": "Bengaluru",
  "duration": "12 weeks",
  "description": "Build and test responsive web interfaces."
}
```

A successful single-record response wraps the record in `data`. Lists also include `pagination` with `page`, `limit`, `total`, and `totalPages`. Errors use an `error` object with `code`, `message`, and optional field-level `details`.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Check the supplied internship fields.",
    "details": { "mode": "Choose one of Remote, Hybrid, On-site." }
  }
}
```

The API returns 400 for invalid IDs, pagination, JSON, or fields, 404 for missing resources, 413 for oversized bodies, and 415 for unsupported request content types.

