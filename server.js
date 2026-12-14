const express = require('express'), http = require('http'), path = require('path'), crypto = require('crypto');
const { Server } = require('socket.io');
const app = express(), server = http.createServer(app), io = new Server(server);
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (q, s) => s.send('ok'));

// id (ISO numeric), name, wealth, ships, tanks, jets, immunity %, economy
const NATIONS = [[840,'United States',1400,6,10,8,25,1000],[156,'China',1200,5,12,7,20,950],[643,'Russia',900,5,14,7,35,500],[356,'India',800,3,12,5,15,600],[826,'United Kingdom',800,5,4,5,25,500],[250,'France',800,3,5,5,30,500],[276,'Germany',900,1,7,4,15,650],[392,'Japan',900,4,3,5,15,600],[76,'Brazil',600,2,5,3,10,400],[792,'Turkey',600,2,7,4,15,400],[36,'Australia',600,3,3,3,15,350],[124,'Canada',600,3,3,3,15,400],[682,'Saudi Arabia',700,1,4,4,10,500],[818,'Egypt',450,1,6,3,10,250],[710,'South Africa',400,1,3,2,10,200],[364,'Iran',450,1,6,3,20,250],[586,'Pakistan',450,1,6,3,25,200],[410,'South Korea',700,2,5,4,15,450],[380,'Italy',700,3,4,4,15,400],[724,'Spain',500,2,3,3,10,350],[566,'Nigeria',350,0,3,1,5,150],[32,'Argentina',400,1,3,2,10,200],[484,'Mexico',500,1,4,2,10,350],[360,'Indonesia',500,2,4,2,10,300],[804,'Ukraine',350,0,8,2,20,150],[616,'Poland',450,1,6,3,10,250]];
const COST = { ship: 120, tank: 60, jet: 150, factory: 200 };
const rooms = new Map();

function newRoom() {
  let code; do { code = String(crypto.randomInt(1e9, 1e10)); } while (rooms.has(code));
  const nations = {};
  for (const [id, name, wealth, ships, tanks, jets, immunity, econ] of NATIONS)
    nations[id] = { id, name, wealth, ships, tanks, jets, immunity, econ, factories: 0, addons: {}, owner: null, cd: 0 };
  const r = { code, host: null, players: new Map(), nations, started: false, addons: [], allies: new Set(), props: new Set(), log: [], touched: Date.now() };
  rooms.set(code, r); return r;
}
const log = (r, t) => { r.log.push(t); if (r.log.length > 40) r.log.shift(); };
const akey = (a, b) => [a, b].sort((x, y) => x - y).join('-');
const addonOf = (r, id) => r.addons.find(a => a.id === id);
function sums(r, n) {
  let weapon = 0, econ = 0, def = 0;
  for (const [id, c] of Object.entries(n.addons)) { const a = addonOf(r, id); if (!a) continue;
    if (a.kind === 'weapon') weapon += a.power * c; else if (a.kind === 'economy') econ += a.power * c; else def += a.power * c; }
  return { weapon, econ, def };
}
const immunity = (r, n) => Math.min(85, n.immunity + sums(r, n).def * 0.2);
const offense = (r, n) => n.ships * 5 + n.tanks * 3 + n.jets * 6 + sums(r, n).weapon;
const defense = (r, n) => (n.ships * 3 + n.tanks * 4 + n.jets * 3 + sums(r, n).weapon * 0.5 + 30) * (1 + immunity(r, n) / 100);
const lose = (n, f) => { n.ships = Math.floor(n.ships * (1 - f)); n.tanks = Math.floor(n.tanks * (1 - f)); n.jets = Math.floor(n.jets * (1 - f)); };

