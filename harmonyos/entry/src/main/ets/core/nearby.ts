// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computers on this network: what discovery (UDP 47801) says and hears. The socket itself is
// platform/Udp.ets.
import { BEACON_MS, DEVICE_STALE_MS, isHex, normFingerprint, OS, PORT, str, VERSION } from './proto';
import type { Msg } from './proto';

export interface Found { id: string; name: string; os: string; address: string; port: number; fp: string; seen: number; invited: boolean }

export class Nearby {
  onChange: () => void = () => {};
  onInvite: (f: Found) => void = () => {};
  // address '': to everyone on the network
  send: (text: string, address: string, port: number) => void = () => {};
  private me: () => { id: string; name: string };
  private map = new Map<string, Found>();
  private timer: any = 0;

  constructor(me: () => { id: string; name: string }) { this.me = me; }

  start(): void {
    if (this.timer) return;
    const beat = () => { this.send(this.beacon(), '', 0); this.prune(); };
    this.timer = setInterval(beat, BEACON_MS);
    beat();
    this.probe();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = 0;
    this.map.clear();
  }

  probe(): void { this.send(JSON.stringify({ t: 'probe', v: VERSION, id: this.me().id }), '', 0); }

  list(): Found[] {
    return [...this.map.values()].sort((a, b) => (Number(b.invited) - Number(a.invited)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  get(id: string): Found | undefined { return this.map.get(id); }

  clearInvite(id: string): void {
    const f = this.map.get(id);
    if (f && f.invited) { f.invited = false; this.onChange(); }
  }

  private beacon(): string {
    const me = this.me();
    return JSON.stringify({ t: 'beacon', v: VERSION, id: me.id, name: me.name, os: OS, role: 'guest', port: PORT, fp: '', hm: 1 });
  }

  heard(text: string, address: string, port: number): void {
    let m: Msg;
    try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || m.v !== VERSION || !str(m.id, 64) || m.id === this.me().id) return;
    if (m.t === 'probe') return this.send(this.beacon(), address, port);
    if (m.t !== 'beacon' && m.t !== 'invite') return;
    const os = str(m.os, 10) || 'mac';
    if (os !== 'mac' && os !== 'win' && os !== 'linux') return; // phones and TVs aren't what this one connects to
    if (m.t === 'beacon' && m.role !== undefined && m.role !== 'host') return;
    const id = str(m.id, 64), old = this.map.get(id), fp = normFingerprint(m.fp);
    const f: Found = {
      id, name: str(m.name, 100) || (os === 'mac' ? 'Mac' : os === 'linux' ? 'Linux' : 'PC'), os, address,
      port: Number.isInteger(m.port) && m.port > 0 && m.port < 65536 ? m.port : PORT, fp: isHex(fp, 64, 64) ? fp : '',
      seen: Date.now(), invited: (!!old && old.invited) || m.t === 'invite',
    };
    this.map.set(id, f);
    if (m.t === 'invite') this.onInvite(f);
    if (!old || old.name !== f.name || old.address !== f.address || old.port !== f.port || old.invited !== f.invited) this.onChange();
  }

  private prune(): void {
    const now = Date.now();
    let gone = false;
    for (const f of [...this.map.values()]) if (now - f.seen > DEVICE_STALE_MS) { this.map.delete(f.id); gone = true; }
    if (gone) this.onChange();
  }
}
