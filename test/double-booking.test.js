const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pool = require('../src/db/pool');

// These tests need no Oracle server. FakeOracle keeps the three rules that decide a
// race for a seat: FOR UPDATE row locks, the unique index on active seats, and
// changes that other sessions see only after commit.
class FakeOracle {
  constructor({ activeSeatIndex = true } = {}) {
    this.activeSeatIndex = activeSeatIndex;
    this.seats = { '12A': 'ECONOMY', '12B': 'ECONOMY', '1A': 'FIRST' };
    this.tables = { customer: [], booking: [], ticket: [] };
    this.locks = new Map();
    this.nextId = 1;
  }

  connect() {
    return new Session(this);
  }

  activeSeats() {
    return this.tables.ticket.filter((t) => t.status === 'ACTIVE').map((t) => t.seatNo);
  }
}

class Session {
  constructor(db) {
    this.db = db;
    this.changes = [];
    this.held = [];
  }

  async lock(key) {
    while (this.db.locks.has(key) && this.db.locks.get(key).session !== this) {
      await this.db.locks.get(key).released;
    }
    if (this.db.locks.has(key)) return;
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    this.db.locks.set(key, { session: this, released });
    this.held.push(() => { this.db.locks.delete(key); release(); });
  }

  // A second entry for a seat waits for the first session, then fails if it committed.
  async addToSeatIndex(seatNo) {
    if (!this.db.activeSeatIndex) return;
    await this.lock(`index ${seatNo}`);
    if (this.db.activeSeats().includes(seatNo)) {
      const message = 'ORA-00001: unique constraint (AIRLINE.UQ_TICKET_ACTIVE_SEAT) violated';
      throw Object.assign(new Error(message), { errorNum: 1 });
    }
  }

