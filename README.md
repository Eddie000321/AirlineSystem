# Airline Ticketing Prototype

**An Oracle 12c, PL/SQL, Node.js, and Express prototype for searching flights,
selecting seats, issuing tickets, and managing a booking by PNR.**

![Oracle](https://img.shields.io/badge/Oracle-12c-F80000?logo=oracle&logoColor=white)
[![Portfolio entry](https://img.shields.io/badge/Portfolio-Project_Entry-006f9c)](https://eddie000321.github.io/#project-airline-booking-system)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?logo=node.js&logoColor=white)
![PL/SQL](https://img.shields.io/badge/PL%2FSQL-schema_%2B_packages-006f9c)
![Status](https://img.shields.io/badge/status-course_prototype-6b5cff)

<p align="center">
  <img width="920" alt="Airline ticketing portal with flight search, booking, PNR lookup, and seat selection" src="https://github.com/user-attachments/assets/ced9e0fe-d5db-4855-a306-e4419c1e5d49" />
</p>

The browser interface calls a small Express API backed by Oracle. The database
script creates the schema, keys, constraints, indexes, triggers, functions,
procedures, package, deterministic seed data, and a five-step PL/SQL validation
block in one reviewable artifact.

## At a glance

| Area | Evidence |
| --- | --- |
| Booking flow | Flight search → cabin and seat selection → ticket issue → PNR management |
| Database | 9 domain/audit tables, sequences, restrictive constraints, indexes, and triggers |
| PL/SQL | 2 standalone functions, 2 standalone procedures, and `pkg_booking` helpers |
| API | Express routes for flights, seats, create/read/update/cancel booking operations |
| Verification | Node tests on a simulated database, and a self-contained PL/SQL validation block with five observable checks |
| Boundary | Course prototype; requires Oracle, and the Node tests do not connect to a real one |

## Booking flow

```mermaid
flowchart LR
    Search[Search route and date] --> Flight[Choose flight and cabin]
    Flight --> Seat[Choose available seat]
    Seat --> Book[Create customer, booking, and ticket]
    Book --> PNR[Return PNR and ticket number]
    PNR --> Manage[Lookup, change seat, or cancel]
    Manage --> Audit[(Oracle ticket audit)]
```

<details>
<summary><strong>More interface views</strong></summary>

### Cabin and seat selection

<img width="920" alt="First-class seat selection with availability indicators" src="https://github.com/user-attachments/assets/a7994560-74a1-483e-91c3-91c6ea9aa172" />

### Booking management

<img width="920" alt="PNR booking lookup with seat-change and cancellation actions" src="https://github.com/user-attachments/assets/d14a7975-c36d-4ffe-b958-e5f5bfc8ca95" />

</details>

## Quick start

### 1. Prepare Oracle

Run the integrated schema and validation script from SQL*Plus or SQL Developer:

```sql
@sql/assignment_ready.sql
```

For the browser demo, load the rerunnable UI-aligned seed:

```sql
@sql/seed_front_demo.sql
```

The demo seed creates YYZ routes to YVR, YUL, LAX, and JFK, 60 days of `FD*`
flights, and seat layouts for Economy, Business, and First cabins.

### 2. Configure and run the API

```bash
cp .env.sample .env
npm install
npm run dev
npm test   # simultaneous bookings on a simulated database, and safe display of passenger names
```

Set the Oracle host, port, service name or SID, username, and password in the
local `.env`. Commit only `.env.sample`; never commit a working credential file.
The app is served at `http://localhost:3000` by default.

## Project layout

| Path | Purpose |
| --- | --- |
| `public/` | Single-page flight search, seat map, issue, and PNR-management UI |
| `src/server.js` | Express entry point, Oracle pool lifecycle, static-file delivery |
| `src/routes/` | Health, flight, seat, and booking routes |
| `src/controllers/` | Request validation and response shaping |
| `src/services/` | Transactional Oracle queries and booking operations |
| `sql/assignment_ready.sql` | Schema, constraints, indexes, PL/SQL, seed data, validation block |
| `sql/seed_front_demo.sql` | Rerunnable frontend-aligned route, flight, and seat seed |
| `.env.sample` | Public configuration template without credentials |

## API overview

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service health |
| `GET` | `/api/flights?from=YYZ&to=YVR&date=YYYY-MM-DD` | Search scheduled flights |
| `GET` | `/api/seats?flightId=1&cabin=ECONOMY` | Read the seat map for one flight and cabin |
| `POST` | `/api/bookings` | Create the customer, booking, and ticket transaction |
| `GET` | `/api/bookings/:pnr` | Retrieve one booking by PNR |
| `PUT` | `/api/bookings/:pnr/seat` | Move the active ticket to another available seat |
| `DELETE` | `/api/bookings/:pnr` | Cancel the booking and void its ticket |

## Database artifacts

- Tables: airport, aircraft, route, flight, seat layout, customer, booking,
  ticket, and ticket audit.
- Sequences and triggers assign identifiers and capture ticket history.
- Functions report available seats and booking totals.
- Procedures update customer contact data and cancel a booking.
- `pkg_booking` groups create/cancel operations and reporting functions.
- The unique index `uq_ticket_active_seat` allows one active ticket per seat, even for
  bookings at the same moment. To add it to an existing database, run only that
  statement from `sql/assignment_ready.sql`.
- The Node service commits booking changes atomically and rolls back failed
  create, seat-change, and cancellation operations.

## Known limits

- The Node tests simulate the database. The seat lock and the unique index have not
  been run on a live Oracle instance.
- Authentication, authorization, payment processing, idempotency keys, and
  production observability are outside this course prototype.
- The random six-character PNR generator is suitable for a demo only; a
  production service would require collision handling and stronger lifecycle
  controls.
