// wego على Cloudflare: كل غرفة = Durable Object واحد، واللاعبون يتصلون بـ WebSocket
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
const player = (d) => ({ n: str(d.n, 14) || 'لاعب', sc: 0, av: str(d.av, 8) });

export class Room {
  constructor() {
    this.s = null;            // حالة الغرفة: { host, room, players }
    this.socks = new Map();   // الاتصال -> رقم اللاعب
  }

  async fetch(req) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 400 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.attach(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  attach(ws) {
    let id = null;
    const send = (o) => { try { ws.send(JSON.stringify(o)); } catch (e) {} };
    const bcast = () => {
      if (!this.s) return;
      const a = JSON.stringify({ e: 'room', d: this.s.room });
      const b = JSON.stringify({ e: 'players', d: this.s.players });
      for (const w of this.socks.keys()) { try { w.send(a); w.send(b); } catch (e) {} }
    };
    ws.addEventListener('message', (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      const d = m.d && typeof m.d === 'object' ? m.d : {};
      const ack = (r) => { if (m.i) send({ a: m.i, r }); };
      const S = this.s;

      if (m.e === 'create') {
        if (S || !d.id) return ack({ ok: 0, err: 'exists' });
        id = str(d.id, 24);
        this.s = { host: id, room: { host: id, status: 'lobby', step: 0, phase: 'ask', plan: '' }, players: { [id]: player(d) } };
        this.socks.set(ws, id);
        ack({ ok: 1 }); bcast();

      } else if (m.e === 'join') {
        if (!S) return ack({ ok: 0, err: 'الغرفة غير موجودة' });
        const pid = str(d.id, 24);
        if (!pid) return;
        if (!S.players[pid]) {
          if (S.room.status !== 'lobby') return ack({ ok: 0, err: 'اللعبة بدأت في هذه الغرفة' });
          if (Object.keys(S.players).length >= 8) return ack({ ok: 0, err: 'الغرفة ممتلئة (8 لاعبين)' });
          S.players[pid] = player(d);
        }
        id = pid;
        this.socks.set(ws, id);
        ack({ ok: 1, host: S.host === id, sc: S.players[id].sc || 0 }); bcast();

      } else if (m.e === 'room') {            // المضيف فقط
        if (!S || id !== S.host) return;
        for (const k of ['status', 'step', 'phase', 'plan']) {
          if (k in d) S.room[k] = k === 'plan' ? str(d[k], 30000) : d[k];
        }
        bcast();

      } else if (m.e === 'me') {              // اللاعب يحدّث نقاطه وإجاباته فقط
        if (!S || !S.players[id]) return;
        for (const k in d) if (/^(sc|k\d{1,2})$/.test(k) && typeof d[k] === 'number') S.players[id][k] = d[k];
        bcast();
      }
    });
    ws.addEventListener('close', () => this.socks.delete(ws));
    ws.addEventListener('error', () => this.socks.delete(ws));
  }
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/ws') {
      const code = (u.searchParams.get('room') || '').toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(code)) return new Response('bad room', { status: 400 });
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(req);
    }
    if (u.pathname === '/robots.txt') {
      return new Response('User-agent: *\nAllow: /\nSitemap: ' + u.origin + '/sitemap.xml\n', { headers: { 'Content-Type': 'text/plain' } });
    }
    if (u.pathname === '/sitemap.xml') {
      return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' + u.origin + '/</loc></url></urlset>', { headers: { 'Content-Type': 'application/xml' } });
    }
    return env.ASSETS.fetch(req);
  }
};
