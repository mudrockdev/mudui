/**
 * A small D-Bus client: just enough to talk to the session bus, call
 * methods, send signals and answer method calls on our own objects. Values
 * are marshalled from D-Bus type signatures, following
 * https://dbus.freedesktop.org/doc/dbus-specification.html
 *
 * How D-Bus types map to JavaScript values:
 *
 * - `y n q i u h d`: numbers; `x t`: bigints (numbers are accepted when sending)
 * - `b`: booleans; `s o g`: strings
 * - `a…`: arrays; `a{…}`: arrays of `[key, value]` pairs
 * - `(…)`: arrays with one value per field
 * - `v`: {@link Variant}s, which carry their own signature
 */
import type { Socket } from "bun";

/** A value together with its D-Bus type, for `v` (variant) values. */
export class Variant {
  constructor(
    readonly signature: string,
    readonly value: unknown,
  ) {}
}

/** An error reply from D-Bus, or one to send back to a caller. */
export class DBusError extends Error {
  constructor(
    /** The D-Bus error name, such as `org.freedesktop.DBus.Error.UnknownMethod` */
    readonly type: string,
    message: string,
  ) {
    super(message);
    this.name = "DBusError";
  }
}

export const MessageType = {
  methodCall: 1,
  methodReturn: 2,
  error: 3,
  signal: 4,
} as const;

/** The caller does not want a reply */
const NO_REPLY_EXPECTED = 0x1;

export interface DBusMessage {
  type: number;
  flags: number;
  serial: number;
  path?: string;
  interface?: string;
  member?: string;
  errorName?: string;
  replySerial?: number;
  destination?: string;
  sender?: string;
  signature: string;
  body: unknown[];
}

/** The reply to a method call on one of our objects. */
export interface Reply {
  signature: string;
  body: unknown[];
}

/**
 * Answers the method calls sent to one object path. Return `undefined` for
 * an empty reply, or throw a {@link DBusError}.
 */
export type MethodHandler = (message: DBusMessage) => Reply | undefined;

// Header field codes
const Field = {
  path: 1,
  interface: 2,
  member: 3,
  errorName: 4,
  replySerial: 5,
  destination: 6,
  sender: 7,
  signature: 8,
} as const;

const FIELD_TYPES: Record<number, string> = {
  [Field.path]: "o",
  [Field.interface]: "s",
  [Field.member]: "s",
  [Field.errorName]: "s",
  [Field.replySerial]: "u",
  [Field.destination]: "s",
  [Field.sender]: "s",
  [Field.signature]: "g",
};

// ---------------------------------------------------------------------------
// Type signatures

/** Splits a signature into its complete types: `"sa{sv}as"` → `["s", "a{sv}", "as"]`. */
export function splitSignature(signature: string): string[] {
  const types: string[] = [];
  for (let i = 0; i < signature.length;) {
    const end = completeTypeEnd(signature, i);
    types.push(signature.slice(i, end));
    i = end;
  }
  return types;
}

function completeTypeEnd(signature: string, start: number): number {
  const first = signature[start];
  if (first === "a") return completeTypeEnd(signature, start + 1);
  if (first === "(" || first === "{") {
    let depth = 0;
    for (let i = start; i < signature.length; i++) {
      const char = signature[i];
      if (char === "(" || char === "{") depth++;
      else if (char === ")" || char === "}") depth--;
      if (depth === 0) return i + 1;
    }
    throw new Error(`Unbalanced D-Bus signature "${signature}"`);
  }
  if (first === undefined)
    throw new Error(`Incomplete D-Bus signature "${signature}"`);
  return start + 1;
}

function alignment(type: string): number {
  switch (type[0]) {
    case "y":
    case "g":
    case "v":
      return 1;
    case "n":
    case "q":
      return 2;
    case "x":
    case "t":
    case "d":
    case "(":
    case "{":
      return 8;
    default:
      return 4;
  }
}

