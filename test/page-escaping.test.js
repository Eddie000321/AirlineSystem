const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Runs the real page script with stand-in page elements and a stand-in API.
function openPage(answers) {
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        value: '',
        innerHTML: '',
        textContent: '',
        classList: { add() {}, remove() {} },
        addEventListener() {},
        querySelectorAll: () => []
      });
    }
    return elements.get(id);
  };
  const context = vm.createContext({
    window: {},
    document: { getElementById: element },
    URLSearchParams,
    fetch: async (url) => ({
      ok: true,
      json: async () => answers[Object.keys(answers).find((part) => url.includes(part))] ?? []
    })
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8'), context);
  return { context, element };
}

test('a passenger name with HTML is shown as text', async () => {
  const { context, element } = openPage({
    '/api/bookings/': {
      pnr: 'ABC123',
      status: 'CONFIRMED',
      flight: { id: 1, number: 'AC101', departure: '08:00', arrival: '10:00' },
      ticket: { seatNo: '12A', cabin: 'ECONOMY' },
      passenger: { name: `<img src=x onerror="alert(1)"> O'Brien & Lee` }
    }
  });
  element('pnrLookup').value = 'ABC123';
  await context.lookupBooking();

  const shown = element('bookingSummary').innerHTML;
  assert.match(shown, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; O&#39;Brien &amp; Lee · Seat 12A \(ECONOMY\)/);
  assert.doesNotMatch(shown, /<img/);
  assert.match(shown, /<strong>AC101<\/strong>/);
});

test('flight details are escaped and still build their buttons', async () => {
  const flight = { flightId: 7, flightNumber: '<b>AC7</b>', departureTs: '1', arrivalTs: '2', departureCode: 'YYZ', arrivalCode: 'YVR' };
  const { context, element } = openPage({ '/api/flights': [flight] });
  await context.searchFlights();

  assert.match(element('flights').innerHTML, /<strong>&lt;b&gt;AC7&lt;\/b&gt;<\/strong>/);
  assert.match(element('flights').innerHTML, /<button data-flight="7" data-cabin="FIRST" data-label="First">/);
});
