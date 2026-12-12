// Local preview only: stands in for the server with made-up stores.
(function () {
  var mk = function (o) { return Object.assign({ id: 'id-' + Math.random().toString(36).slice(2), kind: 'shop', online: false, status: 'live', source: 'manual', country: 'United States', lat: 41.88, lon: -87.63 }, o); };
  var plan = /plan=pro/.test(location.search) ? 'pro' : /plan=plus/.test(location.search) ? 'plus' : 'free';
  var S = {
    ok: true, shop: 'maple-goods.myshopify.com', name: 'Maple Goods', email: 'hello@maplegoods.com', domain: 'maplegoods.com', plan: plan, free_limit: 10, plus_limit: 250, hard_limit: 5000, limit: plan === 'pro' ? 5000 : plan === 'plus' ? 250 : 10, locations_ok: false, last_sheet_at: null,
    settings: { intake_faire: plan === 'pro', intake_tag: plan === 'pro' ? 'wholesale' : '', notify_on: true, notify_email: '', apply_on: plan === 'pro', sheet_url: '' },
    client_id: 'demo', orders_ok: plan === 'pro', email_ready: true, world_pins: false, last_intake_at: plan === 'pro' ? '2026-12-09T14:20:00Z' : null, requests: [],
    stockists: [
      mk({ name: 'Maple & Main Pet Supply', address: '123 N Main St', city: 'Chicago', st: 'IL', region: 'Illinois', zip: '60601', website: 'https://mapleandmain.com', online: true, tags: ['Full collection', 'Gift shop'], hours: 'Tue to Sun, 10 to 6' }),
      mk({ name: 'The Wagging Tail', address: '1900 W Hubbard St', city: 'Chicago', st: 'IL', region: 'Illinois', zip: '60622' }),
      mk({ name: 'Biscuit & Co.', kind: 'online', city: 'Austin', st: 'TX', region: 'Texas', lat: null, lon: null, website: 'https://biscuitandco.com' }),
      mk({ name: 'Harbor Dog Goods', address: '77 Pike St', city: 'Seattle', st: 'WA', region: 'Washington', zip: '98101', status: 'hidden' }),
      mk({ name: 'Biche Dogshop', address: '26 Rue Jean Jaurès', city: 'Nantes', zip: '44000', country: 'France', lat: null, lon: null }),
      mk({ name: 'Paws on Charles', address: '120 Charles St', city: 'Boston', st: 'MA', region: 'Massachusetts', zip: '02114' })
    ].concat(plan === 'pro' ? [
      mk({ name: 'The Pet Store Next Door', address: '10 Main St, Suite 2', city: 'Glen Head', st: 'NY', region: 'New York', zip: '11545', status: 'pending', source: 'faire', source_ref: '#F2041' }),
      mk({ name: 'Mochi’s Corner', address: '48 Juniper Ln', city: 'Boulder', st: 'CO', region: 'Colorado', zip: '80302', status: 'pending', source: 'wholesale', source_ref: '#1187' }),
      mk({ name: 'Hopeful Hound', address: '77 Bark Ave', city: 'Boise', st: 'ID', region: 'Idaho', zip: '83702', status: 'pending', source: 'application', website: 'https://hopefulhound.com', contact: { person: 'Maya', email: 'maya@hopefulhound.com', message: 'We are a small dog boutique in downtown Boise and would love to carry the collection.' } })
    ] : [])
  };
  window.shopify = { toast: { show: function (m) { window.__toast = m; } }, scopes: { request: function () { return Promise.resolve({ result: 'granted-all' }); } } };
  window.demoCall = function (action, body) {
    if (action === 'load') return Promise.resolve(JSON.parse(JSON.stringify(S)));
    if (action === 'status') { var r = S.stockists.find(function (x) { return x.id === body.id; }); if (body.to === 'delete' || body.to === 'skip') S.stockists.splice(S.stockists.indexOf(r), 1); else { r.status = body.to === 'hide' ? 'hidden' : 'live'; if (body.to === 'online') { r.kind = 'online'; r.address = null; } } return Promise.resolve({ ok: true }); }
    if (action === 'save') { var f = body.stockist; if (!f.name) return Promise.reject(new Error('Add the stockist’s name.')); S.stockists.push(mk({ name: f.name, kind: f.kind, address: f.address, city: f.city, st: f.state, zip: f.zip, hours: f.hours, tags: String(f.tags || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean) })); return Promise.resolve({ ok: true, no_pin: false }); }
    if (action === 'import') { body.rows.forEach(function (f) { S.stockists.push(mk({ name: f.name, kind: f.kind, address: f.address, city: f.city, st: f.state, zip: f.zip })); }); return Promise.resolve({ ok: true, added: body.rows.length, updated: 0, over: 0, bad: 0, no_pin: [] }); }
    if (action === 'report') return Promise.resolve({ ok: true, report: { days: 30, totals: { view: 1284, search: 412, locate: 96, pick: 310, directions: 188, website: 121, instagram: 44, phone: 17 },
      searches: [{ q: 'chicago', n: 61 }, { q: 'austin', n: 38 }, { q: '60614', n: 22 }, { q: 'seattle', n: 19 }], missing: [{ q: 'denver', n: 14 }, { q: 'nashville', n: 9 }, { q: '30306', n: 6 }],
      stockists: [{ name: 'Maple & Main Pet Supply', where: 'Chicago, IL', n: 142 }, { name: 'Paws on Charles', where: 'Boston, MA', n: 88 }, { name: 'The Wagging Tail', where: 'Chicago, IL', n: 51 }] } });
    if (action === 'sync_sheet') { S.last_sheet_at = '2026-12-09T14:20:00Z'; return Promise.resolve({ ok: true, added: 3, updated: 5, over: 0, bad: 0, no_pin: [] }); }
    if (action === 'add_locations') { S.stockists.push(mk({ name: 'Maple Goods Flagship', address: '500 State St', city: 'Madison', st: 'WI', zip: '53703', source: 'location' })); S.locations_ok = true; return Promise.resolve({ ok: true, added: 1, updated: 0, over: 0, bad: 0, no_pin: [] }); }
    if (action === 'save_design') { S.settings.design = body.design; return Promise.resolve({ ok: true, settings: JSON.parse(JSON.stringify(S.settings)) }); }
    if (action === 'save_settings') { body.settings.sheet_url = /^https:\/\/docs\.google\.com\/spreadsheets\/.*output=csv/.test(body.settings.sheet_url || '') ? body.settings.sheet_url : ''; S.settings = body.settings; return Promise.resolve({ ok: true, settings: body.settings }); }
    return Promise.resolve({ ok: true, added: 0 });
  };
})();

// real tiles in listing screenshots