// ---------------------------------------------------------------------------
// Writing values

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class Writer {
  bytes = new Uint8Array(256);
  view = new DataView(this.bytes.buffer);
  length = 0;

  #reserve(size: number): number {
    const start = this.length;
    if (start + size > this.bytes.length) {
      const bigger = new Uint8Array(
        Math.max(this.bytes.length * 2, start + size),
      );
      bigger.set(this.bytes);
      this.bytes = bigger;
      this.view = new DataView(bigger.buffer);
    }
    this.length += size;
    return start;
  }

  align(size: number): void {
    // fresh bytes are already zero, which is what padding must be
    const padding = (size - (this.length % size)) % size;
    this.#reserve(padding);
  }

  u8(value: number): void {
    const at = this.#reserve(1);
    this.bytes[at] = value;
  }
  u16(value: number): void {
    this.align(2);
    const at = this.#reserve(2);
    this.view.setUint16(at, value, true);
  }
  i16(value: number): void {
    this.align(2);
    const at = this.#reserve(2);
    this.view.setInt16(at, value, true);
  }
  u32(value: number): void {
    this.align(4);
    const at = this.#reserve(4);
    this.view.setUint32(at, value, true);
  }
  i32(value: number): void {
    this.align(4);
    const at = this.#reserve(4);
    this.view.setInt32(at, value, true);
  }
  u64(value: bigint | number): void {
    this.align(8);
    const at = this.#reserve(8);
    this.view.setBigUint64(at, BigInt(value), true);
  }
  i64(value: bigint | number): void {
    this.align(8);
    const at = this.#reserve(8);
    this.view.setBigInt64(at, BigInt(value), true);
  }
  f64(value: number): void {
    this.align(8);
    const at = this.#reserve(8);
    this.view.setFloat64(at, value, true);
  }
  raw(data: Uint8Array): void {
    // reserve first: it may replace `this.bytes` with a bigger array
    const at = this.#reserve(data.length);
    this.bytes.set(data, at);
  }
  string(value: string): void {
    const data = encoder.encode(value);
    this.u32(data.length);
    this.raw(data);
    this.u8(0);
  }
  signature(value: string): void {
    const data = encoder.encode(value);
    this.u8(data.length);
    this.raw(data);
    this.u8(0);
  }

  value(type: string, value: unknown): void {
    switch (type[0]) {
      case "y":
        return this.u8(value as number);
      case "b":
        return this.u32(value ? 1 : 0);
      case "n":
        return this.i16(value as number);
      case "q":
        return this.u16(value as number);
      case "i":
        return this.i32(value as number);
      case "u":
      case "h":
        return this.u32(value as number);
      case "x":
        return this.i64(value as bigint | number);
      case "t":
        return this.u64(value as bigint | number);
      case "d":
        return this.f64(value as number);
      case "s":
      case "o":
        return this.string(value as string);
      case "g":
        return this.signature(value as string);
      case "v": {
        if (!(value instanceof Variant))
          throw new TypeError("D-Bus variant values must be Variant objects");
        this.signature(value.signature);
        return this.value(value.signature, value.value);
      }
      case "a":
        return this.#array(type.slice(1), value as unknown[]);
      case "(": {
        this.align(8);
        const fields = splitSignature(type.slice(1, -1));
        const values = value as unknown[];
        fields.forEach((field, i) => this.value(field, values[i]));
        return;
      }
      default:
        throw new Error(`Unsupported D-Bus type "${type}"`);
    }
  }

  #array(element: string, items: unknown[]): void {
    if (element === "y" && items instanceof Uint8Array) {
      // byte arrays, such as icon pixels, are copied as they are
      this.u32(items.length);
      return this.raw(items);
    }
    this.align(4);
    const length_at = this.length;
    this.u32(0); // patched below
    // the length does not count the padding before the first element
    this.align(alignment(element));
    const start = this.length;
    if (element[0] === "{") {
      const [key, value] = splitSignature(element.slice(1, -1)) as [
        string,
        string,
      ];
      for (const entry of items as [unknown, unknown][]) {
        this.align(8);
        this.value(key, entry[0]);
        this.value(value, entry[1]);
      }
    } else {
      for (const item of items) this.value(element, item);
    }
    this.view.setUint32(length_at, this.length - start, true);
  }

  result(): Uint8Array {
    return this.bytes.slice(0, this.length);
  }
}

