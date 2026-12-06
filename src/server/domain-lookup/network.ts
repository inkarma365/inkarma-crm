import { lookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";

export const LOOKUP_TIMEOUT_MS = 10_000;

export function hostname(value: string): string | null {
  const name = value.trim().toLowerCase().replace(/\.$/, "");
  const labels = name.split(".");
  if (name.length > 253 || labels.length < 2 || isIP(name) ||
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return null;
  }
  return name;
}

// Referrals are supplied by remote servers. Filter the addresses actually used by each socket.
const nonPublic = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  nonPublic.addSubnet(address, bits);
}
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [address, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) {
  nonPublic.addSubnet(address, bits, "ipv6");
}

export const publicLookup: LookupFunction = (host, options, callback) => {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    const allowed = addresses.filter(({ address, family }) =>
      family === 4 ? !nonPublic.check(address) :
        globalV6.check(address, "ipv6") && !nonPublic.check(address, "ipv6"),
    );
    if (!allowed.length) return callback(new Error("Non-public registry address"), "", 0);
    if (options.all) return callback(null, allowed);
    return callback(null, allowed[0].address, allowed[0].family);
  });
};
