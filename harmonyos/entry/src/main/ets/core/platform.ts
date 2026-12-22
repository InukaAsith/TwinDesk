// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the core (core/*.ts) needs from the system it runs on. The app gives it HarmonyOS's
// (platform/*.ets); shared/test/harmony-core.js gives it Node's, so pairing, the session, the
// clipboard and files are tested against the computers' own server without a device.
// Everything in core/ is plain TypeScript that Node can run as it is: no enums, no parameter
// properties, no HarmonyOS imports.

export interface Hash {
  update(b: Uint8Array): void;
  hex(): string;
}

// One TLS connection. The system must not check the certificate itself (the computers' are
// self-signed): connect() answers its SHA-256, and the caller compares before it sends anything.
export interface Sock {
  onData: (b: Uint8Array) => void;
  onClose: (why: string) => void;
  connect(address: string, port: number, timeoutMs: number): Promise<string>;
  write(b: Uint8Array): Promise<void>;
  close(): void;
}

// A file coming in: written in order, then kept (its place, for the person) or thrown away.
export interface FileSink {
  write(b: Uint8Array): Promise<void>;
  keep(): Promise<string>;
  drop(): Promise<void>;
}

// A file going out, read in order. An empty array: its end.
export interface FileSource {
  name: string;
  size: number;
  read(max: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface Platform {
  sock(): Sock;
  sha256(): Hash;
  random(n: number): Uint8Array;
  utf8(s: string): Uint8Array;
  text(b: Uint8Array): string;
  base64(b: Uint8Array): string;
  unbase64(s: string): Uint8Array;
  createFile(folders: string[], name: string, size: number): Promise<FileSink>;
  getString(key: string, def: string): string;
  setString(key: string, v: string): void;
  log(s: string): void;
}