  async execute(sql, binds = {}) {
    await new Promise((resolve) => { setImmediate(resolve); });
    const { tables } = this.db;
    if (/^BEGIN NULL/.test(sql)) return {};
    if (/FROM seat_layout/.test(sql)) {
      const cabin = this.db.seats[binds.seatNo];
      if (cabin && /FOR UPDATE/.test(sql)) await this.lock(`seat ${binds.seatNo}`);
      return { rows: cabin ? [{ CABIN_CLASS: cabin }] : [] };
    }
    if (/COUNT\(\*\)/.test(sql)) {
      return { rows: [{ CNT: this.db.activeSeats().filter((seat) => seat === binds.seatNo).length }] };
    }
    if (/CASE :cabin/.test(sql)) return { rows: [{ FARE: 320 }] };
    if (/INSERT INTO customer/.test(sql)) return this.insert('customer', {}, 'customerId');
    if (/INSERT INTO booking/.test(sql)) return this.insert('booking', { pnr: binds.pnr }, 'bookingId');
    if (/INSERT INTO ticket/.test(sql)) {
      await this.addToSeatIndex(binds.seatNo);
      const { bookingId, seatNo } = binds;
      return this.insert('ticket', { bookingId, seatNo, status: 'ACTIVE' }, 'ticketNumber');
    }
    if (/SET seat_no/.test(sql)) {
      await this.addToSeatIndex(binds.seatNo);
      this.changes.push(() => {
        tables.ticket.find((t) => t.bookingId === binds.bookingId).seatNo = binds.seatNo;
      });
      return { outBinds: { newSeat: [binds.seatNo] } };
    }
    if (/WHERE b\.pnr_code/.test(sql)) {
      const booking = tables.booking.find((b) => b.pnr === binds.pnr);
      return { rows: booking ? [{ BOOKING_ID: booking.id, PNR_CODE: booking.pnr, FLIGHT_ID: 1 }] : [] };
    }
    if (/UPDATE booking/.test(sql)) {
      const booking = tables.booking.find((b) => b.pnr === binds.pnr);
      return { rowsAffected: booking ? 1 : 0, outBinds: { bookingId: [booking?.id] } };
    }
    if (/SET status = 'VOID'/.test(sql)) {
      this.changes.push(() => {
        tables.ticket.find((t) => t.bookingId === binds.bookingId).status = 'VOID';
      });
      return {};
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  }

  insert(table, row, outName) {
    const id = this.db.nextId;
    this.db.nextId += 1;
    this.changes.push(() => this.db.tables[table].push({ id, ...row }));
    return { outBinds: { [outName]: [id] } };
  }

  async commit() {
    this.changes.forEach((apply) => apply());
    this.end();
  }

  async rollback() {
    this.end();
  }

  async close() {
    this.end();
  }

  end() {
    this.changes = [];
    this.held.splice(0).forEach((release) => release());
  }
}

let db;
pool.getConnection = async () => db.connect();
const bookings = require('../src/services/bookingService');

const book = (seatNo, name = 'Passenger') =>
  bookings.createBooking({ flightId: 1, seatNo, passengerName: name, passengerContact: 'test@example.com' });

const outcomes = async (requests) =>
  (await Promise.allSettled(requests))
    .map((r) => (r.status === 'fulfilled' ? 'ok' : `${r.reason.statusCode} ${r.reason.message}`))
    .sort();

test('two people booking one seat at the same moment: one gets it', async () => {
  for (const activeSeatIndex of [true, false]) {
    db = new FakeOracle({ activeSeatIndex });
    assert.deepEqual(await outcomes([book('12A', 'Alice'), book('12A', 'Bob')]), ['409 Seat already taken', 'ok']);
    assert.deepEqual(db.activeSeats(), ['12A']);
    // The refused request leaves no customer or booking behind.
    assert.equal(db.tables.customer.length, 1);
    assert.equal(db.tables.booking.length, 1);
  }
});

test('different seats can be booked at the same moment', async () => {
  db = new FakeOracle();
  assert.deepEqual(await outcomes([book('12A'), book('12B')]), ['ok', 'ok']);
});

test('a seat sold outside this API is refused by the database index', async () => {
  db = new FakeOracle();
  // pkg_booking or a manual INSERT adds the ticket after the availability check.
  const connect = db.connect.bind(db);
  db.connect = () => {
    const session = connect();
    const execute = session.execute.bind(session);
    session.execute = async (sql, binds) => {
      if (/INSERT INTO ticket/.test(sql)) db.tables.ticket.push({ bookingId: 99, seatNo: '12A', status: 'ACTIVE' });
      return execute(sql, binds);
    };
    return session;
  };
  await assert.rejects(book('12A'), { statusCode: 409, message: 'Seat already taken' });
  assert.equal(db.tables.booking.length, 0);
});

test('two people changing to one seat: one gets it, and the old seat is free again', async () => {
  db = new FakeOracle();
  const first = await book('12A');
  const second = await book('12B');
  assert.deepEqual(
    await outcomes([bookings.updateSeat(first.pnr, '1A'), bookings.updateSeat(second.pnr, '1A')]),
    ['409 Seat already taken', 'ok']
  );
  assert.equal(db.activeSeats().filter((seat) => seat === '1A').length, 1);
  await assert.rejects(bookings.updateSeat(first.pnr, '99Z'), { statusCode: 404 });
});

test('a cancelled seat can be sold again', async () => {
  db = new FakeOracle();
  const { pnr } = await book('12A');
  await bookings.cancelBooking(pnr);
  assert.equal((await book('12A')).seatNo, '12A');
});

test('other database errors are not reported as a taken seat', async () => {
  db = new FakeOracle();
  const connect = db.connect.bind(db);
  db.connect = () => {
    const session = connect();
    const execute = session.execute.bind(session);
    session.execute = async (sql, binds) => {
      if (/INSERT INTO booking/.test(sql)) {
        throw Object.assign(new Error('ORA-00001: unique constraint (AIRLINE.UQ_BOOKING_PNR) violated'), { errorNum: 1 });
      }
      return execute(sql, binds);
    };
    return session;
  };
  await assert.rejects(book('12A'), /UQ_BOOKING_PNR/);
});

test('the schema creates the index that the API looks for', () => {
  const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
  const [, name] = read('src', 'services', 'bookingService.js').match(/ACTIVE_SEAT_INDEX = '(\w+)'/);
  assert.match(read('sql', 'assignment_ready.sql'), new RegExp(`CREATE UNIQUE INDEX ${name} ON ticket`, 'i'));
});