/** Marshals values in the order of `signature`. */
export function marshal(signature: string, values: unknown[]): Uint8Array {
  const writer = new Writer();
  splitSignature(signature).forEach((type, i) => writer.value(type, values[i]));
  return writer.result();
}

// ---------------------------------------------------------------------------
// Reading values

class Reader {
  view: DataView;
  pos = 0;

  constructor(
    readonly bytes: Uint8Array,
    readonly little: boolean,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  align(size: number): void {
    this.pos += (size - (this.pos % size)) % size;
  }

  #take(size: number, align = size): number {
    this.align(align);
    const start = this.pos;
    if (start + size > this.bytes.length)
      throw new Error("A D-Bus message ended in the middle of a value");
    this.pos += size;
    return start;
  }

  string(): string {
    const length = this.view.getUint32(this.#take(4), this.little);
    const start = this.#take(length + 1, 1);
    return decoder.decode(this.bytes.subarray(start, start + length));
  }

  signature(): string {
    const length = this.bytes[this.#take(1)]!;
    const start = this.#take(length + 1, 1);
    return decoder.decode(this.bytes.subarray(start, start + length));
  }

  value(type: string): unknown {
    const little = this.little;
    switch (type[0]) {
      case "y":
        return this.bytes[this.#take(1)];
      case "b":
        return this.view.getUint32(this.#take(4), little) !== 0;
      case "n":
        return this.view.getInt16(this.#take(2), little);
      case "q":
        return this.view.getUint16(this.#take(2), little);
      case "i":
        return this.view.getInt32(this.#take(4), little);
      case "u":
      case "h":
        return this.view.getUint32(this.#take(4), little);
      case "x":
        return this.view.getBigInt64(this.#take(8), little);
      case "t":
        return this.view.getBigUint64(this.#take(8), little);
      case "d":
        return this.view.getFloat64(this.#take(8), little);
      case "s":
      case "o":
        return this.string();
      case "g":
        return this.signature();
      case "v": {
        const signature = this.signature();
        return new Variant(signature, this.value(signature));
      }
      case "a":
        return this.#array(type.slice(1));
      case "(": {
        this.align(8);
        return splitSignature(type.slice(1, -1)).map((field) =>
          this.value(field),
        );
      }
      default:
        throw new Error(`Unsupported D-Bus type "${type}"`);
    }
  }

  #array(element: string): unknown[] | Uint8Array {
    const length = this.view.getUint32(this.#take(4), this.little);
    if (element === "y") {
      const start = this.#take(length, 1);
      return this.bytes.slice(start, start + length);
    }
    this.align(alignment(element));
    const end = this.pos + length;
    const items: unknown[] = [];
    if (element[0] === "{") {
      const [key, value] = splitSignature(element.slice(1, -1)) as [
        string,
        string,
      ];
      while (this.pos < end) {
        this.align(8);
        items.push([this.value(key), this.value(value)]);
      }
    } else {
      while (this.pos < end) items.push(this.value(element));
    }
    return items;
  }
}

/** Reads values marshalled in the order of `signature`. */
export function unmarshal(
  signature: string,
  bytes: Uint8Array,
  little = true,
): unknown[] {
  const reader = new Reader(bytes, little);
  return splitSignature(signature).map((type) => reader.value(type));
}

// ---------------------------------------------------------------------------
// Messages

export function encodeMessage(
  message: Omit<DBusMessage, "body"> & { body?: unknown[] },
): Uint8Array {
  const body = message.signature
    ? marshal(message.signature, message.body ?? [])
    : new Uint8Array(0);

  const fields: [number, Variant][] = [];
  const add = (code: number, value: unknown) => {
    if (value !== undefined && value !== "")
      fields.push([code, new Variant(FIELD_TYPES[code]!, value)]);
  };
  add(Field.path, message.path);
  add(Field.interface, message.interface);
  add(Field.member, message.member);
  add(Field.errorName, message.errorName);
  add(Field.replySerial, message.replySerial);
  add(Field.destination, message.destination);
  add(Field.sender, message.sender);
  add(Field.signature, message.signature);

  const writer = new Writer();
  writer.u8("l".charCodeAt(0)); // little-endian
  writer.u8(message.type);
  writer.u8(message.flags);
  writer.u8(1); // protocol version
  writer.u32(body.length);
  writer.u32(message.serial);
  writer.value("a(yv)", fields);
  writer.align(8); // the body starts on an 8-byte boundary
  writer.raw(body);
  return writer.result();
}

/**
 * Reads the first message in `bytes`. Returns `null` when the message is
 * not complete yet.
 */
export function decodeMessage(
  bytes: Uint8Array,
): { message: DBusMessage; length: number } | null {
  if (bytes.length < 16) return null;
  const little = bytes[0] === "l".charCodeAt(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const body_length = view.getUint32(4, little);
  const fields_length = view.getUint32(12, little);
  const header_length = Math.ceil((16 + fields_length) / 8) * 8;
  const length = header_length + body_length;
  if (bytes.length < length) return null;

  const reader = new Reader(bytes.subarray(0, header_length), little);
  const [, type, flags, , , serial, fields] = [
    reader.value("y"),
    reader.value("y"),
    reader.value("y"),
    reader.value("y"),
    reader.value("u"),
    reader.value("u"),
    reader.value("a(yv)"),
  ] as [number, number, number, number, number, number, [number, Variant][]];

  const field = (code: number) =>
    fields.find(([c]) => c === code)?.[1].value as never;
  const signature: string = field(Field.signature) ?? "";
  const body = signature
    ? unmarshal(signature, bytes.subarray(header_length, length), little)
    : [];

  return {
    length,
    message: {
      type,
      flags,
      serial,
      path: field(Field.path),
      interface: field(Field.interface),
      member: field(Field.member),
      errorName: field(Field.errorName),
      replySerial: field(Field.replySerial),
      destination: field(Field.destination),
      sender: field(Field.sender),
      signature,
      body,
    },
  };
}

// ---------------------------------------------------------------------------
// Connection

/**
 * Finds the unix socket of the session bus from `DBUS_SESSION_BUS_ADDRESS`,
 * or the usual place under `XDG_RUNTIME_DIR`.
 */
export function sessionBusPath(env = process.env): string {
  const address = env.DBUS_SESSION_BUS_ADDRESS;
  if (address) {
    // several addresses may be listed; use the first unix socket path
    for (const entry of address.split(";")) {
      if (!entry.startsWith("unix:")) continue;
      for (const pair of entry.slice(5).split(",")) {
        const [key, value] = pair.split("=");
        if (key === "path" && value) return decodeURIComponent(value);
      }
    }
    throw new Error(
      `The D-Bus session bus address "${address}" has no unix socket path, which is the only kind the tray can use.`,
    );
  }
  if (env.XDG_RUNTIME_DIR) return `${env.XDG_RUNTIME_DIR}/bus`;
  throw new Error(
    "Could not find the D-Bus session bus: DBUS_SESSION_BUS_ADDRESS is not set. The tray needs a desktop session.",
  );
}

interface PendingCall {
  resolve(body: unknown[]): void;
  reject(error: Error): void;
}

export interface CallOptions {
  destination: string;
  path: string;
  interface: string;
  member: string;
  signature?: string;
  body?: unknown[];
}

/** A connection to a D-Bus bus. */
export class DBusConnection {
  /** Our unique name on the bus, such as `:1.42` */
  uniqueName = "";
  /** Called once when the connection closes, for any reason */
  onclose: (() => void) | null = null;

  #socket: Socket<undefined> | null = null;
  #received: Uint8Array = new Uint8Array(0);
  #authenticated = false;
  #on_authenticated: PendingCall | null = null;
  #unsent: Uint8Array[] = [];
  #serial = 0;
  #calls = new Map<number, PendingCall>();
  #objects = new Map<string, MethodHandler>();
  #signal_listeners = new Set<(message: DBusMessage) => void>();
  #closed = false;

  /** Connects to the session bus, authenticates and says hello. */
  static async session(): Promise<DBusConnection> {
    return DBusConnection.connect(sessionBusPath());
  }

  static async connect(path: string): Promise<DBusConnection> {
    const connection = new DBusConnection();
    const authenticated = new Promise<unknown[]>((resolve, reject) => {
      connection.#on_authenticated = { resolve, reject };
    });

    try {
      connection.#socket = await Bun.connect({
        unix: path,
        socket: {
          open: (socket) => {
            const uid = process.getuid?.() ?? 0;
            const hex = Buffer.from(String(uid)).toString("hex");
            // a nul byte comes first, then the line-based login
            socket.write(`\0AUTH EXTERNAL ${hex}\r\n`);
          },
          data: (_socket, data) => connection.#receive(data),
          drain: () => connection.#flush(),
          close: () => connection.#closed_by_peer(),
          error: (_socket, error) => connection.#fail(error),
        },
      });
    } catch (error) {
      throw new Error(
        `Could not connect to the D-Bus session bus at ${path}: ${(error as Error).message}`,
        { cause: error },
      );
    }

    await authenticated;
    const [name] = await connection.call({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "Hello",
    });
    connection.uniqueName = name as string;
    return connection;
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Calls a method and resolves with the values of the reply. */
  call(options: CallOptions): Promise<unknown[]> {
    if (this.#closed)
      return Promise.reject(new Error("The D-Bus connection is closed"));
    const serial = this.#next_serial();
    const reply = new Promise<unknown[]>((resolve, reject) =>
      this.#calls.set(serial, { resolve, reject }),
    );
    this.#send({
      type: MessageType.methodCall,
      flags: 0,
      serial,
      path: options.path,
      interface: options.interface,
      member: options.member,
      destination: options.destination,
      signature: options.signature ?? "",
      body: options.body,
    });
    return reply;
  }

  /** Sends a signal from one of our objects. */
  emit(
    path: string,
    interface_name: string,
    member: string,
    signature = "",
    body: unknown[] = [],
  ): void {
    if (this.#closed) return;
    this.#send({
      type: MessageType.signal,
      flags: NO_REPLY_EXPECTED,
      serial: this.#next_serial(),
      path,
      interface: interface_name,
      member,
      signature,
      body,
    });
  }

  /** Answers method calls to `path` with `handler`. */
  export(path: string, handler: MethodHandler): void {
    this.#objects.set(path, handler);
  }

  /**
   * Calls `listener` for every signal we receive. Ask the bus for the
   * signals you want first, with an `AddMatch` call.
   */
  onSignal(listener: (message: DBusMessage) => void): () => void {
    this.#signal_listeners.add(listener);
    return () => this.#signal_listeners.delete(listener);
  }

  close(): void {
    if (this.#closed) return;
    this.#socket?.end();
    this.#closed_by_peer();
  }

  #next_serial(): number {
    this.#serial = (this.#serial % 0xffffffff) + 1;
    return this.#serial;
  }

  #send(message: Omit<DBusMessage, "body"> & { body?: unknown[] }): void {
    this.#write(encodeMessage(message));
  }

  #write(bytes: Uint8Array): void {
    if (!this.#socket || this.#closed) return;
    // keep the order: once something waits, everything after it waits too
    if (this.#unsent.length > 0) {
      this.#unsent.push(bytes);
      return;
    }
    const written = this.#socket.write(bytes);
    if (written < bytes.length)
      this.#unsent.push(bytes.subarray(Math.max(0, written)));
  }

  #flush(): void {
    while (this.#unsent.length > 0 && this.#socket) {
      const bytes = this.#unsent[0]!;
      const written = this.#socket.write(bytes);
      if (written < bytes.length) {
        this.#unsent[0] = bytes.subarray(Math.max(0, written));
        return;
      }
      this.#unsent.shift();
    }
  }

  #receive(data: Uint8Array): void {
    const received = new Uint8Array(this.#received.length + data.length);
    received.set(this.#received);
    received.set(data, this.#received.length);
    this.#received = received;

    if (!this.#authenticated) {
      const line_end = this.#received.indexOf(10); // "\n"
      if (line_end === -1) return;
      const line = decoder.decode(this.#received.subarray(0, line_end)).trim();
      this.#received = this.#received.slice(line_end + 1);
      if (line.startsWith("OK ")) {
        this.#authenticated = true;
        this.#socket?.write("BEGIN\r\n");
        this.#on_authenticated?.resolve([]);
        this.#on_authenticated = null;
      } else {
        this.#fail(
          new Error(`The D-Bus session bus refused the login: "${line}"`),
        );
        return;
      }
    }

    for (;;) {
      let decoded;
      try {
        decoded = decodeMessage(this.#received);
      } catch (error) {
        this.#fail(error as Error);
        return;
      }
      if (!decoded) return;
      this.#received = this.#received.slice(decoded.length);
      this.#handle(decoded.message);
    }
  }

  #handle(message: DBusMessage): void {
    if (
      message.type === MessageType.methodReturn ||
      message.type === MessageType.error
    ) {
      const call = this.#calls.get(message.replySerial ?? -1);
      if (!call) return;
      this.#calls.delete(message.replySerial!);
      if (message.type === MessageType.methodReturn) call.resolve(message.body);
      else
        call.reject(
          new DBusError(
            message.errorName ?? "org.freedesktop.DBus.Error.Failed",
            typeof message.body[0] === "string"
              ? message.body[0]
              : (message.errorName ?? "D-Bus error"),
          ),
        );
    } else if (message.type === MessageType.signal) {
      for (const listener of this.#signal_listeners) listener(message);
    } else if (message.type === MessageType.methodCall) {
      this.#answer(message);
    }
  }

  #answer(message: DBusMessage): void {
    let reply: Reply | undefined;
    let failure: DBusError | null = null;
    try {
      if (
        message.interface === "org.freedesktop.DBus.Peer" &&
        message.member === "Ping"
      ) {
        reply = undefined;
      } else {
        const handler = this.#objects.get(message.path ?? "");
        if (!handler)
          throw new DBusError(
            "org.freedesktop.DBus.Error.UnknownObject",
            `No object at ${message.path}`,
          );
        reply = handler(message);
      }
    } catch (error) {
      failure =
        error instanceof DBusError
          ? error
          : new DBusError(
              "org.freedesktop.DBus.Error.Failed",
              (error as Error)?.message ?? String(error),
            );
    }

    if (message.flags & NO_REPLY_EXPECTED) return;
    if (failure)
      this.#send({
        type: MessageType.error,
        flags: NO_REPLY_EXPECTED,
        serial: this.#next_serial(),
        replySerial: message.serial,
        destination: message.sender,
        errorName: failure.type,
        signature: "s",
        body: [failure.message],
      });
    else
      this.#send({
        type: MessageType.methodReturn,
        flags: NO_REPLY_EXPECTED,
        serial: this.#next_serial(),
        replySerial: message.serial,
        destination: message.sender,
        signature: reply?.signature ?? "",
        body: reply?.body,
      });
  }

  #fail(error: Error): void {
    this.#on_authenticated?.reject(error);
    this.#on_authenticated = null;
    for (const call of this.#calls.values()) call.reject(error);
    this.#calls.clear();
    this.close();
  }

  #closed_by_peer(): void {
    if (this.#closed) return;
    this.#closed = true;
    const error = new Error("The D-Bus connection closed");
    this.#on_authenticated?.reject(error);
    this.#on_authenticated = null;
    for (const call of this.#calls.values()) call.reject(error);
    this.#calls.clear();
    this.#socket = null;
    this.onclose?.();
  }
}
