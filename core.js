// Playback engine for both decks. Runs inside an AudioWorklet, or on the main
// thread through a ScriptProcessor where worklets are not allowed.
// Output: 4 channels = deck A left/right, deck B left/right.
function Core(sr, post) {
  const mk = () => ({ L: null, R: null, n: 0, pos: 0, vel: 0, rate: 1, bend: 0, on: false,
    scr: false, tgt: 0, key: false, loop: null, amp: 0, st: false, rd: 0, cnt: 0, gp: 0, gv: 0, gl: 1, gf: 0 });
  const D = [mk(), mk()], H = 1200, S = 480, O = 512;
  let tick = 0;

  function rd(b, n, p) { // 4-point Hermite read of 16-bit samples
    const i = Math.floor(p), f = p - i;
    if (i < 1 || i >= n - 2) return 0;
    const a = b[i - 1], x = b[i], y = b[i + 1], z = b[i + 2];
    const c1 = (y - a) * .5, c2 = a - 2.5 * x + 2 * y - .5 * z, c3 = (z - a) * .5 + 1.5 * (x - y);
    return (((c3 * f + c2) * f + c1) * f + x) / 32768;
  }
  function ghost(d, p, v, len) { d.gp = p; d.gv = v; d.gl = d.gf = len; }
  // Move the playhead by `by` samples, crossfading so it does not click.
  function jump(d, by) {
    ghost(d, d.st ? d.rd : d.pos, d.st ? 1 : d.vel, 200);
    d.pos = Math.max(0, Math.min(d.n - 1, d.pos + by));
    d.rd = Math.round(d.pos); d.cnt = 0;
  }
  // Key lock: pick the next grain so its waveform lines up with the one playing.
  function grain(d) {
    const L = d.L, base = Math.round(d.pos), cur = d.rd;
    if (cur + O >= d.n || base + S + O >= d.n || base - S < 0) return;
    let best = -1e9, bo = 0;
    for (let o = -S; o <= S; o += 4) {
      let c = 0, e = 1;
      const q = base + o;
      for (let i = 0; i < O; i += 4) { const y = L[q + i]; c += L[cur + i] * y; e += y * y; }
      const s = c / Math.sqrt(e) * (c > 0 ? 1 - .1 * Math.abs(o) / S : 1);
      if (s > best) { best = s; bo = o; }
    }
    if (Math.abs(base + bo - cur) < 4) return;
    ghost(d, cur, 1, O);
    d.rd = base + bo;
  }
  const report = t => post({ t, p: [D[0].pos, D[1].pos], v: [D[0].vel, D[1].vel], on: [D[0].on, D[1].on] });

  return {
    D,
    msg(m, t) {
      const d = D[m.d];
      switch (m.t) {
        case 'load': Object.assign(d, mk(), { L: m.L, R: m.R, n: m.L.length, pos: m.pos || 0, rate: d.rate, key: d.key }); break;
        case 'on': d.on = m.on && d.n > 0; if (d.on && !d.scr) { d.vel = d.rate; d.st = false; } break;
        case 'rate': d.rate = m.v; break;
        case 'bend': d.bend = m.v; break;
        case 'key': d.key = m.v; break;
        case 'grab': d.scr = true; d.tgt = d.pos; break;
        case 'move': d.tgt = Math.max(0, Math.min(d.n - 1, d.tgt + m.by)); break;
        case 'drop': d.scr = false; break;
        case 'seek': jump(d, m.pos - d.pos); d.tgt = d.pos; break;
        case 'jump': if (d.pos + m.by >= 0 && d.pos + m.by < d.n) jump(d, m.by); break;
        case 'loop':
          d.loop = m.a == null ? null : { a: m.a, b: m.b };
          if (d.loop && d.pos >= m.b && m.wrap) jump(d, -Math.ceil((d.pos - m.b + 1) / (m.b - m.a)) * (m.b - m.a));
          break;
        case 'align': { // put this deck's beat on top of the other deck's beat
          const o = D[1 - m.d], fr = x => x - Math.floor(x);
          let e = fr((o.pos - m.oOff) / m.oBl * m.k) - fr((d.pos - m.off) / m.bl);
          e -= Math.round(e);
          if (d.pos + e * m.bl < 0) e += 1;
          if (Math.abs(e * m.bl) > 1) jump(d, e * m.bl);
        }
      }
      report(t);
    },
    run(out, N, t) {
      for (let k = 0; k < 2; k++) {
        const d = D[k], l = out[k * 2], r = out[k * 2 + 1];
        if (!l) continue;
        if (!d.n) { l.fill(0); r.fill(0); continue; }
        const { L, R, n } = d, cs = 1 / (.004 * sr), cr = 1 / (.02 * sr), ca = 1 / (.002 * sr);
        for (let i = 0; i < N; i++) {
          const want = d.scr ? Math.max(-30, Math.min(30, (d.tgt - d.pos) / (.02 * sr))) : d.on ? d.rate * (1 + d.bend) : 0;
          d.vel += (want - d.vel) * (d.scr ? cs : cr);
          if (want === 0 && Math.abs(d.vel) < 1e-4) d.vel = 0;
          const was = d.pos;
          d.pos += d.vel;
          if (d.pos < 0) { d.pos = 0; d.vel = 0; }
          if (d.pos >= n - 1) { d.pos = n - 1; d.vel = 0; if (!d.scr) d.on = false; }
          if (d.loop && !d.scr && d.pos >= d.loop.b && was < d.loop.b) jump(d, d.loop.a - d.loop.b);

          const st = d.key && d.on && !d.scr && Math.abs(d.vel - want) < .02 && Math.abs(d.vel - 1) > 5e-4;
          if (st !== d.st) {
            if (st) { d.rd = Math.round(d.pos); d.cnt = 0; } else ghost(d, d.rd, 1, 200);
            d.st = st;
          }
          let p = d.pos;
          if (st) { p = d.rd++; if (++d.cnt >= H) { d.cnt = 0; grain(d); } }
          let a = rd(L, n, p), b = rd(R, n, p);
          if (d.gf > 0) {
            const g = d.gf-- / d.gl;
            a = a * (1 - g) + rd(L, n, d.gp) * g; b = b * (1 - g) + rd(R, n, d.gp) * g;
            d.gp += d.gv;
          }
          d.amp += (Math.min(1, Math.abs(d.vel) * 20) - d.amp) * ca;
          l[i] = a * d.amp; r[i] = b * d.amp;
        }
      }
      tick += N;
      if (tick >= 1024) { tick = 0; report(t); }
    }
  };
}
if (typeof registerProcessor === 'function') registerProcessor('decks', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.c = Core(sampleRate, m => this.port.postMessage(m));
    this.port.onmessage = e => this.c.msg(e.data, currentTime);
  }
  process(_, outs) { this.c.run(outs[0], outs[0][0].length, currentTime); return true; }
});
