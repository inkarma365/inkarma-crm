import { lookup, type LookupAddress, type LookupAllOptions } from "node:dns";
import { EventEmitter } from "node:events";
import { createConnection, type Socket } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { LOOKUP_TIMEOUT_MS, publicLookup } from "@/server/domain-lookup/network";
import { queryWhois } from "@/server/domain-lookup/whois";

vi.mock("node:net", async (original) => ({ ...await original<typeof import("node:net")>(), createConnection: vi.fn() }));
vi.mock("node:dns", () => ({ lookup: vi.fn() }));

function mockSocket() {
  const events = new EventEmitter();
  const write = vi.fn();
  const destroy = vi.fn((error?: Error) => {
    if (error) events.emit("error", error);
    events.emit("close");
  });
  const socket = Object.assign(events, { write, destroy });
  vi.mocked(createConnection).mockReturnValue(socket as unknown as Socket);
  return socket;
}

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("uses port 43, terminates the query with CRLF and caps the response at 64 KB", async () => {
  const socket = mockSocket();
  const result = queryWhois("whois.example.net", "example.net");
  socket.emit("connect");
  socket.emit("data", Buffer.from("Domain: example.net\r\n" + "x".repeat(70 * 1024)));
  await expect(result).resolves.toBe("Domain: example.net\r\n");
  expect(createConnection).toHaveBeenCalledWith({ host: "whois.example.net", port: 43, lookup: publicLookup });
  expect(socket.write).toHaveBeenCalledExactlyOnceWith("example.net\r\n");
  expect(socket.destroy).toHaveBeenCalledOnce();
});

it("times out even if the WHOIS stream keeps delivering data", async () => {
  vi.useFakeTimers();
  const socket = mockSocket();
  const result = queryWhois("whois.example.net", "example.net");
  const check = expect(result).rejects.toMatchObject({ code: "timeout" });
  socket.emit("connect");
  await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS - 1);
  socket.emit("data", Buffer.from("Domain: example.net\r\n"));
  expect(socket.destroy).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await check;
});

it("only passes resolved public addresses to the socket", () => {
  const lookupAll: (
    host: string, options: LookupAllOptions, callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
  ) => void = lookup;
  const addresses: LookupAddress[] = [
    { address: "127.0.0.1", family: 4 },
    { address: "169.254.169.254", family: 4 },
    { address: "::ffff:192.168.0.1", family: 6 },
    { address: "fe80::1", family: 6 },
    { address: "2001:4860:4860::8888", family: 6 },
    { address: "8.8.8.8", family: 4 },
  ];
  vi.mocked(lookupAll).mockImplementation((_host, _options, callback) => callback(null, addresses));
  const usable = vi.fn();
  publicLookup("whois.example.net", { all: true }, usable);
  expect(usable).toHaveBeenCalledExactlyOnceWith(null, addresses.slice(-2));

  vi.mocked(lookupAll).mockImplementation((_host, _options, callback) => callback(null, addresses.slice(0, 4)));
  const blocked = vi.fn();
  publicLookup("whois.example.net", { all: false }, blocked);
  expect(blocked).toHaveBeenCalledExactlyOnceWith(expect.any(Error), "", 0);
});