function view(r) {
  const players = [...r.players.entries()].map(([id, p]) => ({ id, name: p.name, online: p.online }));
  const nations = Object.values(r.nations).map(n => ({ id: n.id, name: n.name, owner: n.owner, wealth: Math.floor(n.wealth), ships: n.ships, tanks: n.tanks, jets: n.jets,
    immunity: Math.round(immunity(r, n)), factories: n.factories, addons: n.addons, power: Math.round(offense(r, n)), cd: Math.max(0, n.cd - Date.now()) }));
  return { code: r.code, host: r.host, started: r.started, players, nations, addons: r.addons, allies: [...r.allies], props: [...r.props], log: r.log };
}
const push = r => { r.touched = Date.now(); io.to(r.code).emit('state', view(r)); };
const clean = (s, n) => String(s || '').replace(/[<>&"'`]/g, '').trim().slice(0, n);

function act(r, pid, m) {
  if (!r.started) return 'The host has not started the game yet';
  const me = Object.values(r.nations).find(n => n.owner === pid);
  if (!me) return 'Pick a nation first';
  const t = r.nations[m.to], qty = Math.max(1, Math.min(20, Math.floor(Number(m.qty)) || 1));
  const need = (c) => me.wealth >= c ? null : 'Not enough wealth';
  switch (m.type) {
    case 'build': {
      let unit = COST[m.item], a = null;
      if (!unit) { a = addonOf(r, m.item); if (!a) return 'Unknown item'; unit = a.cost; }
      const cost = unit * qty, e = need(cost); if (e) return e;
      me.wealth -= cost;
      if (m.item === 'ship') me.ships += qty; else if (m.item === 'tank') me.tanks += qty; else if (m.item === 'jet') me.jets += qty;
      else if (m.item === 'factory') me.factories += qty; else me.addons[a.id] = (me.addons[a.id] || 0) + qty;
      return null;
    }
    case 'research': { const e = need(100); if (e) return e; if (me.immunity >= 80) return 'Immunity is maxed'; me.wealth -= 100; me.immunity = Math.min(80, me.immunity + 2); return null; }
    case 'aid': {
      if (!t || t === me) return 'Pick another nation';
      if (m.item === 'wealth') { const amt = Math.floor(Math.min(me.wealth, 100)); if (amt < 1) return 'Not enough wealth'; me.wealth -= amt; t.wealth += amt; log(r, `${me.name} sent ${amt} wealth to ${t.name}`); return null; }
      if (!r.allies.has(akey(me.id, t.id))) return 'Units can only be sent to allies';
      if (!['ships', 'tanks', 'jets'].includes(m.item) || me[m.item] < 1) return 'Nothing to send';
      me[m.item]--; t[m.item]++; log(r, `${me.name} sent 1 ${m.item.slice(0, -1)} to ally ${t.name}`); return null;
    }
    case 'ally': {
      if (!t || t === me) return 'Pick another nation';
      const k = akey(me.id, t.id); if (r.allies.has(k)) return 'Already allied';
      if (r.props.has(`${t.id}>${me.id}`) || !t.owner || t.owner === null) {
        if (!t.owner && Math.random() < 0.4) { log(r, `${t.name} refused an alliance with ${me.name}`); return null; }
        r.props.delete(`${t.id}>${me.id}`); r.allies.add(k); log(r, `🤝 ${me.name} and ${t.name} are now allies`);
      } else { r.props.add(`${me.id}>${t.id}`); log(r, `${me.name} proposes an alliance to ${t.name}`); }
      return null;
    }
    case 'break': { if (!t) return 'Pick a nation'; if (r.allies.delete(akey(me.id, t.id))) log(r, `💔 ${me.name} broke the alliance with ${t.name}`); return null; }
    case 'attack': {
      if (!t || t === me) return 'Pick an enemy nation';
      if (r.allies.has(akey(me.id, t.id))) return 'Break the alliance first';
      if (me.cd > Date.now()) return 'Your forces are regrouping';
      if (offense(r, me) <= 0) return 'You have no military to attack with';
      const A = offense(r, me) * (0.8 + Math.random() * 0.4), D = defense(r, t) * (0.8 + Math.random() * 0.4), win = A > D;
      me.cd = Date.now() + 8000;
      if (win) { const loot = Math.floor(t.wealth * 0.15); t.wealth -= loot; me.wealth += loot; lose(t, 0.25); lose(me, 0.1); log(r, `⚔️ ${me.name} defeated ${t.name} and seized ${loot} wealth`); }
      else { lose(me, 0.3); lose(t, 0.05); log(r, `🛡️ ${t.name} repelled the attack from ${me.name}`); }
      io.to(r.code).emit('fx', { from: me.id, to: t.id, win });
      return null;
    }
  }
  return 'Unknown action';
}

io.on('connection', s => {
  let room = null, pid = null;
  const bind = (r, p) => { room = r; pid = p; s.join(r.code); r.players.get(p).online = true; push(r); };
  s.on('create', ({ name } = {}, cb) => {
    const r = newRoom(), p = crypto.randomUUID();
    r.players.set(p, { name: clean(name, 16) || 'Commander', online: false }); r.host = p; bind(r, p);
    cb && cb({ ok: true, code: r.code, pid: p });
  });
  s.on('join', ({ name, code, pid: old } = {}, cb) => {
    const r = rooms.get(String(code || ''));
    if (!r) return cb && cb({ ok: false, err: 'Room not found. Check the 10-digit password.' });
    if (old && r.players.has(old)) { bind(r, old); return cb && cb({ ok: true, code: r.code, pid: old }); }
    if (r.players.size >= 24) return cb && cb({ ok: false, err: 'Room is full' });
    const p = crypto.randomUUID(); r.players.set(p, { name: clean(name, 16) || 'Commander', online: false }); bind(r, p);
    cb && cb({ ok: true, code: r.code, pid: p });
  });
  s.on('pick', ({ nation } = {}, cb) => {
    if (!room) return; const n = room.nations[nation];
    if (!n || (n.owner && n.owner !== pid)) return cb && cb({ ok: false, err: 'Nation already taken' });
    for (const o of Object.values(room.nations)) if (o.owner === pid) o.owner = null;
    n.owner = pid; log(room, `${room.players.get(pid).name} chose ${n.name}`); push(room); cb && cb({ ok: true });
  });
  s.on('start', (_, cb) => {
    if (!room || room.host !== pid) return cb && cb({ ok: false, err: 'Only the host can start' });
    if (!Object.values(room.nations).some(n => n.owner)) return cb && cb({ ok: false, err: 'At least one player must pick a nation' });
    room.started = true; log(room, '🌍 The war begins!'); push(room); cb && cb({ ok: true });
  });
  s.on('addon', (a = {}, cb) => {
    if (!room) return; const name = clean(a.name, 24), cost = Math.floor(Number(a.cost)), power = Math.floor(Number(a.power));
    if (name.length < 2 || !['weapon', 'economy', 'defense'].includes(a.kind) || !(cost >= 50 && cost <= 5000) || !(power >= 1 && power <= 50))
      return cb && cb({ ok: false, err: 'Invalid addon (name 2-24, cost 50-5000, power 1-50)' });
    if (room.addons.length >= 12) return cb && cb({ ok: false, err: 'Addon limit reached (12)' });
    room.addons.push({ id: 'a' + crypto.randomBytes(3).toString('hex'), name, kind: a.kind, cost, power, author: room.players.get(pid).name });
    log(room, `🧩 New addon: ${name}`); push(room); cb && cb({ ok: true });
  });
  s.on('act', (m = {}, cb) => { if (!room) return; const err = act(room, pid, m); push(room); cb && cb({ ok: !err, err }); });
  s.on('disconnect', () => { if (room && room.players.has(pid)) { room.players.get(pid).online = false; push(room); } });
});

setInterval(() => {
  const now = Date.now();
  for (const [c, r] of rooms) {
    if (now - r.touched > 6 * 3600e3) { rooms.delete(c); continue; }
    if (!r.started) continue;
    for (const n of Object.values(r.nations)) n.wealth = Math.min(1e7, n.wealth + n.econ / 40 + n.factories * 4 + sums(r, n).econ);
    io.to(c).emit('state', view(r));
  }
}, 2000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('World Wars running on port ' + PORT));
