import { describe, expect, it } from "vitest";
import { ipInCidrs, normalizeCidr, parseCidr } from "@/server/api/cidr";

describe("ipInCidrs", () => {
  it("IPv4 ranges and boundaries", () => {
    expect(ipInCidrs("10.1.2.3", ["10.0.0.0/8"])).toBe(true);
    expect(ipInCidrs("11.0.0.0", ["10.0.0.0/8"])).toBe(false);
    expect(ipInCidrs("192.168.1.255", ["192.168.1.0/24"])).toBe(true);
    expect(ipInCidrs("192.168.2.0", ["192.168.1.0/24"])).toBe(false);
    expect(ipInCidrs("1.2.3.4", ["1.2.3.4/32"])).toBe(true);
    expect(ipInCidrs("1.2.3.5", ["1.2.3.4/32"])).toBe(false);
    expect(ipInCidrs("1.2.3.4", ["0.0.0.0/0"])).toBe(true);
  });

  it("a bare address means a single host", () => {
    expect(ipInCidrs("1.2.3.4", ["1.2.3.4"])).toBe(true);
    expect(ipInCidrs("1.2.3.5", ["1.2.3.4"])).toBe(false);
    expect(ipInCidrs("2001:db8::1", ["2001:db8::1"])).toBe(true);
    expect(ipInCidrs("2001:db8::2", ["2001:db8::1"])).toBe(false);
  });

  it("matches any entry of the list", () => {
    expect(ipInCidrs("172.16.0.9", ["10.0.0.0/8", "172.16.0.0/12"])).toBe(true);
    expect(ipInCidrs("8.8.8.8", [])).toBe(false);
  });

  it("IPv6 ranges, compressed and expanded forms", () => {
    expect(ipInCidrs("2001:db8::1", ["2001:db8::/32"])).toBe(true);
    expect(ipInCidrs("2001:db9::1", ["2001:db8::/32"])).toBe(false);
    expect(ipInCidrs("2001:0db8:0000:0000:0000:0000:0000:0001", ["2001:db8::/32"])).toBe(true);
    expect(ipInCidrs("2001:DB8::ffff", ["2001:db8::/112"])).toBe(true);
    expect(ipInCidrs("2001:db8::1:0", ["2001:db8::/112"])).toBe(false);
    expect(ipInCidrs("::1", ["::1/128"])).toBe(true);
    expect(ipInCidrs("::", ["::/0"])).toBe(true);
  });

  it("an IPv4 address never matches an IPv6 range and vice versa", () => {
    expect(ipInCidrs("1.2.3.4", ["2001:db8::/32"])).toBe(false);
    expect(ipInCidrs("2001:db8::1", ["1.2.3.4/32"])).toBe(false);
    expect(ipInCidrs("1.2.3.4", ["::/0"])).toBe(false);
  });

  it("IPv4-mapped IPv6 addresses match IPv4 ranges", () => {
    expect(ipInCidrs("::ffff:10.1.2.3", ["10.0.0.0/8"])).toBe(true);
    expect(ipInCidrs("::ffff:11.1.2.3", ["10.0.0.0/8"])).toBe(false);
    expect(ipInCidrs("::ffff:0a01:0203", ["10.0.0.0/8"])).toBe(true);
  });

  it("an IPv4 address matches an IPv4-mapped range, and a mapped address matches ::/0 and ::ffff:0:0/96", () => {
    expect(ipInCidrs("10.1.2.3", ["::ffff:10.0.0.0/104"])).toBe(true);
    expect(ipInCidrs("11.1.2.3", ["::ffff:10.0.0.0/104"])).toBe(false);
    expect(ipInCidrs("::ffff:10.1.2.3", ["::/0"])).toBe(true);
    expect(ipInCidrs("::ffff:10.1.2.3", ["::ffff:0:0/96"])).toBe(true);
  });

  it("invalid addresses never match and invalid CIDRs are skipped", () => {
    for (const ip of ["", "not-an-ip", "1.2.3", "1.2.3.4.5", "256.1.1.1", "1.2.3.4/8", "fe80::1%eth0", "12345::"]) {
      expect(ipInCidrs(ip, ["0.0.0.0/0", "::/0"]), ip).toBe(false);
    }
    expect(ipInCidrs("1.2.3.4", ["garbage", "1.2.3.0/24"])).toBe(true);
    expect(ipInCidrs("1.2.3.4", ["garbage", "1.2.3.0/33"])).toBe(false);
  });
});

describe("parseCidr and normalizeCidr", () => {
  it("rejects malformed CIDRs", () => {
    for (const c of ["", "/8", "1.2.3.4/", "1.2.3.4/-1", "1.2.3.4/33", "::/129", "1.2.3.4/8/8", "1.2.3.4/x", "a.b.c.d/8", "fe80::1%eth0/64"]) {
      expect(parseCidr(c), c).toBeNull();
    }
  });

  it("normalises host bits and IPv6 text", () => {
    expect(normalizeCidr("10.1.2.3/8")).toBe("10.0.0.0/8");
    expect(normalizeCidr(" 1.2.3.4 ")).toBe("1.2.3.4/32");
    expect(normalizeCidr("2001:DB8::1/32")).toBe("2001:db8:0:0:0:0:0:0/32");
    expect(normalizeCidr("::ffff:10.1.2.3/104")).toBe("10.0.0.0/8");
    expect(normalizeCidr("nope")).toBeNull();
  });
});
